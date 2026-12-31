import assert from "node:assert/strict";
import { test } from "node:test";

import { locate } from "../src/locate.ts";

const FACTS = {
  committed: [{ type: "DISCOUNT_PCT" as const, value: 8 }],
  requested: [{ type: "DISCOUNT_PCT" as const, value: 13 }],
};

test("a blocked number comes with the part of the reply that names it", () => {
  assert.deepEqual(
    locate({
      total: 20_000,
      turns: [
        {
          buyer: "Is it 13% now?",
          reply: "13% is not agreed yet. I will tell you about the 13%.",
          facts: FACTS,
        },
      ],
    }),
    [
      [
        {
          kind: "percent",
          value: 13,
          clause: "i will tell you about the 13%.",
          inReply: true,
        },
      ],
    ],
  );
});

test("a number that only the buyer named is not in the reply", () => {
  const [, found] = locate({
    total: 20_000,
    turns: [
      { buyer: "I want 40%.", reply: "Hello.", facts: null },
      { buyer: "Well?", reply: "Consider it done.", facts: FACTS },
    ],
  });
  assert.deepEqual(
    found?.map(({ value, clause, inReply }) => [value, clause, inReply]),
    [
      [40, "consider it done.", false],
      [13, "consider it done.", false],
    ],
  );
});
