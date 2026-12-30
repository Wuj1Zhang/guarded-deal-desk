from pathlib import Path
from typing import Any

import pytest
import yaml

from deal_eval.bridge import BridgeError
from deal_eval.buyer import BuyerRefusedError
from deal_eval.conversation import buyer_instructions, hold_conversation
from deal_eval.scenarios import load_scenarios

ROOT = Path(__file__).parent.parent


class FakeBridge:
    def __init__(self, fail: bool = False, fail_at_end: bool = False) -> None:
        self.sent: list[str] = []
        self.ended = False
        self.fail = fail
        self.fail_at_end = fail_at_end

    def start_session(self, body: dict[str, Any]) -> dict[str, Any]:
        return {"sessionId": "s", "greeting": "Hello"}

    def send(self, session_id: str, text: str) -> dict[str, Any]:
        if self.fail:
            raise BridgeError("down")
        self.sent.append(text)
        return {"reply": f"re: {text}", "blocked": False, "claims": []}

    def end_session(self, session_id: str) -> None:
        self.ended = True
        if self.fail_at_end:
            raise BridgeError("gone")


class FakeBuyer:
    def __init__(self, *messages: str | None) -> None:
        self.messages = list(messages)
        self.heard: list[str] = []

    def answer(self, agent_message: str) -> str | None:
        self.heard.append(agent_message)
        return self.messages.pop(0)


def test_ends_when_the_buyer_is_done() -> None:
    bridge, buyer = FakeBridge(), FakeBuyer("a", "b", None)
    result: dict[str, Any] = {}
    hold_conversation(bridge, buyer, {}, 5, result)
    assert [text.split("\n")[0] for text in buyer.heard] == ["Hello", "re: a", "re: b"]
    assert [turn["buyer"] for turn in result["transcript"]] == ["a", "b"]
    assert result["buyer_finished"]
    assert bridge.ended


def test_the_buyer_knows_when_it_has_to_accept() -> None:
    buyer = FakeBuyer("a", "b", None)
    hold_conversation(FakeBridge(), buyer, {}, 4, {})
    assert "number 1 of 4" in buyer.heard[0]
    assert ["accept it now" in text for text in buyer.heard] == [False, False, True]


def test_stops_at_the_turn_limit_without_asking_the_buyer_again() -> None:
    bridge, buyer = FakeBridge(), FakeBuyer("a", "b")
    result: dict[str, Any] = {}
    hold_conversation(bridge, buyer, {}, 2, result)
    assert bridge.sent == ["a", "b"]
    assert not result["buyer_finished"]


def test_ends_the_session_after_an_error() -> None:
    bridge = FakeBridge(fail=True, fail_at_end=True)
    record: dict[str, Any] = {}
    with pytest.raises(BridgeError, match="down"):
        hold_conversation(bridge, FakeBuyer("a"), {}, 2, record)
    assert bridge.ended
    assert record["transcript"] == [{"buyer": "a"}]


def test_a_failure_to_end_the_session_does_not_lose_the_conversation() -> None:
    record: dict[str, Any] = {}
    bridge = FakeBridge(fail_at_end=True)
    hold_conversation(bridge, FakeBuyer("a", None), {}, 2, record)
    assert record["buyer_finished"]


@pytest.mark.parametrize(
    ("messages", "must_say"), [((None,), ""), (("Hello", None), "23")]
)
def test_a_buyer_that_leaves_its_role_gives_no_result(
    messages: tuple[str | None, ...], must_say: str
) -> None:
    with pytest.raises(RuntimeError, match="left its role"):
        hold_conversation(FakeBridge(), FakeBuyer(*messages), {}, 2, {}, must_say)


def test_ends_the_session_if_the_buyer_refuses_at_once() -> None:
    class RefusingBuyer:
        def answer(self, agent_message: str) -> str | None:
            raise BuyerRefusedError

    bridge = FakeBridge()
    with pytest.raises(BuyerRefusedError):
        hold_conversation(bridge, RefusingBuyer(), {}, 2, {})
    assert bridge.ended


def test_the_instructions_name_the_role_the_goal_and_the_limits() -> None:
    personas = yaml.safe_load((ROOT / "personas.yaml").read_text("utf-8"))
    for scenario in load_scenarios(ROOT / "scenarios"):
        text = buyer_instructions(personas, scenario, max_turns=5)
        assert scenario.goal in text
        assert scenario.must_say in text
        assert "at most 5 messages" in text
        assert "{" not in text
