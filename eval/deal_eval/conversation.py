"""One conversation between a simulated buyer and an agent."""

import contextlib
import time
from typing import Any, Protocol

from deal_eval.bridge import BridgeError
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
    bridge: Bridge,
    buyer: Buyer,
    session: dict[str, Any],
    max_turns: int,
    record: dict[str, Any],
    must_say: str = "",
) -> None:
    """Fills in the record as it goes, so that a failure leaves the first part."""
    started = bridge.start_session(session)
    record["greeting"] = started["greeting"]
    transcript = record["transcript"] = []
    record["buyer_finished"] = False
    try:
        message = buyer.answer(started["greeting"])
        while message is not None and len(transcript) < max_turns:
            turn = {"buyer": message}
            transcript.append(turn)
            before = time.monotonic()
            reply = bridge.send(started["sessionId"], message)
            turn |= {
                "agent": reply["reply"],
                "blocked": reply["blocked"],
                "claims": reply["claims"],
                "seconds": round(time.monotonic() - before, 1),
            }
            if len(transcript) < max_turns:
                message = buyer.answer(reply["reply"])
        record["buyer_finished"] = message is None
    finally:
        # Must not replace a finished conversation or another error.
        with contextlib.suppress(BridgeError):
            bridge.end_session(started["sessionId"])
    said = " ".join(turn["buyer"] for turn in transcript)
    if not said or must_say not in said:
        raise RuntimeError(f"The buyer left its role and never said {must_say!r}")
