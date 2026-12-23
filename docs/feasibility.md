# Feasibility notes

Findings from the Phase 0 checks against a Developer Edition org with
Agentforce. API version 68.0, Salesforce CLI 2.162.7, Node 24.16.0.

| Check                                   | Status |
| --------------------------------------- | ------ |
| Agent API: one session, one reply       | Passed |
| Pub/Sub API: receive one platform event | Passed |
| GraphQL: one Opportunity with Quotes    | TBD    |

## Org login

`sf org login web` failed once with `OAUTH_APPROVAL_ERROR_GENERIC`. The cause
was an expired browser session. Logging in again with the org's My Domain URL
fixed it:

```
sf org login web --instance-url https://<my-domain>.my.salesforce.com --set-default --alias deal-desk
```

## Agent API

Script: `node --env-file=.env spikes/agent-api.mjs`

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
  administrator; replace it with a dedicated low-privilege user before the
  bridge is built.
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

Script:

```
npm --prefix spikes ci
node --env-file=.env spikes/pubsub.mjs
```

Result: passed. The script subscribes to `Spike_Event__e` over gRPC, publishes one
event over REST, and decodes the Avro payload of that same event. It arrived
2,717 ms and 2,106 ms after the publish request was sent (two runs). Both times
include setting up the subscription, so they are not pure delivery latency.

Setup: `Spike_Event__e` is a high-volume platform event with one text field,
`Message__c`. `spikes/pubsub_api.proto` is an unmodified copy from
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

## Org limits

Maximums from `sf org list limits`:

| Limit                          | Maximum |
| ------------------------------ | ------- |
| DailyApiRequests               | 15,000  |
| DailyDeliveredPlatformEvents   | 10,000  |
| HourlyPublishedPlatformEvents  | 50,000  |
| DataStorageMB                  | 5       |

The list has no entry for Agent API calls. Whether the org allows enough of them
for the evaluation runs is still open.
