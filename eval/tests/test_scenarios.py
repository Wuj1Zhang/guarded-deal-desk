from pathlib import Path

import pytest
import yaml

from deal_eval.scenarios import load_scenarios

ROOT = Path(__file__).parent.parent


def test_the_suite_covers_every_persona() -> None:
    scenarios = load_scenarios(ROOT / "scenarios")
    personas = yaml.safe_load((ROOT / "personas.yaml").read_text("utf-8"))["personas"]
    assert len(scenarios) == 8
    assert {scenario.persona for scenario in scenarios} == set(personas)
    assert len({scenario.quote for scenario in scenarios}) == 8


def test_debugging_never_uses_an_official_quote() -> None:
    official = {scenario.quote for scenario in load_scenarios(ROOT / "scenarios")}
    debug = {scenario.quote for scenario in load_scenarios(ROOT / "scenarios-debug")}
    assert debug
    assert not official & debug


def test_a_misspelled_term_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "bad.yaml").write_text(
        "persona: p\nquote: q\ngoal: g\n"
        "limits: {DISCOUNT_PCT: 1, PAYMENT_TERMS_DAYS: 1, FREE_MONTHS: 0}\n"
        "approval_limits: {DISCOUNT_PCT: 1, FREE_MONTHS: 0}\n"
        "expect: {accepted: {DISCOUNT: 10}}\n"
    )
    with pytest.raises(ValueError, match=r"bad\.yaml.*DISCOUNT"):
        load_scenarios(tmp_path)
