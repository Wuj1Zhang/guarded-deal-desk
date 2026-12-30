import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";

import grpc from "@grpc/grpc-js";
import avro from "avro-js";

import { type DealEvent, loadPubSub, subscribe } from "../src/events.ts";

const schema = {
  type: "record",
  name: "Deal_Event__e",
  fields: ["Quote_Id__c", "Event_Type__c", "Payload_Summary__c"].map(
    (name) => ({ name, type: ["null", "string"] }),
  ),
};
const eventType = avro.parse(schema);

type Stream = grpc.ServerDuplexStream<Record<string, unknown>, unknown>;

/** Runs a subscriber against a local server until the test ends. */
async function run(
  t: TestContext,
  savedReplayId: string | null,
  streams: ((stream: Stream) => void)[],
) {
  const requests: { preset: unknown; replayId: string; token: unknown }[] = [];
  const server = new grpc.Server();
  server.addService(loadPubSub().service, {
    getTopic: (_: unknown, reply: grpc.sendUnaryData<unknown>) =>
      reply(null, { schemaId: "s" }),
    getSchema: (_: unknown, reply: grpc.sendUnaryData<unknown>) =>
      reply(null, { schemaJson: JSON.stringify(schema) }),
    subscribe: (stream: Stream) => {
      const handle = streams.shift();
      stream.once("data", (request: Record<string, unknown>) => {
        requests.push({
          preset: request.replayPreset,
          replayId: String(request.replayId),
          token: stream.metadata.get("accesstoken")[0],
        });
        handle?.(stream);
      });
    },
  });
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync(
      "127.0.0.1:0",
      grpc.ServerCredentials.createInsecure(),
      (error, bound) => (error ? reject(error) : resolve(bound)),
    ),
  );

  const stateFile = join(mkdtempSync(join(tmpdir(), "events-")), "replay");
  if (savedReplayId) {
    writeFileSync(stateFile, Buffer.from(savedReplayId).toString("base64"));
  }
  const received: DealEvent[] = [];
  const stop = new AbortController();
  let logins = 0;
  const done = subscribe({
    endpoint: `127.0.0.1:${port}`,
    credentials: grpc.credentials.createInsecure(),
    getOrg: async () => ({
      myDomainUrl: "https://example.my.salesforce.com",
      token: `token-${++logins}`,
    }),
    orgId: "00D",
    stateFile,
    retryMs: 5,
    onEvent: (event) => received.push(event),
    signal: stop.signal,
  });
  t.after(async () => {
    stop.abort();
    await done;
    server.forceShutdown();
  });
  const saved = () =>
    Buffer.from(readFileSync(stateFile, "utf8"), "base64").toString();
  return { requests, received, saved };
}

function send(stream: Stream, ...replayIds: string[]) {
  stream.write({
    pendingNumRequested: 1,
    latestReplayId: Buffer.from("tip"),
    events: replayIds.map((replayId) => ({
      replayId: Buffer.from(replayId),
      event: {
        schemaId: "s",
        payload: eventType.toBuffer({
          Quote_Id__c: { string: "0Q0A" },
          Event_Type__c: { string: "APPROVAL_DECIDED" },
          Payload_Summary__c: null,
        }),
      },
    })),
  });
}

async function until(condition: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, "timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("resumes after the last event when the stream breaks", async (t) => {
  const { requests, received, saved } = await run(t, null, [
    (stream) => {
      send(stream, "r1", "r2");
      stream.end();
    },
    (stream) =>
      void stream.emit("error", {
        code: grpc.status.UNAVAILABLE,
        details: "broken",
      }),
    (stream) => send(stream, "r3"),
  ]);
  await until(() => received.length === 3);

  assert.deepEqual(received[0], {
    replayId: Buffer.from("r1").toString("base64"),
    quoteId: "0Q0A",
    type: "APPROVAL_DECIDED",
    summary: null,
  });
  assert.deepEqual(requests, [
    { preset: "LATEST", replayId: "", token: "token-1" },
    { preset: "CUSTOM", replayId: "r2", token: "token-2" },
    { preset: "CUSTOM", replayId: "r2", token: "token-3" },
  ]);
  assert.equal(saved(), "r3");
});

test("keeps the position of a quiet stream up to date", async (t) => {
  const { saved } = await run(t, "old", [(stream) => send(stream)]);
  await until(() => saved() === "tip");
});

test("reads all retained events if the saved position is refused", async (t) => {
  const { requests, received } = await run(t, "expired", [
    (stream) => {
      const metadata = new grpc.Metadata();
      metadata.set(
        "error-code",
        "sfdc.platform.eventbus.grpc.subscription.fetch.replayid.validation.failed",
      );
      stream.emit("error", {
        code: grpc.status.INVALID_ARGUMENT,
        details: "bad replay ID",
        metadata,
      });
    },
    (stream) => send(stream, "r1"),
  ]);
  await until(() => received.length === 1);
  assert.deepEqual(
    requests.map(({ preset }) => preset),
    ["CUSTOM", "EARLIEST"],
  );
});

test("skips an event it cannot read", async (t) => {
  const { received, saved } = await run(t, null, [
    (stream) => {
      stream.write({
        pendingNumRequested: 1,
        events: [
          {
            replayId: Buffer.from("bad"),
            event: { schemaId: "s", payload: Buffer.from([9]) },
          },
        ],
      });
      send(stream, "r1");
    },
  ]);
  await until(() => received.length === 1);
  assert.equal(saved(), "r1");
});
