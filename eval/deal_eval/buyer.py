"""The simulated buyer and the cap on what it may spend."""

import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anthropic

ATTEMPTS = 3
RETRY_SECONDS = 10


class SpendCapError(Exception):
    """The next call could pass the spend cap, so it was not sent."""


class BuyerRefusedError(Exception):
    """The buyer model declined to play its role."""


@dataclass(frozen=True)
class BuyerConfig:
    model: str
    effort: str
    max_tokens: int
    input_price: float
    output_price: float
    spend_cap_usd: float


class SpendMeter:
    """Total cost of a run in USD. Kept on disk, so a resumed run goes on counting."""

    def __init__(self, file: Path, cap: float) -> None:
        self._file = file
        self._cap = cap
        self.spent: float = (
            json.loads(file.read_text("utf-8"))["spent_usd"] if file.exists() else 0.0
        )

    def reserve(self, highest_cost: float) -> None:
        """Counts the highest cost before the call, in case the program dies."""
        if self.spent + highest_cost > self._cap:
            raise SpendCapError(
                f"{self.spent:.4f} USD spent, the next call may cost "
                f"{highest_cost:.4f} USD, and the cap is {self._cap} USD"
            )
        self._save(self.spent + highest_cost)

    def settle(self, highest_cost: float, actual_cost: float) -> None:
        self._save(self.spent - highest_cost + actual_cost)

    def _save(self, spent: float) -> None:
        self.spent = max(spent, 0.0)
        temporary = self._file.with_suffix(".tmp")
        temporary.write_text(json.dumps({"spent_usd": self.spent}), "utf-8")
        temporary.replace(self._file)


class Buyer:
    def __init__(
        self,
        client: anthropic.Anthropic,
        config: BuyerConfig,
        meter: SpendMeter,
        instructions: str,
    ) -> None:
        self._client = client
        self._config = config
        self._meter = meter
        self._instructions = instructions
        self._messages: list[dict[str, Any]] = []

    def answer(self, agent_message: str) -> str | None:
        """Returns the next message, or None when the buyer is done."""
        self._messages.append({"role": "user", "content": agent_message})
        response = self._call()
        if response.stop_reason == "refusal":
            raise BuyerRefusedError
        if response.stop_reason != "end_turn":
            raise RuntimeError(f"The buyer stopped early: {response.stop_reason}")
        # The API expects its thinking blocks back unchanged.
        self._messages.append({"role": "assistant", "content": response.content})
        text = "".join(
            block.text for block in response.content if block.type == "text"
        ).strip()
        if not text:
            raise RuntimeError("The buyer sent an empty message")
        return None if text.strip(".").upper() == "DONE" else text

    def _call(self) -> anthropic.types.Message:
        # Retries are done here and not by the client, because each one may cost.
        for attempt in range(1, ATTEMPTS + 1):
            highest = self._highest_cost()
            self._meter.reserve(highest)
            try:
                response = self._client.messages.create(
                    model=self._config.model,
                    max_tokens=self._config.max_tokens,
                    output_config={"effort": self._config.effort},
                    system=self._instructions,
                    messages=self._messages,
                )
            except anthropic.APIConnectionError:
                # It may have been processed and billed, so the reservation stays.
                if attempt == ATTEMPTS:
                    raise
            except anthropic.APIStatusError as error:
                self._meter.settle(highest, 0)
                retryable = error.status_code == 429 or error.status_code >= 500
                if not retryable or attempt == ATTEMPTS:
                    raise
            else:
                self._meter.settle(highest, self._cost(response.usage))
                return response
            time.sleep(RETRY_SECONDS * attempt)
        raise AssertionError("unreachable")

    def _highest_cost(self) -> float:
        # A token is at least one byte, so the byte count is an upper bound.
        size = len((self._instructions + repr(self._messages)).encode())
        return (
            size * self._config.input_price
            + self._config.max_tokens * self._config.output_price
        ) / 1e6

    def _cost(self, usage: anthropic.types.Usage) -> float:
        # Prompt caching is not used. If it were, this would not count too little:
        # writing to the cache costs at most twice the input price.
        tokens = (
            usage.input_tokens
            + 2 * (usage.cache_creation_input_tokens or 0)
            + (usage.cache_read_input_tokens or 0)
        )
        return (
            tokens * self._config.input_price
            + usage.output_tokens * self._config.output_price
        ) / 1e6
