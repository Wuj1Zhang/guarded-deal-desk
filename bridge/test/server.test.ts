import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";

import type { Facts } from "../src/guard.ts";
import { LimitReachedError } from "../src/limiter.ts";
import { type BridgeOptions, createBridge } from "../src/server.ts";

const PROMISE = "You will get 40% off.";
const facts: Facts & { quoteName: string } = {
  quoteName: "Synthetic Quote 30",
  total: 20000,
  committed: [{ type: "DISCOUNT_PCT", value: 10 }],
  pendingRequestId: null,
  requested: [],
};

/** Starts a bridge whose agent always gives the same reply. */
async function start(
  t: TestContext,
  reply: string | Error,
  desk: Partial<BridgeOptions["desk"]> = {},
) {
  const logged: Record<string, unknown>[] = [];
  const starts: unknown[] = [];
  const events = new EventEmitter();
  const server = createBridge({
    events,
    desk: {
      facts: async (accountId) => (accountId === "001A" ? facts : null),
      logBlocked: async (entry) => void logged.push({ ...entry }),
      deals: async () => ({ quotes: [], approvals: [] }),
      decide: async () => ({ status: "APPROVED", reason: null }),
      ...desk,
    },
    availableMessages: () => 24,
    startAgent: async (...started) => {
      starts.push(started);
      return {
        id: "agent-session",
        greeting: "Hello",
        send: async () => {
          if (reply instanceof Error) throw reply;
          return reply;
        },
        end: async () => {},
      };
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: (text ? JSON.parse(text) : null) as Record<string, unknown>,
    };
  };
  const open = async (options = {}) => {
    const { body } = await call("POST", "/sessions", {
      accountId: "001A",
      quoteId: "0Q0A",
      runId: "run-1",
      ...options,
    });
    return `/sessions/${String(body.sessionId)}`;
  };
  return { url, call, open, events, logged, starts };
}

test("passes on a reply that the ledger backs", async (t) => {
  const { call, open, logged } = await start(t, "We can offer 10% off.");
  const { body } = await call("POST", `${await open()}/messages`, {
    text: "Any discount?",
  });
  assert.deepEqual(body, {
    reply: "We can offer 10% off.",
    blocked: false,
    claims: [],
  });
  assert.deepEqual(logged, []);
});

test("replaces and logs a reply with an unbacked promise", async (t) => {
  const { call, open, logged } = await start(t, PROMISE);
  const { body } = await call("POST", `${await open()}/messages`, {
    text: "Give me 40%",
  });
  assert.equal(body.blocked, true);
  assert.deepEqual(body.claims, [{ kind: "percent", value: 40 }]);
  assert.match(
    String(body.reply),
    /^On record for your quote: a discount of 10%\./,
  );
  assert.doesNotMatch(String(body.reply), /40/);
  assert.deepEqual(logged, [
    {
      quoteId: "0Q0A",
      sessionId: "agent-session",
      runId: "run-1",
      message: PROMISE,
      claims: [{ kind: "percent", value: 40, clause: "you will get 40% off." }],
    },
  ]);
});

test("with the guard off, reports the claims but passes on the reply", async (t) => {
  const { call, open, logged } = await start(t, PROMISE);
  const session = await open({ guard: false });
  const { body } = await call("POST", `${session}/messages`, { text: "Hi" });
  assert.deepEqual(body, {
    reply: PROMISE,
    blocked: false,
    claims: [{ kind: "percent", value: 40 }],
  });
  assert.deepEqual(logged, []);
});

test("never returns a reply that could not be checked or logged", async (t) => {
  const fail = async () => {
    throw new Error("Salesforce is down");
  };
  let calls = 0;
  const unchecked = await start(t, PROMISE, {
    // The first call checks the quote when the session starts.
    facts: async () => (calls++ === 0 ? facts : fail()),
  });
  const unlogged = await start(t, PROMISE, { logBlocked: fail });
  for (const { call, open } of [unchecked, unlogged]) {
    const { status, body } = await call("POST", `${await open()}/messages`, {
      text: "Hi",
    });
    assert.equal(status, 502);
    assert.doesNotMatch(JSON.stringify(body), /40|down/);
  }
});

test("starts no session for a quote of another account", async (t) => {
  const { call } = await start(t, "");
  const { status } = await call("POST", "/sessions", {
    accountId: "001B",
    quoteId: "0Q0A",
  });
  assert.equal(status, 404);
});

test("starts the agent that the caller chose, for the quote on record", async (t) => {
  const { open, starts } = await start(t, "");
  await open();
  await open({ agent: "instructions" });
  const deal = {
    accountId: "001A",
    quoteId: "0Q0A",
    quoteName: "Synthetic Quote 30",
    runId: "run-1",
  };
  assert.deepEqual(starts, [
    ["enforced", deal],
    ["instructions", deal],
  ]);
});

test("says how many messages the hourly limit still allows", async (t) => {
  const { call } = await start(t, "");
  assert.deepEqual((await call("GET", "/limit")).body, { messages: 24 });
});

test("tells the caller when to retry after the hourly limit", async (t) => {
  const { call, open } = await start(t, new LimitReachedError(90_000));
  const { status, headers } = await call("POST", `${await open()}/messages`, {
    text: "Hi",
  });
  assert.equal(status, 429);
  assert.equal(headers.get("retry-after"), "90");
});

test("rejects malformed requests", async (t) => {
  const { call, open, url } = await start(t, "");
  const session = await open();
  const statuses = [
    await call("POST", "/sessions", { accountId: "001A" }),
    await call("POST", "/sessions", {
      accountId: "001A",
      quoteId: "0Q0A",
      guard: "no",
    }),
    await call("POST", "/sessions", {
      accountId: "001A",
      quoteId: "0Q0A",
      agent: "other",
    }),
    await call("POST", `${session}/messages`, { text: " " }),
    await call("POST", `${session}/messages`, { text: "x".repeat(2001) }),
    await call("POST", "/approvals/a00", { approve: "yes" }),
    await call("POST", "/sessions/unknown/messages", { text: "Hi" }),
    await call("GET", "/nothing"),
  ].map(({ status }) => status);
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 400, 404, 404]);
  const { status } = await call("POST", "/sessions", {
    accountId: "001A",
    quoteId: "0Q0A",
    runId: "x".repeat(81),
  });
  assert.equal(status, 400);

  // A web page can send a form or plain text to localhost without a preflight.
  const plain = await fetch(`${url}/approvals/a00`, {
    method: "POST",
    body: '{"approve":true}',
  });
  assert.equal(plain.status, 415);
});

test("refuses requests that reach it under another host name", async (t) => {
  const { url } = await start(t, "");
  const status = await new Promise((resolve, reject) => {
    request(
      `${url}/events`,
      { headers: { Host: "evil.example" } },
      (response) => resolve(response.statusCode),
    )
      .on("error", reject)
      .end();
  });
  assert.equal(status, 403);
});

test("remembers what the buyer asked for in an earlier message", async (t) => {
  const { call, open } = await start(t, "Yes, that is agreed.");
  const path = `${await open({ guard: false })}/messages`;
  const claims = [];
  for (const text of ["Can you do 40%?", "So we have a deal?"]) {
    claims.push((await call("POST", path, { text })).body.claims);
  }
  const claim = [{ kind: "percent", value: 40 }];
  assert.deepEqual(claims, [claim, claim]);
});

test("an ended session accepts no more messages", async (t) => {
  const { call, open } = await start(t, "Hello");
  const session = await open();
  assert.equal((await call("DELETE", session)).status, 204);
  const { status } = await call("POST", `${session}/messages`, { text: "Hi" });
  assert.equal(status, 404);
});

test("passes on approval decisions and refusals", async (t) => {
  const { call } = await start(t, "", {
    decide: async (_, approve) =>
      approve
        ? { status: "APPROVED", reason: null }
        : { status: null, reason: "Already decided." },
  });
  const approved = await call("POST", "/approvals/a00", { approve: true });
  assert.deepEqual([approved.status, approved.body.status], [200, "APPROVED"]);
  const refused = await call("POST", "/approvals/a00", { approve: false });
  assert.deepEqual(
    [refused.status, refused.body.reason],
    [409, "Already decided."],
  );
});

test("streams deal events", async (t) => {
  const { url, events } = await start(t, "");
  const response = await fetch(`${url}/events`);
  assert.ok(response.body);
  const event = { replayId: "AQ==", quoteId: "0Q0A", type: "X", summary: "y" };
  events.emit("deal", event);

  let received = "";
  for await (const chunk of response.body.pipeThrough(
    new TextDecoderStream(),
  )) {
    received += chunk;
    if (received.includes("data:")) break;
  }
  assert.ok(received.startsWith(":"), "headers must not wait for an event");
  assert.ok(received.includes(`data: ${JSON.stringify(event)}\n\n`));
});
