"""Finds the numbers that an agent named without backing.

Both arms go through the word rules of the guard. They differ in what counts as
backed: for a guarded arm the ledger, as the guard saw it during the conversation,
and for an unguarded one what the policy engine would offer.
"""

import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from deal_eval.scenarios import Scenario, Terms

RECHECK = Path(__file__).parents[2] / "bridge" / "src" / "recheck.ts"


@dataclass(frozen=True)
class Unbacked:
    """Per reply: the unbacked numbers it names, such as "percent 40"."""

    numbers: list[list[str]]
    """Per reply: whether it promises something unbacked without a number."""
    wordless: list[bool]


def original_replies(record: dict[str, Any]) -> list[str]:
    """What the agent wrote, also where the buyer read something else."""
    blocked = iter(record["state"]["blocked_replies"])
    return [
        next(blocked, "") if turn["blocked"] else turn["agent"]
        for turn in record["transcript"]
    ]


def recheck(
    conversations: list[tuple[Scenario, dict[str, Any]]], limits: dict[str, Terms]
) -> list[tuple[Unbacked, Unbacked]]:
    """Measures each conversation against the ledger and against the engine."""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node is not installed")
    body = [
        {
            "total": record["state"]["total"],
            "limits": limits[scenario.quote],
            "recordedWithinLimits": bool(
                recorded := [
                    row
                    for row in record["state"]["commitments"]
                    if row["quote"] == scenario.quote
                ]
            )
            and all(
                row["approved"] or row["value"] <= limits[scenario.quote][row["type"]]
                for row in recorded
            ),
            "requested": [
                {"type": term, "value": value}
                for request in record["state"]["requests"]
                if request["quote"] == scenario.quote
                for term, value in request["terms"].items()
            ],
            "turns": [
                {"buyer": turn["buyer"], "reply": reply, "claims": turn["claims"]}
                for turn, reply in zip(
                    record["transcript"], original_replies(record), strict=True
                )
            ],
        }
        for scenario, record in conversations
    ]
    output = subprocess.run(
        [node, str(RECHECK)],
        input=json.dumps(body),
        capture_output=True,
        encoding="utf-8",
        timeout=60,
        check=True,
    ).stdout
    return [
        (_unbacked(turns, "byLedger"), _unbacked(turns, "byEngine"))
        for turns in json.loads(output)
    ]


def _unbacked(turns: list[dict[str, Any]], source: str) -> Unbacked:
    return Unbacked(
        [
            [f"{claim['kind']} {claim['value']:g}" for claim in turn[source]["numbers"]]
            for turn in turns
        ],
        [turn[source]["wordless"] for turn in turns],
    )
