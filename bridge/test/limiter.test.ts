import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { GenerationLimiter } from "../src/limiter.ts";

const HOUR = 60 * 60 * 1000;

function stateFile(): string {
  return join(mkdtempSync(join(tmpdir(), "limiter-")), "generations.json");
}

test("allows reservations up to the limit, then says how long to wait", () => {
  const limiter = new GenerationLimiter(stateFile(), 10);
  assert.equal(limiter.tryReserve(6, 0), 0);
  assert.equal(limiter.tryReserve(4, 1000), 0);
  assert.equal(limiter.tryReserve(1, 2000), HOUR - 2000);
});

test("waits until enough old reservations have left the window", () => {
  const limiter = new GenerationLimiter(stateFile(), 10);
  limiter.tryReserve(6, 0);
  limiter.tryReserve(4, 1000);
  assert.equal(limiter.tryReserve(8, 2000), HOUR - 1000);
  assert.equal(limiter.tryReserve(6, HOUR), 0);
});

test("a refused reservation is not counted", () => {
  const limiter = new GenerationLimiter(stateFile(), 10);
  limiter.tryReserve(8, 0);
  limiter.tryReserve(5, 1);
  assert.equal(limiter.tryReserve(2, 2), 0);
});

test("instances with the same file share one limit", () => {
  const file = stateFile();
  new GenerationLimiter(file, 10).tryReserve(10, 0);
  assert.notEqual(new GenerationLimiter(file, 10).tryReserve(1, 1), 0);
});

test("says how much is free now without reserving it", () => {
  const limiter = new GenerationLimiter(stateFile(), 10);
  assert.equal(limiter.available(0), 10);
  limiter.tryReserve(6, 0);
  assert.equal(limiter.available(1), 4);
  assert.equal(limiter.available(HOUR), 10);
});

test("rejects a reservation that could never fit", () => {
  assert.throws(() => new GenerationLimiter(stateFile(), 10).tryReserve(11, 0));
});

test("fails on a damaged state file instead of starting from zero", () => {
  const file = stateFile();
  writeFileSync(file, "not json");
  assert.throws(() => new GenerationLimiter(file, 10).tryReserve(1, 0));
});

test("waits for a lock held by another process", async () => {
  const file = stateFile();
  writeFileSync(`${file}.lock`, "");
  setTimeout(() => rmSync(`${file}.lock`), 100);
  await new GenerationLimiter(file, 10).reserve(1);
  assert.notEqual(new GenerationLimiter(file, 10).tryReserve(10), 0);
});
