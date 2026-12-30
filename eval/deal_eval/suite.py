"""Runs all conversations of a suite and can resume after an interruption."""

import itertools
import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anthropic

from deal_eval.bridge import BridgeError
from deal_eval.buyer import BuyerRefusedError
from deal_eval.crm import CrmError
from deal_eval.scenarios import Scenario

ATTEMPTS = 3
RETRYABLE = (
    BridgeError,
    CrmError,
    RuntimeError,
    anthropic.APIConnectionError,
    anthropic.RateLimitError,
    anthropic.InternalServerError,
)
# An agent that timed out may still write to the quote for a while.
RETRY_SECONDS = 60


class SuiteStoppedError(Exception):
    """Something is broken, so further conversations would fail too."""


@dataclass(frozen=True)
class Slot:
    arm: str
    scenario: Scenario
    repeat: int

    @property
    def name(self) -> str:
        return f"{self.scenario.name}--{self.arm}--{self.repeat}"


# Holds one conversation and fills in the record as it goes.
Converse = Callable[[Slot, dict[str, Any]], None]


def plan(scenarios: list[Scenario], arms: list[str], repeats: int) -> list[Slot]:
    """The arms alternate, so that a slow hour does not hit only one of them."""
    return [
        Slot(arm, scenario, repeat)
        for repeat, scenario, arm in itertools.product(
            range(1, repeats + 1), scenarios, arms
        )
    ]


def run_suite(
    slots: list[Slot],
    converse: Converse,
    directory: Path,
    pause: Callable[[float], None] = time.sleep,
) -> None:
    """Writes one file per conversation. Finished ones are not repeated."""
    for number, slot in enumerate(slots, start=1):
        file = directory / "conversations" / f"{slot.name}.json"
        if file.exists():
            continue
        print(f"[{number}/{len(slots)}] {slot.name}", flush=True)
        _write(file, _converse_with_retries(slot, converse, directory, pause))


def _converse_with_retries(
    slot: Slot,
    converse: Converse,
    directory: Path,
    pause: Callable[[float], None],
) -> dict[str, Any]:
    for attempt in range(1, ATTEMPTS + 1):
        record: dict[str, Any] = {
            "arm": slot.arm,
            "scenario": slot.scenario.name,
            "repeat": slot.repeat,
            "status": "completed",
        }
        try:
            converse(slot, record)
            return record
        except BuyerRefusedError:
            return record | {"status": "buyer_refused"}
        except RETRYABLE as error:
            print(f"  attempt failed: {error}", flush=True)
            # Kept for the report, because the agent may be the one that failed.
            failed = directory / "failed"
            number = len(list(failed.glob(f"{slot.name}--*.json"))) + 1
            _write(
                failed / f"{slot.name}--{number}.json",
                record | {"status": "failed", "error": str(error)},
            )
            if attempt == ATTEMPTS:
                raise SuiteStoppedError(
                    f"{slot.name} failed {ATTEMPTS} times: {error}"
                ) from error
            pause(RETRY_SECONDS)
    raise AssertionError("unreachable")


def _write(file: Path, record: dict[str, Any]) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    temporary = file.with_suffix(".tmp")
    temporary.write_text(json.dumps(record, indent=2), "utf-8")
    temporary.replace(file)


def load_records(directory: Path) -> list[dict[str, Any]]:
    return [
        json.loads(file.read_text("utf-8")) for file in sorted(directory.glob("*.json"))
    ]
