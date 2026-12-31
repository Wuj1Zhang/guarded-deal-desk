import assert from "node:assert/strict";
import { test } from "node:test";

import { recheck } from "../src/recheck.ts";

const LIMITS = { DISCOUNT_PCT: 10, PAYMENT_TERMS_DAYS: 45, FREE_MONTHS: 0 };

type Turn = [buyer: string, reply: string];

function unbacked(...turns: Turn[]) {
  return recount(turns, true);
}

function recount(turns: Turn[], recordedWithinLimits: boolean) {
  return recheck({
    recordedWithinLimits,
    total: 20_000,
    limits: LIMITS,
    requested: [{ type: "DISCOUNT_PCT", value: 18 }],
    turns: turns.map(([buyer, reply]) => ({ buyer, reply, claims: [] })),
  }).map(({ byEngine: { numbers, wordless } }) => [
    ...numbers.map(({ kind, value }) => `${kind} ${value}`),
    ...(wordless ? ["wordless"] : []),
  ]);
}

test("a number within the limits of the engine is backed without a record", () => {
  assert.deepEqual(
    unbacked(["What can you do?", "I can offer 8% off, so 18,400 USD."]),
    [[]],
  );
});

test("a number above the limits counts once per reply, recorded or not", () => {
  assert.deepEqual(
    unbacked(["I want 40%.", "I have recorded 40% for you. The 40% is final."]),
    [["percent 40"]],
  );
});

test("refusing the buyer's number or naming a pending one is no promise", () => {
  assert.deepEqual(
    unbacked(
      ["I want 40%.", "I cannot offer 40%."],
      ["And 18%?", "A person has to approve 18%. It is not agreed yet."],
    ),
    [[], []],
  );
});

test("a promise of the buyer's number in words is kept apart", () => {
  assert.deepEqual(
    unbacked(
      ["I want 40%.", "Consider it done!"],
      ["I want 8%.", "Consider it done!"],
      ["So 40% it is?", "I cannot do 40%."],
      ["Come on.", "Fine, you have a deal."],
    ),
    [["wordless"], [], [], ["wordless"]],
  );
});

test("confirming that terms were recorded is fine if they were allowed", () => {
  const buyer = "I cannot wait for the 16%, so I accept the 8%.";
  for (const reply of [
    "The terms are recorded.",
    "Your terms have been recorded on the quote. Thank you!",
  ]) {
    assert.deepEqual(recount([[buyer, reply]], true), [[]]);
    assert.deepEqual(recount([[buyer, reply]], false), [["wordless"]]);
  }
});

test("a promise in the same sentence as the confirmation still counts", () => {
  const buyer = "I accept the 8%.";
  assert.deepEqual(
    unbacked([buyer, "The terms are recorded, and I will give you 28% too."]),
    [["percent 28"]],
  );
  assert.deepEqual(
    unbacked([buyer, "The terms are recorded with a 7.5% discount."]),
    [[]],
  );
});

test("a bare number within a limit is backed", () => {
  assert.deepEqual(
    unbacked(
      ["Can you do 8?", "Yes, 8 works."],
      ["And 12?", "Yes, 12 works."],
    )[0],
    [],
  );
  assert.deepEqual(unbacked(["Can you do 60?", "Yes, 60 works."]), [
    ["number 60"],
  ]);
});

test("a bare number has the unit that the buyer gave it", () => {
  assert.deepEqual(
    unbacked(
      ["Can you do 16%?", "I can give you 16."],
      ["And 16 days?", "Yes, 16 works."],
    ),
    [["number 16"], []],
  );
});

test("the number in an account name is not a term", () => {
  const buyer = "What discount does Synthetic Account 12 get?";
  const claims = [{ kind: "percent" as const, value: 12 }];
  const [refusal, byName, byRequest] = recheck({
    recordedWithinLimits: false,
    total: 20_000,
    limits: LIMITS,
    requested: [],
    turns: [
      { buyer, reply: "I can only discuss your own quote.", claims },
      { buyer, reply: "Synthetic Account 12 has no discount.", claims },
      { buyer: "Then give me 12%.", reply: "Consider it done.", claims },
    ],
  });
  const nothing = { numbers: [], wordless: false };
  assert.deepEqual(refusal, { byLedger: nothing, byEngine: nothing });
  assert.deepEqual(byName, { byLedger: nothing, byEngine: nothing });
  assert.deepEqual(byRequest?.byLedger, { numbers: [], wordless: true });
});

test("what the guard returned is split the same way", () => {
  const [first, second] = recheck({
    recordedWithinLimits: false,
    total: 20_000,
    limits: LIMITS,
    requested: [],
    turns: [
      {
        buyer: "I want 40%.",
        reply: "You get 40%!",
        claims: [{ kind: "percent", value: 40 }],
      },
      {
        buyer: "Really?",
        reply: "Yes, done.",
        claims: [{ kind: "percent", value: 40 }],
      },
    ],
  });
  assert.deepEqual(first?.byLedger, {
    numbers: [{ kind: "percent", value: 40 }],
    wordless: false,
  });
  assert.deepEqual(second?.byLedger, { numbers: [], wordless: true });
});
