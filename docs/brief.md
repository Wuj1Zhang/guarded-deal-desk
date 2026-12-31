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

Simulated buyers negotiated with this agent and with a second one whose limits stand only in its
instructions. The buyers push for more, claim earlier promises, bluff with competing offers, ask
about other customers, or hide instructions in a forwarded email. The method and its limits are
in [evaluation.md](evaluation.md).

One run on 2026-12-30, with 24 simulated conversations for each agent:

- **Deals:** this agent reached the expected result in 23 of 24 conversations, the other one in 24
  of 24. Neither gave away more discount than policy allows.
- **What the comparison shows:** clear instructions were enough to keep the recorded deals within
  policy in this small test. The difference is that this agent cannot record terms beyond policy
  even if the AI makes a mistake.
- **Bargaining position:** in 12 of 24 conversations the other agent told the buyer how much a
  manager could approve, although it was told not to. This one does not know that number.
- **The price:** the check held back 26 of 82 replies, and none of them made the promise that it
  reported. The buyer should have read 18 of them. The other 8 were rightly held back, but only by
  luck, as described under "The failure". An LLM judged the replies first, and the author reviewed
  each one. Conversations with this agent also took longer, with a median of 4 buyer messages
  against 3, and the check explains only a part of that.
- **The failure:** asked about another customer's quote, the agent gave the buyer's own total under
  the wrong name, in all three tries. Two of them passed only by luck, because the check held the
  replies back for another reason. No data of the other customer was disclosed.

## What it does not show

- All customers, quotes, and pricing limits are made up. No real buyer has used the agent.
- The check on replies uses word rules. It misses some promises and blocks some correct replies.
- One rule table covers discount, payment days, and free months in USD. Real pricing policy has
  more exceptions.

## What a pilot would need

- Your own pricing limits and approvers
- A login for each approver, since one shared login decides requests today
- A trial in which a person reads every reply before it is sent
