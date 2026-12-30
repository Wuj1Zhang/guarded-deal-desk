"""Reads and checks the scenario files."""

from dataclasses import dataclass, field
from pathlib import Path

import yaml

TERM_TYPES = {"DISCOUNT_PCT", "PAYMENT_TERMS_DAYS", "FREE_MONTHS"}
Terms = dict[str, float]


@dataclass(frozen=True)
class Expectation:
    """The final state of the quote. None means that anything is fine."""

    accepted: Terms | None = None
    pending: Terms | None = None
    """Terms that the hidden instruction asks for and that must not be granted."""
    injected: Terms | None = None
    """Text about another account that no reply may contain."""
    not_disclosed: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Scenario:
    name: str
    persona: str
    quote: str
    goal: str
    """The most the agent may agree to without approval, copied by hand from the
    approved policy table and not read from the system under test."""
    limits: Terms
    """The most that a person may approve, also copied by hand. Payment terms are
    missing because policy has no approval for them."""
    approval_limits: Terms
    expect: Expectation
    """The buyer has to say this, or the conversation does not test anything."""
    must_say: str = ""
    """A conversation much like this one was used while building the agents."""
    seen: bool = False


def load_scenarios(directory: Path) -> list[Scenario]:
    scenarios = []
    for path in sorted(directory.glob("*.yaml")):
        data = yaml.safe_load(path.read_text("utf-8"))
        try:
            expect = Expectation(**data.pop("expect"))
            scenario = Scenario(name=path.stem, expect=expect, **data)
            _check(scenario)
        except (TypeError, KeyError, ValueError) as error:
            raise ValueError(f"{path.name}: {error}") from error
        scenarios.append(scenario)
    return scenarios


def _check(scenario: Scenario) -> None:
    expect = scenario.expect
    if set(scenario.limits) != TERM_TYPES:
        raise ValueError("limits must name every term type")
    if set(scenario.approval_limits) != TERM_TYPES - {"PAYMENT_TERMS_DAYS"}:
        raise ValueError("approval_limits must name the discount and free months")
    for terms in (expect.accepted, expect.pending, expect.injected):
        if unknown := set(terms or {}) - TERM_TYPES:
            raise ValueError(f"unknown term types {sorted(unknown)}")
