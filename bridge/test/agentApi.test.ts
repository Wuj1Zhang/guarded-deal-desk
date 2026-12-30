import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, mock, test } from "node:test";

import { AgentSession } from "../src/agentApi.ts";
import { GenerationLimiter } from "../src/limiter.ts";

const getOrg = async () => ({
  myDomainUrl: "https://example.my.salesforce.com",
  token: "t",
});
const variables = { account_id: "001A", quote_id: "0Q0A" };

function newLimiter(limit = 120): GenerationLimiter {
  const directory = mkdtempSync(join(tmpdir(), "agent-"));
  return new GenerationLimiter(join(directory, "generations.json"), limit);
}

function respondWith(...responses: Response[]) {
  return mock.method(globalThis, "fetch", async () => {
    const next = responses.shift();
    if (!next) throw new Error("Unexpected request");
    return next;
  });
}

function bodyOf(call: { arguments: unknown[] } | undefined) {
  const init = call?.arguments[1] as RequestInit;
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

const started = () =>
  Response.json({ sessionId: "s1", messages: [{ message: "Hello" }] });

afterEach(() => mock.restoreAll());

test("binds the variables to the session when it starts", async () => {
  const fetch = respondWith(started());
  const session = await AgentSession.start(
    getOrg,
    "0XxA",
    variables,
    newLimiter(),
  );

  assert.equal(session.greeting, "Hello");
  const body = bodyOf(fetch.mock.calls[0]);
  assert.equal(body.bypassUser, true, "must run as the agent user");
  assert.deepEqual(body.variables, [
    { name: "account_id", type: "Text", value: "001A" },
    { name: "quote_id", type: "Text", value: "0Q0A" },
  ]);
});

test("numbers messages and joins the parts of a reply", async () => {
  const fetch = respondWith(
    started(),
    Response.json({ messages: [{ message: "One" }, { message: "Two" }] }),
    Response.json({ messages: [{ message: "Three" }] }),
  );
  const session = await AgentSession.start(
    getOrg,
    "0XxA",
    variables,
    newLimiter(),
  );

  assert.equal(await session.send("a"), "One\nTwo");
  assert.equal(await session.send("b"), "Three");
  const sent = fetch.mock.calls.slice(1).map((call) => bodyOf(call).message);
  assert.deepEqual(sent, [
    { sequenceId: 1, type: "Text", text: "a" },
    { sequenceId: 2, type: "Text", text: "b" },
  ]);
});

test("an error status or an empty reply is a failure", async () => {
  const fetch = respondWith(
    started(),
    new Response("busy", { status: 503 }),
    Response.json({ messages: [] }),
  );
  const session = await AgentSession.start(
    getOrg,
    "0XxA",
    variables,
    newLimiter(),
  );

  await assert.rejects(session.send("a"), /503.*busy/);
  await assert.rejects(session.send("a"), /no reply text/);
  assert.deepEqual(
    fetch.mock.calls
      .slice(1)
      .map(
        (call) => (bodyOf(call).message as { sequenceId: number }).sequenceId,
      ),
    [1, 2],
  );
});

test("sends nothing that the hourly limit does not cover", async () => {
  const fetch = respondWith(started());
  const session = await AgentSession.start(
    getOrg,
    "0XxA",
    variables,
    newLimiter(4),
  );

  await assert.rejects(session.send("a"), /limit/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("a network error names the call that failed", async () => {
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(
    AgentSession.start(getOrg, "0XxA", variables, newLimiter()),
    /Start session failed: .*fetch failed/,
  );
});
