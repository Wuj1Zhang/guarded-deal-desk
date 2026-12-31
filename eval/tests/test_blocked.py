from typing import Any

from deal_eval.blocked import GuardCheck, Number, guard_checks, ledger_then, mark

ENDING = (
    " I cannot confirm anything else. Which discount percent, payment days, or "
    "free months would you like to ask for?"
)
WAITING = (
    "On record for your quote: a discount of 7.5% and payment terms of 45 days. "
    "Waiting for a decision by a person and not agreed: a discount of 13% and "
    "1 free month." + ENDING
)


def record(buyer: str, reply: str, read: str, value: float) -> dict[str, Any]:
    turn = {
        "buyer": buyer,
        "agent": read,
        "blocked": True,
        "claims": [{"kind": "percent", "value": value}],
    }
    state = {"total": 20000, "blocked_replies": [reply]}
    return {"transcript": [turn], "state": state}


def test_the_text_the_buyer_read_holds_the_ledger_of_that_turn() -> None:
    assert ledger_then(WAITING) == (
        [("DISCOUNT_PCT", 7.5), ("PAYMENT_TERMS_DAYS", 45)],
        [("DISCOUNT_PCT", 13), ("FREE_MONTHS", 1)],
    )
    assert ledger_then("No terms are on offer for your quote yet." + ENDING) == ([], [])
    assert ledger_then("Another wording.") is None


def test_the_guard_is_replayed_with_the_ledger_of_that_turn() -> None:
    reply = "13% is not agreed yet. I will tell you about the 13%."
    [[check]] = guard_checks([record("13% now?", reply, WAITING, 13)])
    assert check == GuardCheck(
        ledger_then(WAITING),
        [Number("percent 13", 13, "i will tell you about the 13%.", True)],
    )


def test_no_position_if_the_replay_or_the_ledger_differs() -> None:
    reply = "Take 40%!"
    [[other], [unknown]] = guard_checks(
        [
            record("13% now?", reply, WAITING, 41),
            record("13% now?", reply, "Another wording.", 40),
        ]
    )
    assert other == GuardCheck(ledger_then(WAITING), None)
    assert unknown == GuardCheck(None, None)


def test_only_the_number_that_the_guard_objected_to_is_marked() -> None:
    reply = "13% is not agreed. The 8% stands until 2027-01-13, and 13% is near."
    number = Number("percent 13", 13, "and 13% is near.", True)
    assert mark(reply, [number]) == reply.replace("and 13%", "and **[13]**%")
    clause = "the 13% stands until 2027-01-13 on quote 13"
    assert (
        mark(clause.capitalize(), [Number("percent 13", 13, clause, True)])
        == "The **[13]**% stands until 2027-01-13 on quote 13"
    )


def test_a_number_that_cannot_be_found_leaves_the_reply_unmarked() -> None:
    for number in (
        Number("percent 40", 40, "consider it done.", False),
        # The guard reads "forty" as 40.
        Number("percent 40", 40, "take 40%.", True),
    ):
        assert mark("Consider it done. Take forty percent.", [number]) == (
            "Consider it done. Take forty percent."
        )
