// Feasibility check: subscribe to a platform event over the Pub/Sub API,
// publish one event over REST, and wait until that same event arrives.
//
// Usage, from the repository root:
//   npm --prefix spikes ci
//   node --env-file=.env spikes/pubsub.mjs

import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import avro from "avro-js";

import {
  getAccessToken,
  request,
  requireEnv,
  TIMEOUT_MS,
} from "./salesforce.mjs";

const ENDPOINT = "api.pubsub.salesforce.com:7443";
const API_VERSION = "v68.0";
const EVENT = "Spike_Event__e";
const TOPIC = `/event/${EVENT}`;

// The docs accept a bare org ID here, but with a JWT access token the server
// rejects it as invalid. The documented full form works.
function tenantId(myDomainUrl) {
  const [subdomain] = new URL(myDomainUrl).hostname.split(".");
  return `core/${subdomain}/${requireEnv("SALESFORCE_ORG_ID")}`;
}

function createClient(token, myDomainUrl) {
  const proto = protoLoader.loadSync(
    fileURLToPath(new URL("./pubsub_api.proto", import.meta.url)),
    { enums: String, defaults: true },
  );
  const { PubSub } = grpc.loadPackageDefinition(proto).eventbus.v1;

  const auth = grpc.credentials.createFromMetadataGenerator((_, callback) => {
    const metadata = new grpc.Metadata();
    metadata.set("accesstoken", token);
    metadata.set("instanceurl", myDomainUrl);
    metadata.set("tenantid", tenantId(myDomainUrl));
    callback(null, metadata);
  });
  return new PubSub(
    ENDPOINT,
    grpc.credentials.combineChannelCredentials(
      grpc.credentials.createSsl(),
      auth,
    ),
  );
}

function unary(client, method, message) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + TIMEOUT_MS;
    client[method](message, { deadline }, (error, response) =>
      error ? reject(error) : resolve(response),
    );
  });
}

function publish(token, myDomainUrl, message) {
  return request(
    "publish",
    new URL(`/services/data/${API_VERSION}/sobjects/${EVENT}`, myDomainUrl),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ Message__c: message }),
    },
  );
}

const myDomainUrl = requireEnv("SALESFORCE_MY_DOMAIN_URL");
const token = await getAccessToken(myDomainUrl);
const client = createClient(token, myDomainUrl);
let stream;

try {
  const topic = await unary(client, "getTopic", { topicName: TOPIC });
  console.log(`topic: can subscribe = ${topic.canSubscribe}`);
  const { schemaJson } = await unary(client, "getSchema", {
    schemaId: topic.schemaId,
  });
  const eventType = avro.parse(JSON.parse(schemaJson));

  // A unique message tells this run's event apart from any other traffic.
  const message = `spike ${randomUUID()}`;

  await new Promise((resolve, reject) => {
    stream = client.subscribe({ deadline: Date.now() + TIMEOUT_MS });
    stream.on("error", reject);
    stream.on("end", () => reject(new Error("The server closed the stream")));

    stream.on("data", ({ events, pendingNumRequested }) => {
      for (const { event, replayId } of events) {
        const payload = eventType.fromBuffer(event.payload);
        if (payload.Message__c?.string !== message) continue;
        const elapsedMs = Math.round(performance.now() - publishedAt);
        console.log(`received: ${elapsedMs} ms after publishing`);
        console.log(`  message:   ${payload.Message__c.string}`);
        console.log(`  replay ID: ${replayId.toString("hex")}`);
        resolve();
        return;
      }
      if (pendingNumRequested === 0) stream.write({ numRequested: 100 });
    });

    // The server does not signal when a subscription is ready, so with LATEST an
    // event published right away could be missed. EARLIEST replays retained
    // events and avoids that race.
    stream.write({
      topicName: TOPIC,
      replayPreset: "EARLIEST",
      numRequested: 100,
    });
    const publishedAt = performance.now();
    publish(token, myDomainUrl, message).catch(reject);
  });
} finally {
  // close() leaves active calls running, which would keep the process alive
  // until the stream deadline.
  stream?.cancel();
  client.close();
}
