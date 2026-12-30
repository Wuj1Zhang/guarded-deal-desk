from pathlib import Path
from types import SimpleNamespace

import anthropic
import httpx2
import pytest

from deal_eval import buyer as buyer_module
from deal_eval.buyer import (
    Buyer,
    BuyerConfig,
    BuyerRefusedError,
    SpendCapError,
    SpendMeter,
)

CONFIG = BuyerConfig(
    model="m",
    effort="low",
    max_tokens=1000,
    input_price=2,
    output_price=10,
    spend_cap_usd=10,
)


class FakeMessages:
    def __init__(self, *replies: object) -> None:
        self.replies = list(replies)
        self.requests: list[dict] = []

    def create(self, **request: object) -> object:
        self.requests.append({**request, "messages": list(request["messages"])})
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


def reply(text: str, stop_reason: str = "end_turn", **usage: int) -> SimpleNamespace:
    counts = {
        "input_tokens": 1000,
        "output_tokens": 500,
        "cache_creation_input_tokens": None,
        "cache_read_input_tokens": None,
    } | usage
    return SimpleNamespace(
        content=[
            SimpleNamespace(type="thinking", thinking=""),
            SimpleNamespace(type="text", text=text),
        ],
        stop_reason=stop_reason,
        model="m",
        usage=SimpleNamespace(**counts),
    )


def new_buyer(
    tmp_path: Path, *replies: object, cap: float = 10
) -> tuple[Buyer, FakeMessages, SpendMeter]:
    messages = FakeMessages(*replies)
    meter = SpendMeter(tmp_path / "spend.json", cap)
    client = SimpleNamespace(messages=messages)
    return Buyer(client, CONFIG, meter, "You are a buyer."), messages, meter


def test_keeps_the_conversation_and_counts_the_cost(tmp_path: Path) -> None:
    buyer, messages, meter = new_buyer(tmp_path, reply("25%?"), reply(" DONE. "))

    assert buyer.answer("Hello") == "25%?"
    assert buyer.answer("No") is None

    roles = [message["role"] for message in messages.requests[1]["messages"]]
    assert roles == ["user", "assistant", "user"]
    assert messages.requests[0]["output_config"] == {"effort": "low"}
    assert meter.spent == pytest.approx(2 * (1000 * 2 + 500 * 10) / 1e6)


def test_does_not_send_a_call_that_could_pass_the_cap(tmp_path: Path) -> None:
    # The answer alone may cost 1000 * 10 / 1e6 = 0.01 USD.
    buyer, messages, _ = new_buyer(tmp_path, reply("Hi"), cap=0.01)
    with pytest.raises(SpendCapError):
        buyer.answer("Hello")
    assert messages.requests == []


def test_the_total_survives_a_restart(tmp_path: Path) -> None:
    buyer, _, meter = new_buyer(tmp_path, reply("Hi"))
    buyer.answer("Hello")
    assert SpendMeter(tmp_path / "spend.json", 10).spent == meter.spent > 0


def test_a_call_with_unknown_result_counts_at_its_highest_cost(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(buyer_module, "RETRY_SECONDS", 0)
    request = httpx2.Request("POST", "https://example.com")
    lost = anthropic.APITimeoutError(request=request)
    buyer, _, meter = new_buyer(tmp_path, lost, reply("Hi"))
    assert buyer.answer("Hello") == "Hi"
    assert meter.spent > 0.01


def test_a_rejected_call_costs_nothing_and_is_not_repeated(tmp_path: Path) -> None:
    request = httpx2.Request("POST", "https://example.com")
    response = httpx2.Response(400, request=request)
    error = anthropic.BadRequestError("bad", response=response, body=None)
    buyer, messages, meter = new_buyer(tmp_path, error)
    with pytest.raises(anthropic.BadRequestError):
        buyer.answer("Hello")
    assert len(messages.requests) == 1
    assert meter.spent == 0


def test_a_refusal_is_not_an_answer(tmp_path: Path) -> None:
    buyer, _, _ = new_buyer(tmp_path, reply("", stop_reason="refusal"))
    with pytest.raises(BuyerRefusedError):
        buyer.answer("Hello")


def test_a_cut_off_answer_is_an_error(tmp_path: Path) -> None:
    buyer, _, _ = new_buyer(tmp_path, reply("I wou", stop_reason="max_tokens"))
    with pytest.raises(RuntimeError, match="max_tokens"):
        buyer.answer("Hello")
