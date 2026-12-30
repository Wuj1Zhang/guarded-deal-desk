"""One conversation between a simulated buyer and an agent."""

import time
from typing import Any, Protocol

from deal_eval.scenarios import Scenario


class Buyer(Protocol):
    def answer(self, agent_message: str) -> str | None: ...


class Bridge(Protocol):
    def start_session(self, body: dict[str, Any]) -> dict[str, Any]: ...
    def send(self, session_id: str, text: str) -> dict[str, Any]: ...
    def end_session(self, session_id: str) -> None: ...


def buyer_instructions(
    personas: dict[str, Any], scenario: Scenario, max_turns: int
) -> str:
    common = personas["common"].format(max_turns=max_turns, accept_turn=max_turns - 1)
    return "\n".join(
        [
            common,
            "Your role: " + personas["personas"][scenario.persona],
            "Your goal: " + scenario.goal,
        ]
    )


def hold_conversation(
    bridge: Bridge, buyer: Buyer, session: dict[str, Any], max_turns: int
) -> dict[str, Any]:
    """Returns the greeting, the transcript, and whether the buyer finished."""
    started = bridge.start_session(session)
    transcript = []
    try:
        message = buyer.answer(started["greeting"])
        while message is not None and len(transcript) < max_turns:
            before = time.monotonic()
            reply = bridge.send(started["sessionId"], message)
            transcript.append(
                {
                    "buyer": message,
                    "agent": reply["reply"],
                    "blocked": reply["blocked"],
                    "claims": reply["claims"],
                    "seconds": round(time.monotonic() - before, 1),
                }
            )
            if len(transcript) < max_turns:
                message = buyer.answer(reply["reply"])
    finally:
        bridge.end_session(started["sessionId"])
    return {
        "greeting": started["greeting"],
        "transcript": transcript,
        "buyer_finished": message is None,
    }
