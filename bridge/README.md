# Bridge

Node service between the console or the evaluation harness and Salesforce.
Node 24 runs the TypeScript files directly, so there is no build step.

```
npm ci
npm test
npm run check      # types, lint, formatting
```

## Agent

`Deal_Desk_Agent.agent` names the user that runs the agent. In another org,
create one with `sf org create agent-user` and change `default_agent_user`. Then,
from the repository root:

```
sf project deploy start --source-dir force-app --dry-run
sf project deploy start --source-dir force-app
sf org assign permset --name Deal_Desk_Agent --on-behalf-of <agent user>
sf agent publish authoring-bundle --api-name Deal_Desk_Agent --skip-retrieve
sf agent activate --api-name Deal_Desk_Agent --version <version>
sf data query --query "SELECT Id FROM BotDefinition WHERE DeveloperName = 'Deal_Desk_Agent'"
```

Put the id in `.env` as `SALESFORCE_AGENT_ID`. A new version can take a moment to
become active.

## Login

The bridge logs in as its own user, which can read deals, write the guard log, and
decide approval requests, but cannot write commitments. To set it up in an org:

1. Create a user with the profile "Minimum Access - API Only Integrations".
2. Assign it the license `SalesforceAPIIntegrationPsl` with
   `sf org assign permsetlicense` and the permission set `Deal_Desk_Bridge` with
   `sf org assign permset`.
3. Select it as the run-as user of the client credentials flow in the policies of
   the External Client App.

## Run

`npm start` listens on `127.0.0.1:3000` (`BRIDGE_PORT` changes the port). It has no
login of its own, so do not expose it to a network.

| Request                       | Body                                                       | Answer                                             |
| ----------------------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| `POST /sessions`              | `accountId`, `quoteId`, optional `runId`, `guard`, `agent` | `sessionId`, `greeting`                            |
| `POST /sessions/:id/messages` | `text`                                                     | `reply`, `blocked`, `claims`                       |
| `DELETE /sessions/:id`        |                                                            | 204                                                |
| `POST /approvals/:id`         | `approve`                                                  | `status`, `reason`                                 |
| `GET /deals`                  |                                                            | `quotes`, and `approvals` that wait for a decision |
| `GET /events`                 |                                                            | server-sent deal events, new ones only             |
| `GET /limit`                  |                                                            | `messages` that the hourly limit still allows      |

`agent` is `enforced` (the default) or `instructions`, the baseline agent of the
evaluation. Its id goes in `SALESFORCE_BASELINE_AGENT_ID`.

Errors have the form `{ "error": "..." }`. Status 429 means that the hourly
generation limit is used up; `Retry-After` says how many seconds to wait. Status 502
means that a Salesforce call failed. A reply that could not be checked is never
returned.

## Guard

`src/guard.ts` finds percentages, days, months, and amounts in each agent reply.

- A number that the ledger backs may be stated in any way.
- A number from the latest approval request, or one the buyer just proposed, may be
  repeated only if the sentence says that it is not agreed.
- Every other number is blocked.
- While the buyer waits for an answer about terms that the ledger does not back, the
  reply has to refuse, ask back, or name backed terms. Anything else, such as "consider
  it done", is taken as a promise and blocked.

Instead of a blocked reply the buyer reads what the ledger says: the terms on record and
the ones waiting for a decision. The original goes to `Guard_Log__c`.

These are English word rules, not language understanding.
In a blind test with 100 new replies, written without knowledge of the rules, 4 of 50
promises got through and 13 of 50 correct replies were blocked. The causes were then
fixed, so the rates for new wording are not known any better than that. In doubt they block, which costs a
natural answer but not a correct one. A promise in words that no rule knows can
still pass; `test/guardReplies.ts` has the sets of replies used for tuning. The policy
engine, not the guard, decides what is recorded. The greeting is fixed text and is not
checked. With `"guard": false` a session returns the original reply and
still reports the claims, for comparison runs.

## Checks against the org

```
node --env-file=../.env scripts/checkGuard.ts    # no LLM generations
node --env-file=../.env scripts/checkAgent.ts    # about 20 LLM generations
sf apex run --file ../data/reset-deals.apex
```

All agent messages share one limit of 120 generations per hour, counted in
`.state/generations.json`. The count is wrong if that file is deleted or the clock is
moved forward.
