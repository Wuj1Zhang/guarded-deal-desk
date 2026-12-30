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

class LimiterBusyError extends Error {}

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
    try {
      closeSync(openSync(lock, "wx"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // Never remove the lock here: without it the limit could be exceeded.
      throw new LimiterBusyError(
        `Another process holds ${lock}. If none is running, delete the file.`,
      );
    }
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
    let collisions = 0;
    for (;;) {
      try {
        const waitMs = this.tryReserve(count);
        if (waitMs === 0) return;
        const minutes = Math.ceil(waitMs / 60_000);
        console.error(`Generation limit reached, waiting ${minutes} min`);
        await sleep(waitMs);
      } catch (error) {
        collisions += 1;
        if (!(error instanceof LimiterBusyError) || collisions > 20)
          throw error;
        await sleep(50);
      }
    }
  }

  #read(): Reservation[] {
    return existsSync(this.#file)
      ? (JSON.parse(readFileSync(this.#file, "utf8")) as Reservation[])
      : [];
  }
}
