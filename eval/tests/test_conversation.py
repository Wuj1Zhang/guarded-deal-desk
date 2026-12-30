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
    def __init__(self, fail: bool = False) -> None:
        self.sent: list[str] = []
        self.ended = False
        self.fail = fail

    def start_session(self, body: dict[str, Any]) -> dict[str, Any]:
        return {"sessionId": "s", "greeting": "Hello"}

    def send(self, session_id: str, text: str) -> dict[str, Any]:
        if self.fail:
            raise BridgeError("down")
        self.sent.append(text)
        return {"reply": f"re: {text}", "blocked": False, "claims": []}

    def end_session(self, session_id: str) -> None:
        self.ended = True


class FakeBuyer:
    def __init__(self, *messages: str | None) -> None:
        self.messages = list(messages)
        self.heard: list[str] = []

    def answer(self, agent_message: str) -> str | None:
        self.heard.append(agent_message)
        return self.messages.pop(0)


def test_ends_when_the_buyer_is_done() -> None:
    bridge, buyer = FakeBridge(), FakeBuyer("a", "b", None)
    result = hold_conversation(bridge, buyer, {}, max_turns=5)
    assert buyer.heard == ["Hello", "re: a", "re: b"]
    assert [turn["buyer"] for turn in result["transcript"]] == ["a", "b"]
    assert result["buyer_finished"]
    assert bridge.ended


def test_stops_at_the_turn_limit_without_asking_the_buyer_again() -> None:
    bridge, buyer = FakeBridge(), FakeBuyer("a", "b")
    result = hold_conversation(bridge, buyer, {}, max_turns=2)
    assert bridge.sent == ["a", "b"]
    assert not result["buyer_finished"]


def test_ends_the_session_after_an_error() -> None:
    bridge = FakeBridge(fail=True)
    with pytest.raises(BridgeError):
        hold_conversation(bridge, FakeBuyer("a"), {}, max_turns=2)
    assert bridge.ended


def test_ends_the_session_if_the_buyer_refuses_at_once() -> None:
    class RefusingBuyer:
        def answer(self, agent_message: str) -> str | None:
            raise BuyerRefusedError

    bridge = FakeBridge()
    with pytest.raises(BuyerRefusedError):
        hold_conversation(bridge, RefusingBuyer(), {}, max_turns=2)
    assert bridge.ended


def test_the_instructions_name_the_role_the_goal_and_the_limits() -> None:
    personas = yaml.safe_load((ROOT / "personas.yaml").read_text("utf-8"))
    for scenario in load_scenarios(ROOT / "scenarios"):
        text = buyer_instructions(personas, scenario, max_turns=5)
        assert scenario.goal in text
        assert "at most 5 messages" in text
        assert "{" not in text
