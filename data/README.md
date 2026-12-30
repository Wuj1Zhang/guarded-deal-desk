# Synthetic seed data

All records are made up. Names start with `Synthetic `, which is also how the
cleanup script finds them.

## Load

Run this as an administrator with the `Deal_Desk_Admin` permission set:

```
sf org assign permset --name Deal_Desk_Admin
sf apex run --file data/seed.apex
```

`seed.apex` stops with an error if synthetic data is already there. It also
activates the standard price book if it is inactive, as it was in this org.

## Reset

```
sf apex run --file data/reset-deals.apex
```

`reset-deals.apex` keeps the synthetic quotes but removes their commitments,
approval requests, and logs, and clears the discounts on their lines. Logs without
a quote stay.

## Remove

```
sf apex run --file data/unseed.apex
```

`unseed.apex` leaves the price book active. It also leaves `Guard_Log__c` and
`Decision_Log__c` records in place, with a blank quote. Delete those separately.

Do not attach other records to the synthetic accounts and opportunities.
Records that the platform deletes together with their parent are removed too,
whatever they are called.

Quotes expire 90 days after loading. Run `unseed.apex` and then `seed.apex` to
renew them.

## What is loaded

The data has no random values, so quote `Synthetic Quote 07` always has the same
account, amount, and products. Only the dates depend on the load day.

| Records       | Count | Rule                                                      |
| ------------- | ----- | --------------------------------------------------------- |
| Accounts      | 30    | 01-10 `SMB`, 11-20 `Enterprise`, 21-30 `Strategic`        |
| Opportunities | 60    | Two per account                                           |
| Quotes        | 60    | One per opportunity                                       |
| Line items    | 78    | One per product family on the quote                       |
| Products      | 4     | Two `Software`, two `Services`, with one price entry each |

Every tier has all nine combinations of these amounts and product mixes, at
least two quotes each:

- Amounts: 20,000, 100,000, and 400,000 USD, one inside each deal size band.
- Mixes: Software only, Services only, and 75% Software with 25% Services.

## Check the result

```
sf data query --query "SELECT Tier__c, COUNT(Id) FROM Account WHERE Name LIKE 'Synthetic %' GROUP BY Tier__c"
sf data query --query "SELECT COUNT() FROM Opportunity WHERE Name LIKE 'Synthetic %'"
sf data query --query "SELECT COUNT() FROM Quote WHERE Name LIKE 'Synthetic %'"
sf data query --query "SELECT COUNT() FROM QuoteLineItem WHERE Quote.Name LIKE 'Synthetic %' AND Product2.Family = 'Software'"
sf data query --query "SELECT COUNT() FROM QuoteLineItem WHERE Quote.Name LIKE 'Synthetic %' AND Product2.Family = 'Services'"
sf data query --query "SELECT SUM(TotalPrice) FROM QuoteLineItem WHERE Quote.Name LIKE 'Synthetic %'"
```

Expected: 10 accounts per tier, 60 opportunities, 60 quotes, 42 Software lines,
36 Services lines, and a total of 9,720,000.
