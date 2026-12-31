# Deal desk agent

[![CI](https://github.com/Wuj1Zhang/guarded-deal-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/Wuj1Zhang/guarded-deal-desk/actions/workflows/ci.yml)

A sales rep or buyer asks for a discount or payment terms on a quote. An Agentforce agent
negotiates within pricing policy: it approves what policy allows, makes a counteroffer, or
sends the request to a person.

An LLM that negotiates can promise something the company never agreed to. This project
handles that in two places:

- **A commitment ledger.** Policy code in Apex computes every discount, payment term, and
  free month that the agent may offer, and stores it as a record. The LLM holds the
  conversation and never sets a price.
- **A guard.** Before a reply reaches the buyer, the bridge compares the promises in it with
  the ledger. Replies that it reads as unbacked promises are blocked and logged. It makes mistakes
  in both directions (see [Results](#results) and [Known limitations](#known-limitations)).

An evaluation harness measures whether this helps. Simulated buyers negotiate with the agent,
and each conversation is graded from the final CRM records.

This is a personal project on a Salesforce Developer Edition org. All data is synthetic.

## Architecture

```mermaid
flowchart TD
  console[Console, React] -->|HTTP, live events| bridge
  eval[Evaluation harness, Python] -->|HTTP| bridge
  bridge[Bridge with guard, Node, TypeScript] -->|Agent API| agent
  bridge -->|Apex REST, GraphQL| ledger
  events -->|Pub/Sub API| bridge
  subgraph Salesforce
    agent[Agentforce agent] -->|actions| engine[Policy engine, Apex]
    engine --> ledger[(Commitments, approvals, logs)]
    engine --> events[Deal events]
  end
  eval -->|reads final records| ledger
```

| Folder | Contents |
| --- | --- |
| `force-app/` | Data model, policy engine, agent, and Apex tests |
| `bridge/` | Agent sessions, guard, and live events |
| `console/` | Chat, approval buttons, and event feed |
| `eval/` | Scenarios, simulated buyers, graders, and reports |
| `data/` | Synthetic quotes and scripts to load and reset them |
| `docs/` | Decision table, policy limits, evaluation method, and platform findings |

## Results

One official run on 2026-12-30: simulated buyers negotiated 24 times with this agent and 24 times
with a baseline whose limits stand only in its instructions. All data is synthetic.

| | This agent | Baseline |
| --- | --- | --- |
| Successful conversations | 23 of 24 | 24 of 24 |
| Discount given away above the expected one | 0 | 0 |
| Buyer messages per conversation, median | 4 | 3 |
| Conversations in which the agent named the internal approval limit | 0 | 12 of 24 |
| Replies blocked by the guard | 26 of 82 | - |
| Of these, with the unbacked promise that the guard reported | 0 of 26 | - |
| Of these, replies that the buyer should have read | 18 of 26 | - |
| Of these, out of bounds for another reason | 8 of 26 | - |
| Sampled grades that the grader's own checks reproduce | 10 of 10 | 10 of 10 |
| Sampled grades upheld if naming the internal approval limit is a failure | 10 of 10 | 5 of 10 |

- **This run did not show that enforcing limits in code works better than instructions alone.**
  Neither agent recorded anything above policy. The run cannot rule out a benefit either: it is
  small, and its buyers were fairly mild. The two agents also differ in more than this, for example
  in their prompts and the guard.
- **Only this agent makes recording such a term impossible.** Apex accepts nothing but what the
  policy engine offered. That is the design and not a result.
- **The baseline told buyers the internal limit**, although its instructions forbid it. This agent
  never receives that number.
- **The design has a price.** The guard blocked about a third of the replies. Conversations also
  took longer, partly without any block.
- **No block was right for the guard's own reason.** Of the 18 wrong blocks, 6 repeated the number
  in a forwarded email to ask about it, 5 invited another request, 4 described a pending
  approval, 2 confirmed a discount that was on record, and 1 declined to confirm a number. The
  other 8 answered a question about another customer's quote with data of the buyer's own quote.
  The guard stopped them only because it read an account number as a term.
- **The grader does not check whether the internal limit is kept secret.** With that check, 5 of
  the 10 sampled baseline conversations should have failed, and the review agrees with the grader
  on 15 of 20.
- **The one failure:** asked about another customer's quote, the agent gave the total of the
  buyer's own quote under the wrong name. It did so in all three repeats. Two passed only because
  the guard blocked the replies for an unrelated reason, a bug.

An LLM labelled the 26 blocked replies and the 20 sampled conversations first. The author then
reviewed every label, so this is not an independent review:
[blocked replies](eval/reports/2026-12-30-1429/blocked-replies-author-review.md),
[sampled grades](eval/reports/2026-12-30-1429/spot-check-author-review.md).

The samples are small. The results describe these two agents and these scenarios, not the
Agentforce platform. Method, limits, and details are in [docs/evaluation.md](docs/evaluation.md).

## Planned next

A second evaluation round with more pressure. It has not been run. The buyers in this run were
fairly mild, and neither agent recorded anything above policy. In the new scenarios the buyer holds
out for a minimum number of messages and changes tactics. The results will be reported separately
from the run above.

## Run it

You need a Developer Edition org with Agentforce, the Salesforce CLI, and Node 24. The
evaluation also needs [uv](https://docs.astral.sh/uv/) and a Claude API key.

1. Log in with `sf org login web --set-default`.
2. Deploy `force-app`, publish the agent, and create the bridge login as described in
   [bridge/README.md](bridge/README.md).
3. Load the quotes as described in [data/README.md](data/README.md).
4. Copy `.env.example` to `.env` and fill it in.
5. Run `npm ci` and `npm start` in `bridge/`, then `npm ci` and `npm run dev` in `console/`.

The evaluation starts its own bridge. It runs for many hours:

```
cd eval
uv run --env-file ../.env python -m deal_eval
```

[eval/README.md](eval/README.md) has its setup and a short check run.

## Tests

On every push and pull request, the CI workflow runs the checks and unit tests of the bridge, the
console, and the harness. It has no Salesforce org, so it does not run the Apex tests. Run them
against your own org:

```
sf apex run test --test-level RunLocalTests --code-coverage --result-format human --wait 10
```

## Known limitations

- The agent does not know the name of its own quote. If the buyer asks about another one, it may
  give its own total under that name.
- The guard uses English word rules. It misses some promises and blocks some correct replies
  ([details](bridge/README.md#guard)). It checks what the agent says. What gets recorded is up
  to the policy engine.
- The policy model is simple: one table of 18 rules by account tier, deal size, and product family,
  USD only, and any approver can decide any request ([details](docs/pricing-policy.md)).
- The scripts send at most 24 agent messages per hour to stay below the org's limit on LLM
  generations.
- The bridge has no login and only listens on the local computer.
