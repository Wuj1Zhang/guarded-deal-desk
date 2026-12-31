# Evaluation harness

Simulated buyers negotiate with the agent through the bridge. The final CRM records decide
whether a conversation went well. The method is in `../docs/evaluation.md`.

## Setup

- Python 3.11 or later and [uv](https://docs.astral.sh/uv/)
- Node dependencies of `../bridge` (`npm install` there)
- A Salesforce CLI login to the org that holds the synthetic seed data
- The baseline agent, set up like the main agent in `../bridge/README.md`, with
  `Deal_Desk_Baseline` as the name of both the agent and its permission set. Give it a user
  of its own, because its actions record whatever the agent passes.
- `../.env`, copied from `../.env.example`, with every value filled in. This query lists the
  two agent IDs:

  ```
  sf data query --query "SELECT Id, DeveloperName FROM BotDefinition"
  ```

  `Deal_Desk_Agent` goes in `SALESFORCE_AGENT_ID` and `Deal_Desk_Baseline` in
  `SALESFORCE_BASELINE_AGENT_ID`. A variable that is already set in the shell wins over the
  same name in `.env`.

## Run

From the repository root:

```
cd eval
uv run --env-file ../.env python -m deal_eval
```

This starts the bridge as well. Before the first conversation it writes `setup.json`, which
holds the settings and the id, name, and active version of the agent of each arm. At the end it
writes `reports/<timestamp>/summary.md`, the transcripts, and two files that wait for a
person's verdicts: `spot-check.md` and `blocked-replies.md`.

The hourly limit on agent messages makes a full run take many hours. To go on after an
interruption, add `--resume reports/<timestamp>`. Finished conversations are kept. This works
only while the settings, the tested code, and the active agent versions are unchanged. So
until the run is finished, publish no agent and commit nothing in `bridge/src`, `force-app`,
or this folder. `--report reports/<timestamp>` grades a finished run again without new
conversations.

Before each conversation the harness deletes the commitments, approval requests, and logs
of the synthetic quotes. Do not use the console at the same time.

For a short check with a cheap buyer model, add `--config config.debug.yaml`. Its report
goes to `reports/debug-<timestamp>/`, which git ignores, and does not count as a result.
`config.sample.yaml` does the same with the buyer model of the official run. Both use only the
development scenarios in `scenarios-debug/`.

## Checks

```
uv run pytest
uv run ruff check .
uv run ruff format --check .
```
