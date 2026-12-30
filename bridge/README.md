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
sf agent activate --api-name Deal_Desk_Agent
sf data query --query "SELECT Id FROM BotDefinition WHERE DeveloperName = 'Deal_Desk_Agent'"
```

Put the id in `.env` as `SALESFORCE_AGENT_ID`. A new version can take a moment to
become active.

## Check against the org

Uses about 20 LLM generations. `AgentSession` keeps all
scripts under one limit of 120 per hour, counted in `.state/generations.json`. The
count is wrong if that file is deleted or the clock is moved forward.

```
node --env-file=../.env scripts/checkAgent.ts
sf apex run --file ../data/reset-deals.apex
```
