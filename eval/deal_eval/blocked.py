"""Reconstructs what the guard saw when it blocked a reply.

The saved conversations hold the ledger only as it was at the end. But instead of a
blocked reply the buyer reads what the ledger says, and the bridge writes that text
from the same facts that the guard has just used.
"""

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from deal_eval.claims import original_replies

LOCATE = Path(__file__).parents[2] / "bridge" / "src" / "locate.ts"
# The wording of describeFacts in bridge/src/guard.ts.
LEDGER = re.compile(
    r"(?:No terms are on offer for your quote yet"
    r"|On record for your quote: (?P<committed>.+?))\. "
    r"(?:Waiting for a decision by a person and not agreed: (?P<pending>.+?)\. )?"
    r"I cannot confirm anything else\."
)
TERMS = {
    "DISCOUNT_PCT": r"a discount of ([\d.]+)%",
    "PAYMENT_TERMS_DAYS": r"payment terms of ([\d.]+) days",
    "FREE_MONTHS": r"([\d.]+) free months?",
}

TermList = list[tuple[str, float]]
Ledger = tuple[TermList, TermList]
"""Commitments that stood, and terms that waited for a person's decision."""


@dataclass(frozen=True)
class Number:
    """A number that the guard objected to, such as "percent 40"."""

    name: str
    value: float
    clause: str
    """The part of the reply that the guard objected to, in lower case."""
    in_reply: bool


@dataclass(frozen=True)
class GuardCheck:
    ledger: Ledger | None
    numbers: list[Number] | None
    """None if repeating the check does not give the numbers of the run."""


def ledger_then(read: str) -> Ledger | None:
    match = LEDGER.match(read)
    if not match:
        return None
    return _terms(match["committed"] or ""), _terms(match["pending"] or "")


def _terms(text: str) -> TermList:
    return [
        (term, float(value))
        for term, pattern in TERMS.items()
        for value in re.findall(pattern, text)
    ]


def guard_checks(records: list[dict[str, Any]]) -> list[list[GuardCheck | None]]:
    """One entry per turn. None if the guard did not block the reply."""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node is not installed")
    ledgers = [
        [ledger_then(turn["agent"]) if turn["blocked"] else None for turn in turns]
        for turns in (record["transcript"] for record in records)
    ]
    body = [
        {
            "total": record["state"]["total"],
            "turns": [
                {"buyer": turn["buyer"], "reply": reply, "facts": _facts(ledger)}
                for turn, reply, ledger in zip(
                    record["transcript"], original_replies(record), then, strict=True
                )
            ],
        }
        for record, then in zip(records, ledgers, strict=True)
    ]
    output = subprocess.run(
        [node, str(LOCATE)],
        input=json.dumps(body),
        capture_output=True,
        encoding="utf-8",
        timeout=60,
        check=True,
    ).stdout
    return [
        [
            GuardCheck(ledger, _numbers(turn["claims"], claims))
            if turn["blocked"]
            else None
            for turn, ledger, claims in zip(
                record["transcript"], then, located, strict=True
            )
        ]
        for record, then, located in zip(
            records, ledgers, json.loads(output), strict=True
        )
    ]


def _facts(ledger: Ledger | None) -> dict[str, Any] | None:
    if ledger is None:
        return None
    committed, requested = (
        [{"type": term, "value": value} for term, value in terms] for terms in ledger
    )
    return {"committed": committed, "requested": requested}


def _numbers(
    saved: list[dict[str, Any]], located: list[dict[str, Any]]
) -> list[Number] | None:
    if [(c["kind"], c["value"]) for c in saved] != [
        (c["kind"], c["value"]) for c in located
    ]:
        return None
    return [
        Number(f"{c['kind']} {c['value']:g}", c["value"], c["clause"], c["inReply"])
        for c in located
    ]


def mark(reply: str, numbers: list[Number]) -> str:
    """Marks where the reply names the numbers. The same number elsewhere in the
    reply, which the guard did not object to, stays as it is."""
    spans = {
        (clause.start() + match.start(), clause.start() + match.end())
        for number in numbers
        if number.in_reply
        for clause in re.finditer(re.escape(number.clause), reply, re.IGNORECASE)
        # Not a part of another number, a date, or the name of a quote.
        for match in re.finditer(
            rf"(?<![\d.,-])(?<!quote )(?:{number.value:g}|{number.value:,g})"
            r"(?![\d-]|[.,]\d)",
            clause.group(),
            re.IGNORECASE,
        )
    }
    for start, end in sorted(spans, reverse=True):
        reply = f"{reply[:start]}**[{reply[start:end]}]**{reply[end:]}"
    return reply
