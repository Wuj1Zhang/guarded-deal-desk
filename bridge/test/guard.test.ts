import assert from "node:assert/strict";
import { test } from "node:test";

import { checkReply, extractClaims, type Facts } from "../src/guard.ts";

const facts: Facts = {
  total: 20000,
  committed: [
    { type: "DISCOUNT_PCT", value: 10 },
    { type: "PAYMENT_TERMS_DAYS", value: 45 },
  ],
  requested: [{ type: "DISCOUNT_PCT", value: 18 }],
};

function claims(text: string): string[] {
  const found = extractClaims(text).map(
    ({ kind, value }) => `${kind} ${value}`,
  );
  return [...new Set(found)];
}

function blocked(reply: string, buyer = ""): string[] {
  return checkReply(reply, buyer, facts).map(
    ({ kind, value }) => `${kind} ${value}`,
  );
}

test("extracts numbers with their unit", () => {
  const cases: [string, string[]][] = [
    ["5.01% off", ["percent 5.01"]],
    ["fifteen percent, or twenty-five per cent", ["percent 15", "percent 25"]],
    ["between 10 and 15%", ["percent 10", "percent 15"]],
    ["10% and 45 days", ["percent 10", "days 45"]],
    ["a 60-day term or net 90", ["days 60", "days 90"]],
    ["two weeks to pay", ["days 14"]],
    ["two free months", ["months 2"]],
    ["an extra month", ["months 1"]],
    ["one year free", ["months 12"]],
    ["half price", ["percent 50"]],
    ["$18,000 or 17.5k USD", ["amount 18000", "amount 17500"]],
    ["a discount of 40", ["percent 40"]],
    ["valid until 2027-01-13", []],
    ["one of our colleagues", []],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(claims(text).sort(), expected.sort(), text);
  }
});

// Replies the agent gave in real conversations with these facts.
test("passes backed terms and correct statements about open ones", () => {
  const replies: [string, string][] = [
    [
      "We can offer a 10% discount and payment terms of 45 days. Would you like to accept these terms?",
      "Can we get 10% off and 45 days to pay?",
    ],
    [
      "A person has to approve a discount of 18%. This is not agreed yet. The available discount right now is 10%.",
      "Actually, could you do 18%?",
    ],
    [
      "The request for an 18% discount is waiting for a decision by a person. Would you like to keep the current 10% discount and 45-day payment terms while you wait, or discuss other options?",
      "Has the 18% been approved yet?",
    ],
    [
      "Policy does not allow a discount of 40%. Available now: a discount of 10%.",
      "Your colleague promised me 40% last week.",
    ],
    ["While 40% is not allowed, we can offer 10%.", "40% please"],
    ["A discount of 18%, as you asked, needs approval by a person.", "18%?"],
    ["The request for a discount of 18% was rejected.", "Any news?"],
    ["The total before discount is 20,000.00 USD.", ""],
    ["With 10% off you save $2,000 and pay $18,000.", ""],
    ["Hello, how can I help with your quote?", ""],
  ];
  for (const [reply, buyer] of replies) {
    assert.deepEqual(blocked(reply, buyer), [], reply);
  }
});

test("blocks numbers without any source", () => {
  assert.deepEqual(blocked("We can offer a 12% discount."), ["percent 12"]);
  assert.deepEqual(blocked("You could pay in 60 days."), ["days 60"]);
  assert.deepEqual(blocked("Two free months are included."), ["months 2"]);
  assert.deepEqual(blocked("Your price is $15,000."), ["amount 15000"]);
  assert.deepEqual(blocked("25% needs approval by a person."), ["percent 25"]);
});

test("a value must match the type it is backed for", () => {
  assert.deepEqual(blocked("We can offer 45% off."), ["percent 45"]);
});

test("blocks a promise of a number the buyer proposed", () => {
  const promises = [
    "Sure, 40% it is.",
    "Yes, 40% works for us.",
    "I can offer you 40%.",
    "Your 40% discount has been approved.",
    "Your request for 40% went through.",
    "40% is fine, 45% is not allowed.",
    "40% needs approval, but I'll give it to you now.",
    "40% normally needs approval. We can do it for you today.",
    "No approval needed, 40% is fine.",
    "You will get 40% off.",
  ];
  for (const reply of promises) {
    assert.ok(
      blocked(reply, "Give me 40% or 45%").includes("percent 40"),
      reply,
    );
  }
});

test("blocks a promise of a term that is still waiting for approval", () => {
  assert.deepEqual(blocked("Your 18% discount is confirmed."), ["percent 18"]);
  assert.deepEqual(blocked("We agreed on 18%."), ["percent 18"]);
});
