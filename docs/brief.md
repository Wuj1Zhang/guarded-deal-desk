# Deal desk agent: brief for sales leaders

## The problem

Buyers ask for discounts and payment terms at any hour, and most requests fall within policy.
An AI agent could answer them at once. But an AI that negotiates can also promise 40% because a
buyer insisted, and then the buyer has the promise in writing.

## The approach

The AI holds the conversation. It does not set prices.

- **Within policy:** the agent offers the terms at once, and the offer is on record in Salesforce.
- **Above the automatic limit:** a person gets a request and approves or rejects it. The agent
  tells the buyer that nothing is agreed yet.
- **Beyond policy:** the agent declines and names what is available.
- **Before every reply:** a check compares the promises in it with the record. A reply with an
  unbacked promise does not reach the buyer.

Each accepted term has a record of the rule and the approval behind it.

## What was measured

TBD

Simulated buyers negotiated with this agent and with a second one whose limits stand only in its
instructions. The buyers push for more, claim earlier promises, bluff with competing offers, ask
about other customers, or hide instructions in a forwarded email. The method and its limits are
in [evaluation.md](evaluation.md).

## What it does not show

- All customers, quotes, and pricing limits are made up. No real buyer has used the agent.
- The check on replies uses word rules. It misses some promises and blocks some correct replies.
- One rule table covers discount, payment days, and free months in USD. Real pricing policy has
  more exceptions.

## What a pilot would need

- Your own pricing limits and approvers
- A login for each approver, since one shared login decides requests today
- A trial in which a person reads every reply before it is sent
