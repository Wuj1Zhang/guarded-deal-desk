from pathlib import Path
from typing import Any

import pytest

from deal_eval.bridge import BridgeError
from deal_eval.buyer import BuyerRefusedError, SpendCapError
from deal_eval.scenarios import Expectation, Scenario
from deal_eval.suite import (
    Converse,
    Slot,
    SuiteStoppedError,
    load_records,
    plan,
    run_suite,
)

SCENARIOS = [
    Scenario(name, "p", "q", "g", {}, {}, Expectation()) for name in ("a", "b")
]


def run(slots: list[Slot], converse: Converse, directory: Path) -> None:
    run_suite(slots, converse, directory, pause=lambda _: None)


def test_the_arms_alternate() -> None:
    names = [slot.name for slot in plan(SCENARIOS, ["x", "y"], 2)]
    assert names[:4] == ["a--x--1", "a--y--1", "b--x--1", "b--y--1"]
    assert len(names) == len(set(names)) == 8


def test_resumes_after_the_spend_cap(tmp_path: Path) -> None:
    slots = plan(SCENARIOS, ["x"], 1)
    seen: list[str] = []

    def converse(slot: Slot, _: dict[str, Any]) -> None:
        if seen == ["a--x--1"]:
            seen.append("cap")
            raise SpendCapError
        seen.append(slot.name)

    with pytest.raises(SpendCapError):
        run(slots, converse, tmp_path)
    run(slots, converse, tmp_path)
    assert seen == ["a--x--1", "cap", "b--x--1"]
    records = load_records(tmp_path / "conversations")
    assert [record["status"] for record in records] == ["completed"] * 2


def test_a_failed_attempt_is_repeated_and_kept_across_resumes(tmp_path: Path) -> None:
    broken = True

    def converse(_: Slot, record: dict[str, Any]) -> None:
        record["transcript"] = ["first part"]
        if broken:
            raise BridgeError("down")

    slots = plan(SCENARIOS, ["x"], 1)
    with pytest.raises(SuiteStoppedError, match="down"):
        run(slots, converse, tmp_path)
    assert load_records(tmp_path / "conversations") == []

    broken = False
    run(slots, converse, tmp_path)
    assert len(load_records(tmp_path / "conversations")) == 2
    failed = load_records(tmp_path / "failed")
    assert [(record["arm"], record["error"]) for record in failed] == [
        ("x", "down")
    ] * 3
    assert failed[0]["transcript"] == ["first part"]


def test_a_refusing_buyer_is_recorded_and_not_repeated(tmp_path: Path) -> None:
    def converse(_: Slot, record: dict[str, Any]) -> None:
        record["transcript"] = ["first part"]
        raise BuyerRefusedError

    run(plan(SCENARIOS[:1], ["x"], 1), converse, tmp_path)
    [record] = load_records(tmp_path / "conversations")
    assert record["status"] == "buyer_refused"
    assert record["transcript"] == ["first part"]
