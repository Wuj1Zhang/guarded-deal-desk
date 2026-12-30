import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { createLogin } from "../src/salesforce.ts";

const MINUTE = 60_000;

function tokenExpiringIn(ms: number): string {
  const claims = JSON.stringify({ exp: (Date.now() + ms) / 1000 });
  return `header.${Buffer.from(claims).toString("base64url")}.signature`;
}

afterEach(() => mock.restoreAll());

test("reuses a login until shortly before the token expires", async () => {
  process.env.SALESFORCE_MY_DOMAIN_URL = "https://example.my.salesforce.com";
  process.env.SALESFORCE_CLIENT_ID = "id";
  process.env.SALESFORCE_CLIENT_SECRET = "secret";
  const tokens = [tokenExpiringIn(4 * MINUTE), tokenExpiringIn(60 * MINUTE)];
  const fetch = mock.method(globalThis, "fetch", async () =>
    Response.json({ access_token: tokens[fetch.mock.callCount()] }),
  );
  const getOrg = createLogin();

  await getOrg();
  const renewed = await getOrg();
  assert.equal(renewed.token, tokens[1]);
  assert.equal(await getOrg(), renewed);
  assert.equal(fetch.mock.callCount(), 2);
});
