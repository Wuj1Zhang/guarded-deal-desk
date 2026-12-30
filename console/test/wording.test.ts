import { expect, test } from "vitest";

import { addEvent } from "../src/useDeals.ts";
import { claimText, summaryText } from "../src/wording.ts";

test("turns event summaries into words", () => {
  expect(summaryText("DISCOUNT_PCT 10.00")).toBe("10% discount");
  expect(summaryText("FREE_MONTHS 1.00")).toBe("1 free month");
  expect(summaryText("SALES_MANAGER: 18% needs approval.")).toBe(
    "Sales manager: 18% needs approval.",
  );
  expect(summaryText("APPROVED")).toBe("Approved");
});

test("names a blocked claim that has no number", () => {
  expect(claimText({ kind: "wording", value: 0 })).toBe(
    "a promise without a number",
  );
});

test("shows an event once, newest first", () => {
  const event = { quoteId: "q", type: "T", summary: null };
  let events = addEvent([], { ...event, replayId: "1" });
  events = addEvent(events, { ...event, replayId: "2" });
  events = addEvent(events, { ...event, replayId: "1" });
  expect(events.map(({ replayId }) => replayId)).toEqual(["2", "1"]);
});
