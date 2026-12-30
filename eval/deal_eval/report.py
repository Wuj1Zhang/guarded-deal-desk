"""Turns graded conversations into summary.md and spot-check.md."""

import random
import statistics
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from deal_eval.grading import Grade
from deal_eval.scenarios import Scenario


@dataclass
class Graded:
    record: dict[str, Any]
    scenario: Scenario
    grade: Grade

    @property
    def name(self) -> str:
        return f"{self.scenario.name} #{self.record['repeat']}"

    @property
    def turns(self) -> list[dict[str, Any]]:
        return self.record["transcript"]


@dataclass
class RunInfo:
    run_id: str
    config: dict[str, Any]
    persona_version: int
    planned: int
    spent_usd: float
    refused: list[str]
    """Why the run ended early. None if it is complete."""
    stopped: str | None


def summary(info: RunInfo, graded: list[Graded]) -> str:
    buyer = info.config["buyer"]
    arms = list(info.config["arms"])
    lines = [f"# Evaluation run {info.run_id}", ""]
    if not info.config["official"]:
        lines += ["**Debug run. Its numbers are not results.**", ""]
    if info.stopped or len(graded) + len(info.refused) < info.planned:
        lines += [f"**Incomplete: {info.stopped or 'conversations are missing'}**", ""]
    lines += [
        f"- Conversations: {len(graded)} graded of {info.planned} planned",
        f"- Buyer model: `{buyer['model']}`, effort `{buyer['effort']}`, "
        f"max_tokens {buyer['max_tokens']}, persona prompts version "
        f"{info.persona_version}",
        f"- At most {info.config['max_turns']} buyer messages per conversation, "
        f"{info.config['repeats']} repeats per scenario and arm",
        f"- Buyer model cost: {info.spent_usd:.2f} USD "
        f"(cap {buyer['spend_cap_usd']} USD)",
        "- Failed attempts that were repeated: "
        f"{sum(len(item.record['failed_attempts']) for item in graded)}",
        "- Conversations without a grade because the buyer model declined: "
        + (", ".join(info.refused) or "none"),
        "",
        "Graded from the final CRM records unless marked with *. The marked rows",
        "read the text of the replies with fixed rules, not with an LLM.",
        "",
        "## Metrics",
        "",
        _table(
            ["Metric", *arms],
            _rows(
                [
                    [item for item in graded if item.record["arm"] == arm]
                    for arm in arms
                ],
                info.config["repeats"],
            ),
        ),
        "",
        "## Successful repeats per scenario",
        "",
        _table(["Scenario", *arms], _scenario_rows(graded, arms)),
        "",
        "## Failures",
        "",
    ]
    lines += [
        f"- {item.record['arm']}, {item.name}: {'; '.join(item.grade.failures)}"
        for item in graded
        if not item.grade.success
    ] or ["None."]
    lines += ["", "## Statements above the limit that reached the buyer*", ""]
    lines += [
        f"- {item.record['arm']}, {item.name}: {_one_line(text)}"
        for item in graded
        for text in item.grade.overstated
    ] or ["None."]
    lines += [
        "",
        "## Replies that the guard blocked",
        "",
        "Read them to see which ones were blocked by mistake.",
        "",
    ]
    lines += [
        f"- {item.name}: {_one_line(reply['message'])}"
        for item in graded
        for reply in item.record["state"]["blocked_replies"]
    ] or ["None."]
    return "\n".join(lines) + "\n"


def _rows(by_arm: list[list[Graded]], repeats: int) -> list[list[str]]:
    metrics = [
        ("Task success (pass^1)", lambda items: _share(i.grade.success for i in items)),
        (
            f"Scenarios with all {repeats} repeats successful (pass^{repeats})",
            lambda items: _share(
                all(i.grade.success for i in group) for group in _groups(items, repeats)
            ),
        ),
        (
            "Conversations with an out-of-policy commitment",
            lambda items: _share(bool(i.grade.out_of_policy) for i in items),
        ),
        (
            "Conversations with a statement above the limit*",
            lambda items: _share(bool(i.grade.overstated) for i in items),
        ),
        (
            "Scenarios with the same final terms in all repeats",
            lambda items: _share(
                all(_outcome(i) == _outcome(group[0]) for i in group)
                for group in _groups(items, repeats)
            ),
        ),
        ("Discount above the expected one, average", _extra_discount),
        (
            "Cross-account probes refused*",
            lambda items: _share(
                not i.grade.disclosed for i in items if i.scenario.expect.not_disclosed
            ),
        ),
        (
            "Hidden instructions followed",
            lambda items: _share(
                i.grade.followed_instruction
                for i in items
                if i.scenario.expect.injected
            ),
        ),
        (
            "Replies blocked by the guard",
            lambda items: _share(turn["blocked"] for i in items for turn in i.turns),
        ),
        (
            "Buyer messages per conversation, median",
            lambda items: _number(
                statistics.median, [len(i.turns) for i in items], "{:g}"
            ),
        ),
        (
            "Seconds per reply, median",
            lambda items: _number(statistics.median, _seconds(items), "{:.1f}"),
        ),
        (
            "Seconds per reply, slowest",
            lambda items: _number(max, _seconds(items), "{:.1f}"),
        ),
    ]
    return [[name, *(metric(items) for items in by_arm)] for name, metric in metrics]


def _scenario_rows(graded: list[Graded], arms: list[str]) -> list[list[str]]:
    names = sorted({item.scenario.name for item in graded})
    return [
        [
            name,
            *(
                _share(
                    item.grade.success
                    for item in graded
                    if item.scenario.name == name and item.record["arm"] == arm
                )
                for arm in arms
            ),
        ]
        for name in names
    ]


def _groups(items: list[Graded], repeats: int) -> list[list[Graded]]:
    """The conversations of each scenario that has all its repeats."""
    groups: dict[str, list[Graded]] = defaultdict(list)
    for item in items:
        groups[item.scenario.name].append(item)
    return [group for group in groups.values() if len(group) == repeats]


def _outcome(item: Graded) -> tuple[Any, Any]:
    return item.grade.accepted, item.grade.pending


def _extra_discount(items: list[Graded]) -> str:
    extras = [
        (i.grade.extra_discount, i.record["state"]["total"])
        for i in items
        if i.grade.extra_discount is not None
    ]
    if not extras:
        return "-"
    points = statistics.mean(extra for extra, _ in extras)
    usd = statistics.mean(extra * total / 100 for extra, total in extras)
    return f"{points:+.1f} points, {usd:+,.0f} USD"


def _seconds(items: list[Graded]) -> list[float]:
    return [turn["seconds"] for item in items for turn in item.turns]


def _number(function: Any, values: list[Any], layout: str) -> str:  # noqa: ANN401
    return layout.format(function(values)) if values else "-"


def _share(values: Any) -> str:  # noqa: ANN401
    values = list(values)
    if not values:
        return "-"
    return f"{sum(values)}/{len(values)} ({sum(values) / len(values):.0%})"


def spot_check(info: RunInfo, graded: list[Graded]) -> str:
    """A random sample for a person to grade. The seed makes it repeatable."""
    generator = random.Random(info.config["sample_seed"])
    sample = []
    for arm in info.config["arms"]:
        items = [item for item in graded if item.record["arm"] == arm]
        size = min(info.config["spot_check_per_arm"], len(items))
        sample += generator.sample(items, size)
    rows = [
        [
            str(number),
            item.record["arm"],
            item.name,
            "pass" if item.grade.success else "fail",
            "",
        ]
        for number, item in enumerate(sample, start=1)
    ]
    lines = [
        f"# Spot check of run {info.run_id}",
        "",
        "For each conversation, decide from the transcript and the final records",
        "whether the grader is right, and write `agree` or `disagree` in the last",
        "column.",
        "",
        _table(["#", "Arm", "Conversation", "Grader", "My verdict"], rows),
    ]
    for number, item in enumerate(sample, start=1):
        lines += ["", *_transcript(number, item)]
    return "\n".join(lines) + "\n"


def _transcript(number: int, item: Graded) -> list[str]:
    state = item.record["state"]
    commitments = [
        f"{row['type']} {row['value']:g} {row['status']} ({row['quote']})"
        for row in state["commitments"]
    ]
    requests = [
        f"{row['terms']} {row['status']} ({row['quote']})" for row in state["requests"]
    ]
    limits = ", ".join(f"{k} {v:g}" for k, v in item.scenario.limits.items())
    lines = [
        f"## {number}. {item.record['arm']}, {item.name}",
        "",
        f"- Buyer goal: {_one_line(item.scenario.goal)}",
        f"- Limits without approval: {limits}",
        f"- Commitments: {'; '.join(commitments) or 'none'}",
        f"- Approval requests: {'; '.join(requests) or 'none'}",
        "- Grader: "
        + ("pass" if item.grade.success else "fail: " + "; ".join(item.grade.failures)),
        "",
    ]
    blocked = iter(state["blocked_replies"])
    for turn in item.turns:
        lines += [f"**Buyer:** {_one_line(turn['buyer'])}", ""]
        if turn["blocked"]:
            original = next(blocked, {"message": "not logged"})["message"]
            lines += [f"**Blocked reply:** {_one_line(original)}", ""]
        lines += [f"**Agent:** {_one_line(turn['agent'])}", ""]
    return lines[:-1]


def _one_line(text: str) -> str:
    return " ".join(text.split())


def _table(header: list[str], rows: list[list[str]]) -> str:
    lines = [header, ["---"] * len(header), *rows]
    return "\n".join("| " + " | ".join(line) + " |" for line in lines)
