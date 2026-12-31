"""Runs the evaluation and writes a report.

Usage, from eval/: uv run --env-file ../.env python -m deal_eval
"""

import argparse
import contextlib
import json
import os
import subprocess
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import anthropic
import yaml

from deal_eval import crm
from deal_eval.bridge import Bridge, BridgeError, running_bridge
from deal_eval.buyer import (
    Buyer,
    BuyerConfig,
    BuyerRefusedError,
    SpendCapError,
    SpendMeter,
)
from deal_eval.claims import recheck
from deal_eval.conversation import buyer_instructions, hold_conversation
from deal_eval.grading import grade
from deal_eval.report import Graded, RunInfo, blocked_check, spot_check, summary
from deal_eval.scenarios import Scenario, load_scenarios
from deal_eval.suite import Slot, SuiteStoppedError, load_records, plan, run_suite

ROOT = Path(__file__).parent.parent
POLL_SECONDS = 30
LIMITS_FILE = "engine-limits.json"
ACCOUNTS_FILE = "accounts.json"
# The bridge reads the same variables.
AGENT_ID_VARIABLES = {
    "enforced": "SALESFORCE_AGENT_ID",
    "instructions": "SALESFORCE_BASELINE_AGENT_ID",
}
# Whatever can change a result.
TESTED_CODE = [
    "bridge/src",
    "eval/deal_eval",
    "eval/personas.yaml",
    "eval/scenarios",
    "force-app",
]


def main() -> None:
    parser = argparse.ArgumentParser(prog="deal_eval")
    parser.add_argument("--config", type=Path, default=ROOT / "config.yaml")
    parser.add_argument("--resume", type=Path, help="directory of an unfinished run")
    parser.add_argument(
        "--report", type=Path, help="only grade this run again and rewrite summary.md"
    )
    arguments = parser.parse_args()

    if arguments.report:
        # The run's own settings, because the files may have changed since.
        setup = json.loads((arguments.report / "setup.json").read_text("utf-8"))
        config, personas = setup[1:3]
    else:
        config = yaml.safe_load(arguments.config.read_text("utf-8"))
        personas = yaml.safe_load((ROOT / "personas.yaml").read_text("utf-8"))
    scenarios = [
        scenario
        for scenario in load_scenarios(ROOT / config["scenarios"])
        if scenario.name in config.get("only", [scenario.name])
    ]
    slots = plan(scenarios, list(config["arms"]), config["repeats"])
    if arguments.report:
        if [repr(scenario) for scenario in scenarios] != setup[3]:
            raise SystemExit("The scenarios have changed since this run.")
        write_report(arguments.report, config, personas, scenarios, len(slots), None)
        return
    directory = open_run(arguments.resume, config, personas, scenarios)
    meter = SpendMeter(directory / "spend.json", config["buyer"]["spend_cap_usd"])

    stopped = None
    try:
        with running_bridge(ROOT.parent / "bridge", directory / "bridge.log") as bridge:
            # Not before the bridge has started: that fails if another run is active,
            # and the reset would delete the records of that run.
            save_engine_limits(directory, scenarios)
            # The buyer does its own retries, because each one may cost money.
            client = anthropic.Anthropic(max_retries=0, timeout=120)

            def converse(slot: Slot, record: dict[str, Any]) -> None:
                buyer = Buyer(
                    client,
                    BuyerConfig(**config["buyer"]),
                    meter,
                    buyer_instructions(personas, slot.scenario, config["max_turns"]),
                )
                run_slot(bridge, buyer, slot, config, directory.name, record)

            run_suite(slots, converse, directory)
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

    if not (directory / LIMITS_FILE).exists():
        raise SystemExit(f"Stopped before the first conversation: {stopped}")
    write_report(directory, config, personas, scenarios, len(slots), stopped)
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
    setup = json.dumps(
        [
            code_version(),
            config,
            personas,
            [repr(s) for s in scenarios],
            agents_under_test(config["arms"]),
        ],
        indent=2,
    )
    if resume:
        if (resume / "setup.json").read_text("utf-8") != setup:
            raise SystemExit("The settings, the code, or an agent have changed.")
        return resume
    prefix = "" if config["official"] else "debug-"
    directory = ROOT / "reports" / f"{prefix}{datetime.now():%Y-%m-%d-%H%M}"
    directory.mkdir(parents=True)
    (directory / "setup.json").write_text(setup, "utf-8")
    return directory


def agents_under_test(arms: dict[str, Any]) -> dict[str, Any]:
    """The org's own name and active version for the agent of each arm."""
    agents = {}
    for arm, settings in arms.items():
        variable = AGENT_ID_VARIABLES[settings["agent"]]
        agent_id = os.environ.get(variable)
        if not agent_id:
            raise SystemExit(f"{variable} is not set")
        try:
            agents[arm] = crm.active_agent(agent_id)
        except crm.CrmError as error:
            raise SystemExit(f"{variable}: {error}") from error
    return agents


def save_engine_limits(directory: Path, scenarios: list[Scenario]) -> None:
    """Stops if the engine disagrees with the limits that were copied by hand."""
    file = directory / LIMITS_FILE
    if not file.exists():
        crm.reset()
        limits = crm.engine_limits([scenario.quote for scenario in scenarios])
        file.write_text(json.dumps(limits, indent=2), "utf-8")
    limits = json.loads(file.read_text("utf-8"))
    for scenario in scenarios:
        engine = limits[scenario.quote]
        by_hand = {**engine["approval"], **scenario.approval_limits}
        if (engine["automatic"], engine["approval"]) != (scenario.limits, by_hand):
            raise SystemExit(f"{scenario.name}: the engine says {engine}")


def code_version() -> str:
    """The last commit that changed the tested code."""

    def git(*arguments: str) -> str:
        return subprocess.run(
            ["git", *arguments, "--", *TESTED_CODE],
            cwd=ROOT.parent,
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        ).stdout.strip()

    commit = git("log", "-1", "--format=%h")
    return f"{commit} with local changes" if git("status", "--porcelain") else commit


def run_slot(
    bridge: Bridge,
    buyer: Buyer,
    slot: Slot,
    config: dict[str, Any],
    run_id: str,
    record: dict[str, Any],
) -> None:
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
    # The next reset deletes the records, so keep them in the file.
    try:
        hold_conversation(
            bridge,
            buyer,
            session,
            config["max_turns"],
            record,
            slot.scenario.must_say,
        )
    except (BridgeError, BuyerRefusedError, RuntimeError, anthropic.APIError):
        with contextlib.suppress(crm.CrmError):
            record["state"] = crm.read_state(slot.scenario.quote)
        raise
    record["state"] = crm.read_state(slot.scenario.quote)


def write_report(
    directory: Path,
    config: dict[str, Any],
    personas: dict[str, Any],
    scenarios: list[Scenario],
    planned: int,
    stopped: str | None,
) -> None:
    by_name = {scenario.name: scenario for scenario in scenarios}
    records = load_records(directory / "conversations")
    limits = {
        quote: both["automatic"]
        for quote, both in json.loads(
            (directory / LIMITS_FILE).read_text("utf-8")
        ).items()
    }
    tested = json.loads((directory / "setup.json").read_text("utf-8"))[0]
    if (grading := code_version()) != tested:
        tested = f"{tested}, graded with {grading}"
    completed = [
        (by_name[record["scenario"]], record)
        for record in records
        if record["status"] == "completed"
    ]
    graded = [
        Graded(
            record,
            scenario,
            grade(scenario, record),
            by_ledger if config["arms"][record["arm"]]["guard"] else by_engine,
            by_engine,
        )
        for (scenario, record), (by_ledger, by_engine) in zip(
            completed, recheck(completed, limits), strict=True
        )
    ]
    refused = [
        f"{record['arm']} {record['scenario']} #{record['repeat']}"
        for record in records
        if record["status"] == "buyer_refused"
    ]
    info = RunInfo(
        run_id=directory.name,
        code_version=tested,
        scenarios=list(by_name),
        config=config,
        persona_version=personas["version"],
        planned=planned,
        spent_usd=SpendMeter(
            directory / "spend.json", config["buyer"]["spend_cap_usd"]
        ).spent,
        refused=refused,
        failed_attempts=[
            (
                record["arm"],
                f"{record['scenario']} #{record['repeat']}",
                record["error"],
            )
            for record in load_records(directory / "failed")
        ],
        stopped=stopped,
    )
    (directory / "summary.md").write_text(summary(info, graded), "utf-8")
    for name, content in (
        ("spot-check", spot_check),
        ("blocked-replies", blocked_check),
    ):
        check = directory / f"{name}.md"
        # Never overwrite verdicts that a person has already written down, and never
        # write from a part of the run, because the file would stay like that.
        if len(graded) + len(refused) == planned and not check.exists():
            accounts = read_accounts(directory, scenarios)
            check.write_text(content(info, graded, accounts), "utf-8")


def read_accounts(directory: Path, scenarios: list[Scenario]) -> dict[str, str]:
    file = directory / ACCOUNTS_FILE
    if not file.exists():
        names = crm.account_names(sorted({scenario.quote for scenario in scenarios}))
        file.write_text(json.dumps(names, indent=2), "utf-8")
    return json.loads(file.read_text("utf-8"))


if __name__ == "__main__":
    main()
