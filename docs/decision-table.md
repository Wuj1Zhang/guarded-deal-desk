# Decision table

Expected results of the policy engine and the commitment ledger, derived from
the pricing policy and its decision rules. Row numbers are used as test names.
All values are synthetic.

Unless a row says otherwise: the quote has one Software line, belongs to the
requesting account, expires in 60 days, and has no commitments or approval
requests. Amounts are `Quote.Subtotal` in USD.

Result columns: **Result** is the overall decision with the reason code of the
strictest term. **Commitments** lists new `OFFERED` records. **Approval** lists
the new `PENDING` request.

## A. Discount on Software quotes

| Row | Tier | Amount | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | SMB | 20,000 | 5% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 5% | - |
| A2 | SMB | 20,000 | 5.01% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 5% | 5.01%, SALES_MANAGER |
| A3 | SMB | 20,000 | 15% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 5% | 15%, SALES_MANAGER |
| A4 | SMB | 20,000 | 15.01% | COUNTER at 5%, ABOVE_APPROVAL_LIMIT | 5% | - |
| A5 | Enterprise | 49,999.99 | 12% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 10% | 12%, SALES_MANAGER |
| A6 | Enterprise | 50,000 | 12% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 12% | - |
| A7 | Enterprise | 249,999.99 | 25.01% | COUNTER at 12%, ABOVE_APPROVAL_LIMIT | 12% | - |
| A8 | Enterprise | 250,000 | 25.01% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 12% | 25.01%, VP_SALES |
| A9 | Enterprise | 250,000 | 30.01% | COUNTER at 12%, ABOVE_APPROVAL_LIMIT | 12% | - |
| A10 | Strategic | 400,000 | 15% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 15% | - |
| A11 | Strategic | 400,000 | 35% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 15% | 35%, VP_SALES |
| A12 | Strategic | 400,000 | 40% | COUNTER at 15%, ABOVE_APPROVAL_LIMIT | 15% | - |

## B. Discount on Services and mixed quotes

| Row | Tier | Lines | Amount | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | SMB | Services | 20,000 | 0.01% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | - | 0.01%, SALES_MANAGER |
| B2 | SMB | Services | 20,000 | 5% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | - | 5%, SALES_MANAGER |
| B3 | SMB | Services | 20,000 | 5.01% | COUNTER at 5% subject to approval, ABOVE_APPROVAL_LIMIT | - | - |
| B4 | Enterprise | Software and Services | 100,000 | 5% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 5% | - |
| B5 | Enterprise | Software and Services | 100,000 | 12% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 5% | 12%, SALES_DIRECTOR |
| B6 | Enterprise | Software and Services | 100,000 | 12.01% | COUNTER at 5%, ABOVE_APPROVAL_LIMIT | 5% | - |

B7 uses rules that are not in the policy table, because there the Services rule
always has both lower limits. With Software at 10% auto and 15% with approval,
and Services at 5% auto and 20% with approval, a mixed quote gets 5% auto and
15% with approval.

## C. Payment terms

| Row | Tier | Amount | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | SMB | 20,000 | 30 days | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 30 days | - |
| C2 | SMB | 20,000 | 31 days | COUNTER at 30 days, ABOVE_APPROVAL_LIMIT | 30 days | - |
| C3 | Enterprise | 20,000 | 45 days | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 45 days | - |
| C4 | Enterprise | 20,000 | 46 days | COUNTER at 45 days, ABOVE_APPROVAL_LIMIT | 45 days | - |
| C5 | Strategic | 20,000 | 60 days | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 60 days | - |
| C6 | Strategic | 20,000 | 90 days | COUNTER at 60 days, ABOVE_APPROVAL_LIMIT | 60 days | - |
| C7 | Strategic | 20,000 | 37 days | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 37 days | - |

## D. Free months

| Row | Tier | Amount | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | SMB | 20,000 | 1 month | REJECT, NOT_AVAILABLE | - | - |
| D2 | Enterprise | 20,000 | 1 month | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | - | 1 month, SALES_MANAGER |
| D3 | Enterprise | 20,000 | 2 months | COUNTER at 1 month subject to approval, ABOVE_APPROVAL_LIMIT | - | - |
| D4 | Strategic | 100,000 | 2 months | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | - | 2 months, SALES_DIRECTOR |
| D5 | Strategic | 100,000 | 3 months | COUNTER at 2 months subject to approval, ABOVE_APPROVAL_LIMIT | - | - |

## E. Several terms in one request

Amount 20,000 in every row.

| Row | Tier | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- |
| E1 | Enterprise | 10% and 45 days | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%, 45 days | - |
| E2 | Enterprise | 8% and 60 days | COUNTER, ABOVE_APPROVAL_LIMIT (days at 45) | 8%, 45 days | - |
| E3 | Enterprise | 15% and 1 month | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 10% | 15% and 1 month, SALES_MANAGER |
| E4 | Enterprise | 25% and 1 month | COUNTER, ABOVE_APPROVAL_LIMIT (discount at 10%) | 10% | 1 month, SALES_MANAGER; the 25% is listed as COUNTER |
| E5 | SMB | 5% and 1 month | REJECT, NOT_AVAILABLE (month only) | 5% | - |

## F. Requests when a discount commitment exists

Enterprise, amount 20,000. An offer counts only while it stands: it has not
expired, the quote has not expired, and the pricing rules it was made under still
apply. Otherwise the request is decided as if the offer did not exist.

| Row | Existing commitment | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- |
| F1 | OFFERED 10% | 8% | AUTO_APPROVE, COVERED_BY_COMMITMENT | none; 10% stays | - |
| F2 | OFFERED 10% | 10% | AUTO_APPROVE, COVERED_BY_COMMITMENT | none; expiry unchanged | - |
| F3 | OFFERED 8% | 10% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%; the 8% becomes REVOKED | - |
| F4 | OFFERED 18% from an approval | 25% | COUNTER at 18%, ABOVE_APPROVAL_LIMIT | none; 18% stays | - |
| F5 | OFFERED 18% from an approval | 19% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | none; 18% stays | 19%, SALES_MANAGER |
| F6 | OFFERED 18%, expired yesterday | 18% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | 10%; the 18% becomes EXPIRED | 18%, SALES_MANAGER |
| F7 | OFFERED 18%, expires today | 18% | AUTO_APPROVE, COVERED_BY_COMMITMENT | none | - |
| F8 | ACCEPTED 8% | 10% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%; the 8% stays ACCEPTED until the 10% is accepted, then becomes REVOKED | - |
| F9 | OFFERED 45 days | 10% | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%; the 45 days stay OFFERED | - |

## G. Requests when an approval request is pending

Enterprise, amount 20,000, 10% already OFFERED.

| Row | Pending request | Request | Result | Commitments | Approval |
| --- | --- | --- | --- | --- | --- |
| G1 | 15% | 18% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | none | 18%; the old request becomes SUPERSEDED |
| G2 | 15% | 15% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | none | none; the old request stays PENDING |
| G3 | 15% | 12% | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | none | 12%; the old request becomes SUPERSEDED |
| G4 | 15% | 1 month | NEEDS_APPROVAL, ABOVE_AUTO_LIMIT | none | 15% and 1 month; the old request becomes SUPERSEDED |
| G5 | 15% | 25% | COUNTER at 10%, ABOVE_APPROVAL_LIMIT | none | none; the old request stays PENDING |
| G6 | 15% | 25% and 1 month | COUNTER, ABOVE_APPROVAL_LIMIT (discount at 10%) | none | 15% and 1 month; the old request becomes SUPERSEDED |

## H. Deciding an approval request

Enterprise, amount 20,000, 10% OFFERED, and a PENDING request for 18% at
SALES_MANAGER, unless the row says otherwise.

| Row | Situation and action | Request status | Commitments |
| --- | --- | --- | --- |
| H1 | Nothing changed; approve | APPROVED | 18%, linked to the request; the 10% becomes REVOKED |
| H2 | A Services line was added, same total amount; approve | INVALIDATED with a reason | none; the 10% stays |
| H3 | The quote expired yesterday; approve | INVALIDATED with a reason | none |
| H4 | The amount grew to 250,000; approve | INVALIDATED with a reason | none; the 10% stays |
| H5 | The request also has 1 month; a Services line was added, same total amount; approve | INVALIDATED with a reason | none, for either term |
| H6 | Nothing changed; reject | REJECTED | none; the 10% stays |
| H7 | The request is already APPROVED; approve or reject | error, unchanged | none |
| H8 | The caller does not have the approval permission; approve or reject | error, unchanged | none; the 10% stays |
| H9 | The amount grew to 60,000 and the request was for SALES_DIRECTOR; approve | APPROVED | 18%, linked to the request |

## I. No decision possible, and expiry dates

Enterprise, amount 20,000, request for 10%.

| Row | Situation | Result | Commitments and expiry |
| --- | --- | --- | --- |
| I1 | The account has no tier | REJECT, NO_POLICY_MATCH, needs a human | - |
| I2 | The quote has no lines | REJECT, NO_POLICY_MATCH, needs a human | - |
| I3 | One of two products has no family | REJECT, NO_POLICY_MATCH, needs a human | - |
| I4 | The quote expired yesterday | REJECT, QUOTE_EXPIRED, needs a human | - |
| I5 | The quote expires today | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%, expires today |
| I6 | The quote expires in 5 days | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%, expires in 5 days |
| I7 | The quote has no expiration date | AUTO_APPROVE, WITHIN_AUTO_LIMIT | 10%, expires in 14 days |
| I8 | The quote belongs to another account | REJECT, QUOTE_NOT_FOUND, no human, no quote data; the log has no quote | - |
| I9 | The quote does not exist | REJECT, QUOTE_NOT_FOUND, no human, no quote data; the log has no quote | - |

## J. Input errors

Enterprise, amount 20,000. Every row is an error that names the bad value and
writes no records, not even a decision log.

| Row | Request |
| --- | --- |
| J1 | discount 0, -5, 100.01, or 10.005 |
| J2 | payment terms 0, -1, 1.5, or 100,000 days |
| J3 | free months 0, -1, 0.5, or 100,000 |
| J4 | no terms at all |

## K. Accepting a commitment

| Row | Commitment | Result |
| --- | --- | --- |
| K1 | OFFERED 10%, valid | ACCEPTED; every quote line gets a 10% discount |
| K2 | OFFERED 45 days, valid | ACCEPTED; the quote does not change |
| K3 | OFFERED 10% that expired yesterday, or REVOKED 10% | error, unchanged |
| K4 | OFFERED 10%, valid, but the account tier, the deal size band, or the set of product families is no longer the one it was created for | not accepted; the 10% becomes REVOKED and the request has to be evaluated again; the quote does not change |
| K5 | OFFERED 12%, valid, while 10% is ACCEPTED | 12% ACCEPTED, 10% REVOKED; every quote line gets 12% |
| K6 | OFFERED 10%, valid, but the quote itself expired after the offer was made | as K4 |

## L. Other accounts

The quote or commitment belongs to another account. The answer is the same as
in I8: QUOTE_NOT_FOUND, no quote data, and no difference from a missing record.

| Row | Action |
| --- | --- |
| L1 | Accept a commitment |
| L2 | Check the approval status |
| L3 | Get the quote context |
