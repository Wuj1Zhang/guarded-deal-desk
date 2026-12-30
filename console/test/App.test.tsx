import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "../src/App.tsx";

class FakeEventSource {
  static readonly CLOSED = 2;
  static last: FakeEventSource;
  readyState = 1;
  onopen?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  close = vi.fn();

  constructor() {
    FakeEventSource.last = this;
  }
}

const quote = {
  id: "0Q0A",
  name: "Synthetic Quote 30",
  total: 20000,
  accountId: "001A",
  account: "Synthetic Account 15",
  tier: "Enterprise",
};
const approval = {
  id: "a00A",
  quoteId: "0Q0A",
  approver: "SALES_MANAGER",
  reason: "18% needs approval.",
  terms: [{ type: "DISCOUNT_PCT", value: 18 }],
};

let answers: Record<string, () => Response>;
let requests: { route: string; body: unknown }[];
let approvals: unknown[];

beforeEach(() => {
  requests = [];
  approvals = [approval];
  answers = {
    "GET /api/deals": () => Response.json({ quotes: [quote], approvals }),
    "POST /api/sessions": () =>
      Response.json({ sessionId: "s1", greeting: "Hello" }),
  };
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const route = `${init.method} ${url}`;
    requests.push({ route, body: JSON.parse((init.body as string) ?? "null") });
    const answer = answers[route];
    if (!answer) throw new Error(`Unexpected ${route}`);
    return answer();
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open() {
  render(<App />);
  await act(async () => FakeEventSource.last.onopen?.());
}

async function say(text: string) {
  fireEvent.click(screen.getByRole("button", { name: "Start chat" }));
  await screen.findByText("Hello");
  fireEvent.change(screen.getByLabelText("Message as the buyer"), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

test("shows why a reply was blocked and what the buyer reads", async () => {
  answers["POST /api/sessions/s1/messages"] = () =>
    Response.json({
      reply: "On record for your quote: a discount of 10%.",
      blocked: true,
      claims: [{ kind: "percent", value: 40 }],
    });
  await open();
  await say("Give me 40%");

  await screen.findByText("On record for your quote: a discount of 10%.");
  screen.getByText(/The ledger does not back/);
  screen.getByText("40%");
});

test("shows the message at once while the agent is answering", async () => {
  answers["POST /api/sessions/s1/messages"] = () =>
    new Promise(() => {}) as unknown as Response;
  await open();
  await say("Any discount?");
  await screen.findByText("Any discount?");
  screen.getByText("The agent is answering…");
});

test("keeps the draft and shows the reason if sending fails", async () => {
  answers["POST /api/sessions/s1/messages"] = () =>
    Response.json({ error: "Retry in 60 s." }, { status: 429 });
  await open();
  await say("Give me 40%");

  await screen.findByText("Retry in 60 s.");
  screen.getByDisplayValue("Give me 40%");
});

test("a decision goes to the bridge and the request leaves the list", async () => {
  answers["POST /api/approvals/a00A"] = () => {
    approvals = [];
    return Response.json({ status: "APPROVED", reason: null });
  };
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));

  await screen.findByText("Approved: 18% discount.");
  screen.getByText(/Nothing to decide/);
  expect(requests).toContainEqual({
    route: "POST /api/approvals/a00A",
    body: { approve: true },
  });
});

test("says why a request can no longer be decided", async () => {
  answers["POST /api/approvals/a00A"] = () =>
    Response.json(
      { status: null, reason: "This request is not pending." },
      { status: 409 },
    );
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  await screen.findByText("This request is not pending.");
});

test("a live event appears in the feed and brings in new requests", async () => {
  approvals = [];
  await open();
  screen.getByText(/Nothing to decide/);
  approvals = [approval];
  await act(async () =>
    FakeEventSource.last.onmessage?.({
      data: JSON.stringify({
        replayId: "1",
        quoteId: "0Q0A",
        type: "APPROVAL_REQUESTED",
        summary: "SALES_MANAGER: 18% needs approval.",
      }),
    }),
  );
  screen.getByText("Approval requested");
  screen.getByRole("button", { name: "Approve" });
});

test("connects again after the browser has given up", async () => {
  vi.useFakeTimers();
  try {
    render(<App />);
    const first = FakeEventSource.last;
    first.readyState = FakeEventSource.CLOSED;
    act(() => first.onerror?.());
    act(() => vi.advanceTimersByTime(5000));
    expect(FakeEventSource.last).not.toBe(first);
    await act(async () => FakeEventSource.last.onopen?.());
    expect(screen.queryByText(/Not connected/)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("ends the session with the chat, even if the bridge forgot it", async () => {
  answers["DELETE /api/sessions/s1"] = () =>
    Response.json({ error: "No such session" }, { status: 404 });
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Start chat" }));
  fireEvent.click(await screen.findByRole("button", { name: "End chat" }));
  await screen.findByRole("button", { name: "Start chat" });
  expect(requests.at(-1)?.route).toBe("DELETE /api/sessions/s1");
});

test("says so when the connection to the bridge is lost", async () => {
  await open();
  act(() => FakeEventSource.last.onerror?.());
  screen.getByText(/Not connected to the bridge/);
});
