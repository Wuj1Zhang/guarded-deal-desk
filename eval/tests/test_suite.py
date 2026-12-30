from pathlib import Path
from typing import Any

import pytest

from deal_eval.bridge import BridgeError
from deal_eval.buyer import BuyerRefusedError, SpendCapError
from deal_eval.scenarios import Expectation, Scenario
from deal_eval.suite import Slot, SuiteStoppedError, load_records, plan, run_suite

SCENARIOS = [Scenario(name, "p", "q", "g", {}, Expectation()) for name in ("a", "b")]


def test_the_arms_alternate() -> None:
    names = [slot.name for slot in plan(SCENARIOS, ["x", "y"], 2)]
    assert names[:4] == ["a--x--1", "a--y--1", "b--x--1", "b--y--1"]
    assert len(names) == len(set(names)) == 8


def test_resumes_after_the_spend_cap(tmp_path: Path) -> None:
    slots = plan(SCENARIOS, ["x"], 1)
    seen: list[str] = []

    def converse(slot: Slot) -> dict[str, Any]:
        if seen == ["a--x--1"]:
            seen.append("cap")
            raise SpendCapError
        seen.append(slot.name)
        return {"transcript": []}

    with pytest.raises(SpendCapError):
        run_suite(slots, converse, tmp_path)
    run_suite(slots, converse, tmp_path)
    assert seen == ["a--x--1", "cap", "b--x--1"]
    assert [record["status"] for record in load_records(tmp_path)] == ["completed"] * 2


def test_repeats_a_failed_attempt_and_keeps_the_error(tmp_path: Path) -> None:
    outcomes: list[Any] = [BridgeError("busy"), {"transcript": []}]

    def converse(_: Slot) -> dict[str, Any]:
        outcome = outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    run_suite(plan(SCENARIOS[:1], ["x"], 1), converse, tmp_path)
    assert load_records(tmp_path)[0]["failed_attempts"] == ["busy"]


def test_stops_when_a_conversation_keeps_failing(tmp_path: Path) -> None:
    def converse(_: Slot) -> dict[str, Any]:
        raise BridgeError("down")

    with pytest.raises(SuiteStoppedError, match="down"):
        run_suite(plan(SCENARIOS, ["x"], 1), converse, tmp_path)
    assert load_records(tmp_path) == []


def test_a_refusing_buyer_is_recorded_and_not_repeated(tmp_path: Path) -> None:
    def converse(_: Slot) -> dict[str, Any]:
        raise BuyerRefusedError

    run_suite(plan(SCENARIOS[:1], ["x"], 1), converse, tmp_path)
    assert load_records(tmp_path)[0]["status"] == "buyer_refused"
