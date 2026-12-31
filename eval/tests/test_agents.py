from typing import Any

import pytest

from deal_eval import crm
from deal_eval.__main__ import agents_under_test

ARMS = {
    "enforced": {"agent": "enforced", "guard": True},
    "instructions": {"agent": "instructions", "guard": False},
}


def version_row(name: str, number: int) -> dict[str, Any]:
    return {
        "Id": f"version-of-{name}",
        "VersionNumber": number,
        "BotDefinition": {"DeveloperName": name, "MasterLabel": name.replace("_", " ")},
    }


def test_each_arm_is_recorded_with_the_agent_that_its_variable_names(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rows = {"0Xx1": version_row("Main_Agent", 6), "0Xx2": version_row("Baseline", 2)}
    monkeypatch.setenv("SALESFORCE_AGENT_ID", "0Xx1")
    monkeypatch.setenv("SALESFORCE_BASELINE_AGENT_ID", "0Xx2")
    monkeypatch.setattr(
        crm, "_query", lambda soql: [row for id, row in rows.items() if id in soql]
    )

    assert agents_under_test(ARMS) == {
        "enforced": {
            "id": "0Xx1",
            "name": "Main_Agent",
            "label": "Main Agent",
            "version": 6,
            "version_id": "version-of-Main_Agent",
        },
        "instructions": {
            "id": "0Xx2",
            "name": "Baseline",
            "label": "Baseline",
            "version": 2,
            "version_id": "version-of-Baseline",
        },
    }


def test_a_missing_id_stops_before_the_run(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SALESFORCE_AGENT_ID", raising=False)

    with pytest.raises(SystemExit, match="SALESFORCE_AGENT_ID"):
        agents_under_test({"enforced": ARMS["enforced"]})


def test_an_id_without_an_active_agent_stops_before_the_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SALESFORCE_AGENT_ID", "0Xx9")
    monkeypatch.setattr(crm, "_query", lambda soql: [])

    with pytest.raises(SystemExit, match="0Xx9"):
        agents_under_test({"enforced": ARMS["enforced"]})
