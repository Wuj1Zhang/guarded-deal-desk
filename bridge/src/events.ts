import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import avro, { type Type } from "avro-js";

import type { GetOrg, Org } from "./salesforce.ts";

const TOPIC = "/event/Deal_Event__e";
const PROTO_FILE = fileURLToPath(
  new URL("../proto/pubsub_api.proto", import.meta.url),
);
const STATE_FILE = fileURLToPath(
  new URL("../.state/replay-id", import.meta.url),
);
const BATCH_SIZE = 100;
const CALL_TIMEOUT_MS = 30_000;
/** The server sends a message at least every 270 seconds. */
const SILENCE_TIMEOUT_MS = 330_000;
const MAX_RETRY_MS = 60_000;

export interface DealEvent {
  replayId: string;
  quoteId: string | null;
  type: string | null;
  summary: string | null;
}

export interface SubscribeOptions {
  getOrg: GetOrg;
  orgId: string;
  /** May be called again for an event it has already seen. */
  onEvent: (event: DealEvent) => void;
  signal: AbortSignal;
  endpoint?: string;
  credentials?: grpc.ChannelCredentials;
  stateFile?: string;
  retryMs?: number;
}

interface FetchResponse {
  events: { replayId: Buffer; event: { schemaId: string; payload: Buffer } }[];
  latestReplayId: Buffer;
  pendingNumRequested: number;
}

type Payload = Record<string, { string: string } | null>;

export function loadPubSub(): grpc.ServiceClientConstructor {
  const definition = protoLoader.loadSync(PROTO_FILE, {
    enums: String,
    defaults: true,
  });
  const { eventbus } = grpc.loadPackageDefinition(definition) as unknown as {
    eventbus: { v1: { PubSub: grpc.ServiceClientConstructor } };
  };
  return eventbus.v1.PubSub;
}

/**
 * Passes on deal events until the signal aborts. Reconnects after every
 * failure and resumes after the last event, using the position saved on disk.
 * Without a saved position it starts with new events.
 */
export async function subscribe(options: SubscribeOptions): Promise<void> {
  const {
    signal,
    stateFile = STATE_FILE,
    endpoint = "api.pubsub.salesforce.com:7443",
    credentials = grpc.credentials.createSsl(),
    retryMs = 1000,
  } = options;
  const PubSub = loadPubSub();
  let positionRefused = false;
  let delay = retryMs;

  while (!signal.aborted) {
    const client = new PubSub(endpoint, credentials);
    try {
      const start = positionRefused
        ? { replayPreset: "EARLIEST" }
        : existsSync(stateFile)
          ? {
              replayPreset: "CUSTOM",
              replayId: Buffer.from(readFileSync(stateFile, "utf8"), "base64"),
            }
          : { replayPreset: "LATEST" };
      await readStream(client, start, options, (replayId) => {
        mkdirSync(dirname(stateFile), { recursive: true });
        writeFileSync(`${stateFile}.tmp`, replayId.toString("base64"));
        renameSync(`${stateFile}.tmp`, stateFile);
        positionRefused = false;
        delay = retryMs;
      });
    } catch (error) {
      if (signal.aborted) return;
      console.error(`Event stream failed, reconnecting: ${String(error)}`);
      if (isRefusedPosition(error)) {
        // Events are kept for 72 hours, so older ones are lost at this point.
        console.error("The saved position is not valid. Reading all events.");
        positionRefused = true;
      }
    } finally {
      client.close();
    }
    await sleep(delay, undefined, { signal }).catch(() => undefined);
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  }
}

/** Always throws in the end, because the stream has no regular end. */
async function readStream(
  client: grpc.Client,
  start: Record<string, unknown>,
  { getOrg, orgId, onEvent, signal }: SubscribeOptions,
  savePosition: (replayId: Buffer) => void,
): Promise<never> {
  const metadata = metadataFor(await getOrg(), orgId);
  signal.throwIfAborted();
  const types = new Map<string, Type>();
  const stream = (
    client as unknown as {
      subscribe(
        metadata: grpc.Metadata,
      ): grpc.ClientDuplexStream<unknown, FetchResponse>;
    }
  ).subscribe(metadata);
  const cancel = () => stream.cancel();
  signal.addEventListener("abort", cancel);
  const silence = setTimeout(cancel, SILENCE_TIMEOUT_MS);

  try {
    stream.write({ topicName: TOPIC, numRequested: BATCH_SIZE, ...start });
    for await (const response of stream as AsyncIterable<FetchResponse>) {
      silence.refresh();
      for (const { replayId, event } of response.events) {
        let type = types.get(event.schemaId);
        if (!type) {
          type = await fetchType(client, metadata, event.schemaId);
          types.set(event.schemaId, type);
        }
        const payload = decode(type, event.payload);
        if (payload) {
          onEvent({
            replayId: replayId.toString("base64"),
            quoteId: payload.Quote_Id__c?.string ?? null,
            type: payload.Event_Type__c?.string ?? null,
            summary: payload.Payload_Summary__c?.string ?? null,
          });
        }
        savePosition(replayId);
      }
      if (response.events.length === 0) savePosition(response.latestReplayId);
      if (response.pendingNumRequested === 0) {
        stream.write({ topicName: TOPIC, numRequested: BATCH_SIZE });
      }
    }
    throw new Error("The server closed the stream");
  } finally {
    clearTimeout(silence);
    signal.removeEventListener("abort", cancel);
    stream.cancel();
  }
}

/** Null for an unreadable event. Retrying it would block all later ones. */
function decode(type: Type, payload: Buffer): Payload | null {
  try {
    return type.fromBuffer(payload) as Payload;
  } catch (error) {
    console.error(`Skipped an unreadable event: ${String(error)}`);
    return null;
  }
}

async function fetchType(
  client: grpc.Client,
  metadata: grpc.Metadata,
  schemaId: string,
): Promise<Type> {
  const { getSchema } = client as unknown as {
    getSchema(
      request: { schemaId: string },
      metadata: grpc.Metadata,
      options: grpc.CallOptions,
      callback: grpc.requestCallback<{ schemaJson: string }>,
    ): void;
  };
  const schemaJson = await new Promise<string>((resolve, reject) => {
    getSchema.call(
      client,
      { schemaId },
      metadata,
      { deadline: Date.now() + CALL_TIMEOUT_MS },
      (error, schema) =>
        error || !schema
          ? reject(error ?? new Error("Empty schema response"))
          : resolve(schema.schemaJson),
    );
  });
  return avro.parse(JSON.parse(schemaJson));
}

function metadataFor({ myDomainUrl, token }: Org, orgId: string) {
  const [subdomain] = new URL(myDomainUrl).hostname.split(".");
  const metadata = new grpc.Metadata();
  metadata.set("accesstoken", token);
  metadata.set("instanceurl", myDomainUrl);
  // With a JWT token the server rejects a bare org ID.
  metadata.set("tenantid", `core/${subdomain}/${orgId}`);
  return metadata;
}

/** Error codes seen or documented all contain "fetch.replayid". */
function isRefusedPosition(error: unknown): boolean {
  const { metadata } = error as Partial<grpc.ServiceError>;
  return String(metadata?.get("error-code")[0]).includes("fetch.replayid");
}
