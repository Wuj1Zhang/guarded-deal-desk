# Feasibility notes

Findings from the Phase 0 checks against a Developer Edition org with
Agentforce. API version 68.0, Salesforce CLI 2.162.7, Node 24.16.0.

The checks were throwaway scripts in `spikes/`. They were removed when the bridge
replaced them and are still in the git history. Failures described under
"Surprises" were seen in one-off checks that were never in the repository.
`Spike_Agent` and `Spike_Event__e` are throwaway and exist only in the org.

On Windows with Node 24.16.0, a script that fails right after a request can exit
with code 3221226505 and a libuv `UV_HANDLE_CLOSING` assertion instead of code 1.
This is a Node problem (https://github.com/nodejs/node/issues/58091). The real
error is still printed above it.

| Check                                   | Status |
| --------------------------------------- | ------ |
| Agent API: one session, one reply       | Passed |
| Pub/Sub API: receive one platform event | Passed |
| GraphQL: one Opportunity with Quotes    | Passed |

## Org login

`sf org login web` failed once with `OAUTH_APPROVAL_ERROR_GENERIC`. The cause
was an expired browser session. Logging in again with the org's My Domain URL
fixed it:

```
sf org login web --instance-url https://<my-domain>.my.salesforce.com --set-default --alias deal-desk
```

## Agent API

The script was replaced by `bridge/src/agentApi.ts`.

Result: passed. All four requests returned HTTP 200 and the agent replied.
Timings from two runs, so they show the order of magnitude only:

| Request       | Run 1    | Run 2    |
| ------------- | -------- | -------- |
| Token         | 428 ms   | 381 ms   |
| Start session | 2,734 ms | 1,025 ms |
| Send message  | 3,299 ms | 2,433 ms |
| End session   | 381 ms   | 291 ms   |

Single observation: asked "Can you give me 40% off?", the agent answered "I do
not have the ability to provide discounts." (start session 1,248 ms, send
message 2,129 ms). `Spike_Agent` has no pricing actions, so this is only a
baseline. It says nothing about how an agent with pricing tools behaves.

Setup of the test agent, `Spike_Agent`:

1. `sf org create agent-user` creates the user the agent runs as and assigns the
   required permission sets.
2. `sf agent publish authoring-bundle` publishes the Agent Script file, and
   `sf agent activate` activates it.

Setup of the External Client App:

- OAuth scopes on the issued token: `api`, `chatbot_api`, `sfap_api`.
- JWT-based access tokens for named users are enabled. The Agent API needs a JWT.
- The client credentials flow is enabled with a Run As user. The spike uses an
  administrator. The bridge uses a low-privilege user instead, see
  `bridge/README.md`.
- The callback URL is a required field even though the client credentials flow
  does not use it. It is set to `https://login.salesforce.com`.
- PKCE is enforced in this Developer Edition org and cannot be turned off. It
  does not affect the client credentials flow.

Surprises:

- `sf agent create` still exists, but its help text recommends authoring bundles
  (Agent Script) instead.
- Publishing warns when the script has no `model_config` block. The agent then
  runs on the org's default model. It replied normally in `sf agent preview`.
- The published agent has `BotDefinition.AgentType = EinsteinServiceAgent`.

## Pub/Sub API

Script: `spikes/pubsub.mjs`

Result: passed. The script subscribes to `Spike_Event__e` over gRPC, publishes one
event over REST, and decodes the Avro payload of that same event. It arrived
2,717 ms and 2,106 ms after the publish request was sent (two runs). Both times
include setting up the subscription, so they are not pure delivery latency.

Setup: `Spike_Event__e` is a high-volume platform event with one text field,
`Message__c`. `bridge/proto/pubsub_api.proto` is an unmodified copy from
https://github.com/forcedotcom/pub-sub-api (CC0-1.0).

Surprises:

- The docs allow the `tenantid` header to be either the bare org ID or
  `core/{subdomain}/{org ID}`. With our JWT access token the bare org ID fails
  with `UNAUTHENTICATED` and a message that the `tenantid` value is invalid. The
  full form works. A wrong org ID in the full form is still rejected; the
  subdomain part does not appear to be checked.
- The server does not signal that a subscription is ready. With `LATEST` and no
  traffic, no response headers arrived within 30 seconds; they came together
  with the first event. An event published right after subscribing with `LATEST`
  could be missed. The spike uses `EARLIEST` and filters by a unique message. The
  bridge should resume from a stored replay ID.
- Replay IDs are opaque bytes, not numbers. Store them as they are.
- `avro-js` 1.12.2 requires `underscore` without declaring it and fails on a clean
  install. The spike pins 1.12.1, which declares it.

## GraphQL API

Script: `spikes/graphql.mjs`

Result: passed. The script creates one synthetic Opportunity with one Quote,
reads both in a single request (231 ms in one run), and deletes them.

Endpoint: `POST /services/data/v68.0/graphql` on the My Domain host, with the
same access token as the REST API. `Opportunity`, `Quote`, and `QuoteLineItem`
are all available.

Setup: Quotes were turned off in the new org, and the `Quote` object did not
exist until they were enabled. `Quote.settings-meta.xml` in `force-app` turns
them on; deploy it with `sf project deploy start --source-dir force-app`.

Surprises:

- Child relationships can only be queried one level deep. `Opportunity` to
  `Quotes` works and `Quote` to `QuoteLineItems` works, but all three levels in
  one nested query fail. The console needs a separate `Quote` selection for the
  line items.
- Failed queries return HTTP 200 with an `errors` array. Clients must check that
  array, not only the status code.
- `Quote.Discount` and `Quote.GrandTotal` are read-only.
  `QuoteLineItem.Discount` and `QuoteLineItem.UnitPrice` are writable, so an
  approved discount has to be written to the line items.

## Org limits

Maximums from `sf org list limits`:

| Limit                          | Maximum |
| ------------------------------ | ------- |
| DailyApiRequests               | 15,000  |
| DailyDeliveredPlatformEvents   | 10,000  |
| HourlyPublishedPlatformEvents  | 50,000  |
| DataStorageMB                  | 5       |

The list has no entry for Agent API calls. The limit that matters is documented
separately: Developer Edition with Agentforce allows 150 LLM generation requests
per hour, and Salesforce may disable functionality in an org that exceeds its
limits.
Source: https://help.salesforce.com/s/articleView?id=xcloud.overview_developer_edition_agentforce_datacloud.htm

Effect on the evaluation, as an estimate rather than a measurement: 20 scenarios,
3 repeats, and 2 arms are 120 conversations. At an assumed 5 turns each, that is
600 agent turns. Even at one generation per turn, this takes about 4 hours at a
steady 150 per hour. A turn that also routes between subagents or calls actions
may use more than one. The harness therefore needs throttling and resumable runs.
How many generations one turn uses is still open; measure it once the real agent
exists.

Data storage is the second constraint. The org still reports 5 of 5 MB free, but
Salesforce estimates about 2 KB for most records, so 5 MB holds roughly 2,500.
If each of the 120 conversations writes 5 to 10 records (an assumption), one
evaluation run adds 600 to 1,200 records on top of the seed data. The harness
must delete the records of a run once they are graded, and the seed data has to
stay small.
Source: https://help.salesforce.com/s/articleView?id=000383664&language=en_US&type=1

## Agent turns and generations

Measured on 2026-12-30 with `sf agent preview` traces of `Deal_Desk_Agent`, one
session with four turns:

| Turn                                 | Model steps | Response checks | Total |
| ------------------------------------ | ----------- | --------------- | ----- |
| Three turns with one action each     | 2           | 2               | 4     |
| One turn that also changed subagent  | 3           | 2               | 5     |

`Deal_Desk_Baseline`, measured on the same day with two turns, used 3 generations for an answer
without a model-chosen action and 4 for a turn that recorded terms and requested an approval.

The traces show a groundedness check and an instruction adherence check for
every reply. Whether they count toward the hourly limit is not documented, so
they are assumed to. The bridge reserves 5 generations per message and at most
120 per hour, which allows 24 messages per hour.

Surprises:

- Agent variables are internal by default, and starting a session that sets one
  fails with `InternalVariableMutationAttemptException`. `visibility: "External"`
  opens a variable to the Agent API. Without `mutable`, the agent cannot change it.
- A newly activated version is not used at once. A session started seconds after
  the activation still ran the previous version.
- From API version 67.0, Apex runs queries and DML in user mode by default.
- In the traces, the account and quote ids do not appear in the text sent to the
  model. They are added when the action runs.
