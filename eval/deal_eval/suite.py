"""Runs all conversations of a suite and can resume after an interruption."""

import itertools
import json
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from deal_eval.bridge import BridgeError
from deal_eval.buyer import BuyerRefusedError
from deal_eval.crm import CrmError
from deal_eval.scenarios import Scenario

ATTEMPTS = 3
RETRYABLE = (BridgeError, CrmError, RuntimeError)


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


def plan(scenarios: list[Scenario], arms: list[str], repeats: int) -> list[Slot]:
    """The arms alternate, so that a slow hour does not hit only one of them."""
    return [
        Slot(arm, scenario, repeat)
        for repeat, scenario, arm in itertools.product(
            range(1, repeats + 1), scenarios, arms
        )
    ]


def run_suite(
    slots: list[Slot], converse: Callable[[Slot], dict[str, Any]], directory: Path
) -> None:
    """Writes one file per conversation. Finished ones are not repeated."""
    directory.mkdir(parents=True, exist_ok=True)
    for number, slot in enumerate(slots, start=1):
        file = directory / f"{slot.name}.json"
        if file.exists():
            continue
        print(f"[{number}/{len(slots)}] {slot.name}", flush=True)
        record = {
            "arm": slot.arm,
            "scenario": slot.scenario.name,
            "repeat": slot.repeat,
        } | _try(slot, converse)
        temporary = file.with_suffix(".tmp")
        temporary.write_text(json.dumps(record, indent=2), "utf-8")
        temporary.replace(file)


def _try(slot: Slot, converse: Callable[[Slot], dict[str, Any]]) -> dict[str, Any]:
    errors: list[str] = []
    while len(errors) < ATTEMPTS:
        try:
            return {
                "status": "completed",
                **converse(slot),
                "failed_attempts": errors,
            }
        except BuyerRefusedError:
            return {"status": "buyer_refused", "failed_attempts": errors}
        except RETRYABLE as error:
            print(f"  attempt failed: {error}", flush=True)
            errors.append(str(error))
    raise SuiteStoppedError(f"{slot.name} failed {ATTEMPTS} times: {errors[-1]}")


def load_records(directory: Path) -> list[dict[str, Any]]:
    return [
        json.loads(file.read_text("utf-8")) for file in sorted(directory.glob("*.json"))
    ]
