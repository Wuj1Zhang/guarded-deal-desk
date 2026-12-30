import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { AgentSession } from "../src/agentApi.ts";

const org = { myDomainUrl: "https://example.my.salesforce.com", token: "t" };
const deal = { accountId: "001A", quoteId: "0Q0A", runId: "run-1" };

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

test("binds the deal to the session when it starts", async () => {
  const fetch = respondWith(started());
  const session = await AgentSession.start(org, "0XxA", deal);

  assert.equal(session.greeting, "Hello");
  assert.deepEqual(bodyOf(fetch.mock.calls[0]).variables, [
    { name: "account_id", type: "Text", value: "001A" },
    { name: "quote_id", type: "Text", value: "0Q0A" },
    { name: "run_id", type: "Text", value: "run-1" },
  ]);
});

test("numbers messages and joins the parts of a reply", async () => {
  const fetch = respondWith(
    started(),
    Response.json({ messages: [{ message: "One" }, { message: "Two" }] }),
    Response.json({ messages: [{ message: "Three" }] }),
  );
  const session = await AgentSession.start(org, "0XxA", deal);

  assert.equal(await session.send("a"), "One\nTwo");
  assert.equal(await session.send("b"), "Three");
  const sent = fetch.mock.calls.slice(1).map((call) => bodyOf(call).message);
  assert.deepEqual(sent, [
    { sequenceId: 1, type: "Text", text: "a" },
    { sequenceId: 2, type: "Text", text: "b" },
  ]);
});

test("an error status or an empty reply is a failure", async () => {
  respondWith(
    started(),
    new Response("busy", { status: 503 }),
    Response.json({ messages: [] }),
  );
  const session = await AgentSession.start(org, "0XxA", deal);

  await assert.rejects(session.send("a"), /503.*busy/);
  await assert.rejects(session.send("a"), /no reply text/);
});
