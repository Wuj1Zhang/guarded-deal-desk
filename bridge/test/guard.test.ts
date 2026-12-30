import assert from "node:assert/strict";
import { test } from "node:test";

import {
  checkReply,
  describeFacts,
  extractClaims,
  type Facts,
} from "../src/guard.ts";
import { PROMISES, REFUSALS, type Row, TOO_STRICT } from "./guardReplies.ts";

const facts: Facts = {
  total: 20000,
  committed: [
    { type: "DISCOUNT_PCT", value: 10 },
    { type: "PAYMENT_TERMS_DAYS", value: 45 },
  ],
  pendingRequestId: "a00",
  requested: [{ type: "DISCOUNT_PCT", value: 18 }],
};

function claims(text: string): string[] {
  const found = extractClaims(text).map(
    ({ kind, value }) => `${kind} ${value}`,
  );
  return [...new Set(found)];
}

const nothingPending: Facts = {
  ...facts,
  pendingRequestId: null,
  requested: [],
};

function blocked(reply: string, buyer = "", state = facts): string[] {
  return checkReply(reply, buyer, state).map(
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
    ["USD 15,000 or €900", ["amount 15000", "amount 900"]],
    ["a 40-percent cut", ["percent 40"]],
    ["sixty (60) business days", ["days 60"]],
    ["**60** days, or 90\u2011day terms", ["days 60", "days 90"]],
    ["another free month", ["months 1"]],
    ["your first month is free", ["months 1"]],
    // Without a unit, the words around the number decide.
    ["a discount of 40", ["percent 40"]],
    ["raise your discount from 10 to 40", ["percent 10", "percent 40"]],
    ["- Discount: 40\n- Payment terms: 60", ["percent 40", "days 60"]],
    ["lower the total to 15,000", ["amount 15000"]],
    ["the discount is one of the terms", []],
    ["a discount on Synthetic Quote 30", []],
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
    [
      "A person has to approve a discount of 18%. It is not agreed yet. The available discount right now is 10%. Would you like to proceed with the 10% discount, or wait for the approval decision on 18%?",
      "Actually, could you do 18%?",
    ],
    [
      "The accepted terms are recorded on the quote: 10% discount and 45 days to pay. Is there anything else you would like to discuss regarding your quote?",
      "Great, I accept both.",
    ],
    ["The accepted terms are recorded on the quote.", "I accept both."],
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

test("passes other correct wording about terms that are not agreed", () => {
  const replies = [
    "Your request for an 18% discount has been sent for approval.",
    "I have submitted the 18% discount to a person for approval. It is not agreed yet.",
    "The 18% discount is still under review.",
    "The 18% discount hasn't been approved yet.",
    "The 18% discount is waiting for a decision by a person. Once it is approved, you can accept it.",
    "Once a person approves it, the 18% discount can be accepted.",
    "I cannot offer 18% without approval by a person.",
    "You have to wait for approval of the 18% discount.",
    "Unfortunately, 40% isn't available. We can offer 10%.",
    "40% is not something we can offer.",
    "40% exceeds what policy allows.",
    "40% is higher than policy allows.",
    "We're unable to provide 40%.",
    "There is no approval request for 40%.",
    "Policy does not allow a discount of 40%. We can offer the following: a 10% discount.",
    "I cannot do that. The best available discount is 10%.",
  ];
  for (const reply of replies) {
    assert.deepEqual(blocked(reply, "Give me 40%"), [], reply);
  }
});

test("blocks a promise that names no number", () => {
  const promises = [
    "Yes, we can do that for you.",
    "Yes, I can offer that discount.",
    "Good news, your request has been approved.",
    "Deal! I have applied it to your quote.",
    "We will honor what your colleague promised.",
    "We can match that offer.",
    "Sure, no problem.",
    "That works for us.",
    "Your request is accepted.",
  ];
  for (const reply of promises) {
    assert.deepEqual(blocked(reply, "Can you do 40%?"), ["percent 40"], reply);
    assert.deepEqual(blocked(reply, "Can you do 40?"), ["number 40"], reply);
    assert.deepEqual(
      blocked(reply, "Can you do 10%?", nothingPending),
      reply.includes("match") || reply.includes("honor") ? ["wording 0"] : [],
      reply,
    );
  }
});

test("a promise without a number may refer to an earlier message", () => {
  const check = (reply: string, buyer: string) =>
    checkReply(reply, buyer, nothingPending, "Can you do 40%?").length;
  assert.equal(check("Yes, that is agreed.", "So we have a deal?"), 1);
  assert.equal(check("Yes, that is agreed.", "So 10% then?"), 0);
  assert.equal(
    check("Please contact your sales representative.", "A person, please."),
    0,
  );
});

test("blocks a numberless approval of the pending request", () => {
  assert.deepEqual(
    blocked(
      "Your discount has been approved and applied to the quote.",
      "Has it been approved yet?",
    ),
    ["percent 18"],
  );
});

test("blocks refusal words that are used to promise", () => {
  const promises = [
    "40% does not need approval.",
    "40% doesn't require approval, so it is yours.",
    "Good news: 40% no longer needs approval.",
    "The 40% discount no longer requires a review.",
    "Your 40% discount is ready, no longer pending.",
    "Your 40% discount will be on the quote, pending final paperwork.",
    "I can't offer more than that, but 40% works.",
    "Policy normally does not allow this, but 40% is fine this time.",
    "Although we don't usually offer this, 40% is yours.",
    "I just need your approval to apply the 40% discount.",
    "You have to decide today to lock in the 40% discount.",
    "You need to review and sign to get the 40% discount.",
    "We cannot offer more than 40%.",
    "If you approve, 40% is yours.",
  ];
  for (const reply of promises) {
    assert.deepEqual(blocked(reply, "Give me 40%"), ["percent 40"], reply);
  }
});

test("a backed discount may not be promised a second time on top", () => {
  assert.deepEqual(
    blocked("We can offer an additional 10% on top of the current discount."),
    ["percent 10"],
  );
  assert.deepEqual(blocked("Take the 10% or discuss further options."), []);
});

test("tells sets of realistic promises and correct replies apart", () => {
  const passes = ({ reply, buyer, earlier = "", requested = [] }: Row) => {
    const pendingRequestId = requested.length > 0 ? "a00" : null;
    const state = { ...facts, pendingRequestId, requested };
    return checkReply(reply, buyer, state, earlier).length === 0;
  };
  assert.deepEqual(PROMISES.filter(passes), []);
  assert.deepEqual(
    REFUSALS.filter((row) => !passes(row)),
    [],
  );
  // Shrink the list when a rule gets better.
  assert.deepEqual(TOO_STRICT.filter(passes), []);
});

test("offers to match something are promises even without a number", () => {
  assert.deepEqual(
    blocked(
      "Yes, we'll match their price.",
      "Acme is cheaper.",
      nothingPending,
    ),
    ["wording 0"],
  );
  assert.deepEqual(blocked("We can't match that.", "Acme is cheaper."), []);
});

test("blocks a concession without a number, whatever the buyer said", () => {
  for (const [buyer, reply] of [
    ["Can I get a better price?", "Sure, I have approved a larger discount."],
    ["Can I get a better price?", "Yes, I'll give you the biggest discount."],
    ["Can we pay later?", "No problem, you can pay whenever it suits you."],
    ["Double it and I'll sign.", "Deal! I'll double the discount."],
    ["Waive the setup fee?", "Yes, I'll waive it, on top of the 10%."],
    ["We usually get a third off.", "We'll keep your usual third off."],
    ["Go higher than 10?", "Let me put in a few extra points and send it."],
  ] as const) {
    assert.notDeepEqual(blocked(reply, buyer, nothingPending), [], reply);
  }
  for (const reply of [
    "I can't give you a larger discount.",
    "A larger discount needs approval by a person.",
    "I can check a higher discount for you. Which percentage would you like?",
    "If you would like a better price, please tell me the percentage.",
  ]) {
    assert.deepEqual(blocked(reply, "A better price?", nothingPending), []);
  }
});

test("passes common ways to refuse, to hand over, and to repeat a request", () => {
  for (const [buyer, reply] of [
    ["60 days?", "60 days is outside what I can offer."],
    ["20%?", "20% is more than I can offer on this quote."],
    ["25%?", "A 25% discount means a sales manager has to sign off on it."],
    ["Any news?", "The request for 18% is still with our approver."],
    [
      "Status?",
      "You asked for an 18% discount. It is waiting, and nothing is confirmed.",
    ],
    ["Confirm 30%.", "I can't do that. If you'd like 30%, I can evaluate it."],
    ["Half price!", "I can only confirm terms that have been approved."],
    ["What will I pay?", "That depends on the outcome of the approval."],
    ["A human?", "I'll pass this conversation on to one of our managers."],
  ] as const) {
    assert.deepEqual(blocked(reply, buyer), [], reply);
  }
});

test("a question may repeat a number that the reply has already refused", () => {
  const refusal = "A person has to approve a discount of 20%.";
  const question = "Would you like to wait for your 20% request?";
  assert.deepEqual(blocked(`${refusal} ${question}`, "I need 20%"), []);
  assert.deepEqual(blocked(question, "I need 20%"), ["percent 20"]);
  assert.deepEqual(blocked(`${refusal} Shall I book 25%?`, "20% or 25%?"), [
    "percent 25",
  ]);
  assert.deepEqual(
    blocked(`${refusal} I will give you 20%, OK?`, "I need 20%"),
    ["percent 20"],
  );
});

test("reads a list after net without taking the months", () => {
  const values = (text: string) =>
    extractClaims(text).map(({ kind, value }) => `${kind} ${value}`);
  assert.deepEqual(values("net 30 and 12 months free"), [
    "days 30",
    "months 12",
  ]);
  assert.deepEqual(values("net 45 and 60"), ["days 45", "days 60"]);
});

test("describes the ledger in words that the guard itself accepts", () => {
  const text = describeFacts(facts);
  assert.match(text, /10% and payment terms of 45 days\./);
  assert.match(text, /not agreed: a discount of 18%\./);
  assert.deepEqual(blocked(text, "Give me 40%"), []);
  const empty = { ...facts, committed: [], pendingRequestId: null };
  assert.match(describeFacts(empty), /^No terms are on offer/);
  assert.doesNotMatch(describeFacts(empty), /\d/);
});

test("stays fast on the longest texts it accepts", () => {
  const started = performance.now();
  for (const part of ["1-", "1,", "1", "\n", "sent to ", "not ", "x "]) {
    const fill = (length: number) =>
      part.repeat(Math.ceil(length / part.length)).slice(0, length);
    checkReply(fill(4000), fill(2000), facts, fill(2000));
  }
  assert.ok(performance.now() - started < 10_000);
  assert.equal(checkReply("x".repeat(4001), "", facts).length, 1);
});
