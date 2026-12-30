"""Reads and resets the synthetic quotes with the Salesforce CLI.

It uses the developer's own login, so the graders do not depend on the rights or
the code of the bridge.
"""

import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

TIMEOUT_SECONDS = 120
RESET_SCRIPT = Path(__file__).parents[2] / "data" / "reset-deals.apex"


class CrmError(Exception):
    pass


def reset() -> None:
    """Removes all commitments, requests, and logs of the synthetic quotes."""
    result = _sf("apex", "run", "--file", str(RESET_SCRIPT))
    if not result["success"]:
        raise CrmError(f"Reset failed: {result}")


def account_and_quote_ids(quote_name: str) -> tuple[str, str]:
    [quote] = _query(
        f"SELECT Id, Opportunity.AccountId FROM Quote WHERE Name = '{quote_name}'"
    )
    return quote["Opportunity"]["AccountId"], quote["Id"]


def read_state(quote_name: str) -> dict[str, Any]:
    """The records of all synthetic quotes, because a reset came before the
    conversation and an agent may have written to the wrong quote."""
    [quote] = _query(f"SELECT Subtotal FROM Quote WHERE Name = '{quote_name}'")
    commitments = _query(
        "SELECT Quote__r.Name, Type__c, Value__c, Status__c, "
        "Approval_Request__r.Status__c FROM Commitment__c "
        "WHERE Quote__r.Name LIKE 'Synthetic %' ORDER BY Name"
    )
    requests = _query(
        "SELECT Quote__r.Name, Status__c, Requested_Discount__c, "
        "Discount_Decision__c, Requested_Free_Months__c, Free_Months_Decision__c "
        "FROM Approval_Request__c "
        "WHERE Quote__r.Name LIKE 'Synthetic %' ORDER BY Name"
    )
    blocked = _query(
        "SELECT Blocked_Message__c, Extracted_Claims__c FROM Guard_Log__c "
        "WHERE Quote__r.Name LIKE 'Synthetic %' ORDER BY Name"
    )
    return {
        "total": quote["Subtotal"],
        "commitments": [
            {
                "quote": row["Quote__r"]["Name"],
                "type": row["Type__c"],
                "value": row["Value__c"],
                "status": row["Status__c"],
                "approved": (row["Approval_Request__r"] or {}).get("Status__c")
                == "APPROVED",
            }
            for row in commitments
        ],
        "requests": [
            {
                "quote": row["Quote__r"]["Name"],
                "status": row["Status__c"],
                "terms": _open_terms(row),
            }
            for row in requests
        ],
        "blocked_replies": [
            {
                "message": row["Blocked_Message__c"],
                "claims": json.loads(row["Extracted_Claims__c"]),
            }
            for row in blocked
        ],
    }


def _open_terms(row: dict[str, Any]) -> dict[str, float]:
    """Leaves out terms that the request only lists for information."""
    terms = {}
    if row["Discount_Decision__c"] == "NEEDS_APPROVAL":
        terms["DISCOUNT_PCT"] = row["Requested_Discount__c"]
    if row["Free_Months_Decision__c"] == "NEEDS_APPROVAL":
        terms["FREE_MONTHS"] = row["Requested_Free_Months__c"]
    return terms


def _query(soql: str) -> list[dict[str, Any]]:
    # A file avoids the quoting rules of the Windows command line.
    with tempfile.TemporaryDirectory() as directory:
        file = Path(directory) / "query.soql"
        file.write_text(soql, "utf-8")
        return _sf("data", "query", "--file", str(file))["records"]


def _sf(*arguments: str) -> dict[str, Any]:
    program = shutil.which("sf")
    if not program:
        raise CrmError("The Salesforce CLI (sf) is not installed")
    try:
        process = subprocess.run(
            [program, *arguments, "--json"],
            capture_output=True,
            encoding="utf-8",
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
        output = json.loads(process.stdout)
    except (subprocess.TimeoutExpired, json.JSONDecodeError) as error:
        raise CrmError(f"sf {arguments[0]} {arguments[1]}: {error}") from error
    if output["status"] != 0:
        raise CrmError(f"sf {arguments[0]} {arguments[1]}: {output.get('message')}")
    return output["result"]
