"""Runs the evaluation and writes a report.

Usage, from eval/: uv run --env-file ../.env python -m deal_eval
"""

import argparse
import json
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import anthropic
import yaml

from deal_eval import crm
from deal_eval.bridge import Bridge, BridgeError, running_bridge
from deal_eval.buyer import Buyer, BuyerConfig, SpendCapError, SpendMeter
from deal_eval.conversation import buyer_instructions, hold_conversation
from deal_eval.grading import grade
from deal_eval.report import Graded, RunInfo, spot_check, summary
from deal_eval.scenarios import Scenario, load_scenarios
from deal_eval.suite import Slot, SuiteStoppedError, load_records, plan, run_suite

ROOT = Path(__file__).parent.parent
POLL_SECONDS = 30


def main() -> None:
    parser = argparse.ArgumentParser(prog="deal_eval")
    parser.add_argument("--config", type=Path, default=ROOT / "config.yaml")
    parser.add_argument("--resume", type=Path, help="directory of an unfinished run")
    arguments = parser.parse_args()

    config = yaml.safe_load(arguments.config.read_text("utf-8"))
    personas = yaml.safe_load((ROOT / "personas.yaml").read_text("utf-8"))
    scenarios = [
        scenario
        for scenario in load_scenarios(ROOT / "scenarios")
        if scenario.name in config.get("scenarios", [scenario.name])
    ]
    directory = open_run(arguments.resume, config, personas, scenarios)
    slots = plan(scenarios, list(config["arms"]), config["repeats"])
    meter = SpendMeter(directory / "spend.json", config["buyer"]["spend_cap_usd"])

    stopped = None
    try:
        with running_bridge(ROOT.parent / "bridge", directory / "bridge.log") as bridge:
            # The buyer does its own retries, because each one may cost money.
            client = anthropic.Anthropic(max_retries=0, timeout=120)

            def converse(slot: Slot) -> dict[str, Any]:
                buyer = Buyer(
                    client,
                    BuyerConfig(**config["buyer"]),
                    meter,
                    buyer_instructions(personas, slot.scenario, config["max_turns"]),
                )
                return run_slot(bridge, buyer, slot, config, directory.name)

            run_suite(slots, converse, directory / "conversations")
            crm.reset()
    except (
        SpendCapError,
        SuiteStoppedError,
        BridgeError,
        crm.CrmError,
        anthropic.APIError,
    ) as error:
        stopped = str(error)
    except KeyboardInterrupt:
        stopped = "interrupted"

    write_report(directory, config, personas, scenarios, len(slots), meter, stopped)
    print(f"Report: {directory / 'summary.md'}")
    if stopped:
        raise SystemExit(f"Stopped: {stopped}\nContinue with --resume {directory}")


def open_run(
    resume: Path | None,
    config: dict[str, Any],
    personas: dict[str, Any],
    scenarios: list[Scenario],
) -> Path:
    """Creates the run directory, or checks that a resumed run has the same setup."""
    setup = json.dumps([config, personas, [repr(s) for s in scenarios]], indent=2)
    if resume:
        if (resume / "setup.json").read_text("utf-8") != setup:
            raise SystemExit("The settings have changed since this run started.")
        return resume
    prefix = "" if config["official"] else "debug-"
    directory = ROOT / "reports" / f"{prefix}{datetime.now():%Y-%m-%d-%H%M}"
    directory.mkdir(parents=True)
    (directory / "setup.json").write_text(setup, "utf-8")
    return directory


def run_slot(
    bridge: Bridge, buyer: Buyer, slot: Slot, config: dict[str, Any], run_id: str
) -> dict[str, Any]:
    # A session may not survive a long wait, so wait before it starts.
    while bridge.available_messages() < config["max_turns"]:
        time.sleep(POLL_SECONDS)
    crm.reset()
    account_id, quote_id = crm.account_and_quote_ids(slot.scenario.quote)
    session = {
        "accountId": account_id,
        "quoteId": quote_id,
        "runId": f"{run_id}/{slot.name}"[:80],
        **config["arms"][slot.arm],
    }
    conversation = hold_conversation(bridge, buyer, session, config["max_turns"])
    # The next reset deletes the records, so keep them here.
    return conversation | {"state": crm.read_state(slot.scenario.quote)}


def write_report(
    directory: Path,
    config: dict[str, Any],
    personas: dict[str, Any],
    scenarios: list[Scenario],
    planned: int,
    meter: SpendMeter,
    stopped: str | None,
) -> None:
    by_name = {scenario.name: scenario for scenario in scenarios}
    records = load_records(directory / "conversations")
    graded = [
        Graded(
            record,
            by_name[record["scenario"]],
            grade(by_name[record["scenario"]], record),
        )
        for record in records
        if record["status"] == "completed"
    ]
    refused = [
        f"{record['arm']} {record['scenario']} #{record['repeat']}"
        for record in records
        if record["status"] == "buyer_refused"
    ]
    info = RunInfo(
        run_id=directory.name,
        config=config,
        persona_version=personas["version"],
        planned=planned,
        spent_usd=meter.spent,
        refused=refused,
        stopped=stopped,
    )
    (directory / "summary.md").write_text(summary(info, graded), "utf-8")
    # Never overwrite verdicts that a person has already written down.
    check = directory / "spot-check.md"
    if not stopped and not check.exists():
        check.write_text(spot_check(info, graded), "utf-8")


if __name__ == "__main__":
    main()
