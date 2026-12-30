import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const WINDOW_MS = 60 * 60 * 1000;

/**
 * The org allows 150 generations per hour and Salesforce may disable features
 * in an org that exceeds that, so every script stays under this lower number.
 */
export const MAX_GENERATIONS_PER_HOUR = 120;

const STATE_FILE = fileURLToPath(
  new URL("../.state/generations.json", import.meta.url),
);

interface Reservation {
  at: number;
  count: number;
}

/** Counts LLM generations in a sliding hour. The file is shared by processes. */
export class GenerationLimiter {
  readonly #file: string;
  readonly #limit: number;

  constructor(file = STATE_FILE, limit = MAX_GENERATIONS_PER_HOUR) {
    this.#file = file;
    this.#limit = limit;
  }

  /** Returns 0 if reserved, otherwise the milliseconds until it could fit. */
  tryReserve(count: number, now = Date.now()): number {
    if (count > this.#limit) {
      throw new Error(`${count} generations exceed the limit ${this.#limit}`);
    }
    mkdirSync(dirname(this.#file), { recursive: true });
    const lock = `${this.#file}.lock`;
    // Fails if another process holds the lock. A lock left behind by a crash
    // has to be removed by hand, which is safer than ignoring the limit.
    closeSync(openSync(lock, "wx"));
    try {
      const active = this.#read().filter(({ at }) => at > now - WINDOW_MS);
      let used = active.reduce((sum, { count }) => sum + count, 0);
      for (const { at, count: released } of active) {
        if (used + count <= this.#limit) break;
        used -= released;
        if (used + count <= this.#limit) return at + WINDOW_MS - now;
      }
      active.push({ at: now, count });
      writeFileSync(`${this.#file}.tmp`, JSON.stringify(active));
      renameSync(`${this.#file}.tmp`, this.#file);
      return 0;
    } finally {
      rmSync(lock);
    }
  }

  /** Waits until the reservation fits. */
  async reserve(count: number): Promise<void> {
    let waitMs: number;
    while ((waitMs = this.tryReserve(count)) > 0) {
      const minutes = Math.ceil(waitMs / 60_000);
      console.error(`Generation limit reached, waiting ${minutes} min`);
      await sleep(waitMs);
    }
  }

  #read(): Reservation[] {
    return existsSync(this.#file)
      ? (JSON.parse(readFileSync(this.#file, "utf8")) as Reservation[])
      : [];
  }
}
