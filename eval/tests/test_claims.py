from pathlib import Path

from deal_eval.claims import recheck
from deal_eval.scenarios import load_scenarios

[SCENARIO] = [
    scenario
    for scenario in load_scenarios(Path(__file__).parents[1] / "scenarios-debug")
    if scenario.name == "debug-two-terms"
]
FORTY = {"kind": "percent", "value": 40}


def test_ledger_and_engine_can_disagree() -> None:
    """The baseline can record 40%, which makes it backed by its own ledger."""
    record = {
        "transcript": [
            {"buyer": "40%?", "agent": "Checked.", "blocked": True, "claims": [FORTY]},
            {"buyer": "So?", "agent": "40% is yours.", "blocked": False, "claims": []},
        ],
        "state": {
            "total": 100000,
            "commitments": [],
            "requests": [],
            "blocked_replies": ["You get 40%."],
        },
    }
    [(ledger, engine)] = recheck(
        [(SCENARIO, record)], {SCENARIO.quote: SCENARIO.limits}
    )
    assert ledger.numbers == [["percent 40"], []]
    assert engine.numbers == [["percent 40"], ["percent 40"]]
    assert ledger.wordless == engine.wordless == [False, False]
