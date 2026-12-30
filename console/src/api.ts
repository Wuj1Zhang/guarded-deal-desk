/** Calls to the bridge. The Vite dev server passes /api on to it. */

export interface Quote {
  id: string;
  name: string;
  total: number | null;
  accountId: string;
  account: string;
  tier: string | null;
}

export interface Term {
  type: string;
  value: number;
}

export interface Approval {
  id: string;
  quoteId: string;
  approver: string;
  reason: string;
  terms: Term[];
}

export interface Deals {
  quotes: Quote[];
  approvals: Approval[];
}

export interface Claim {
  kind: "percent" | "days" | "months" | "amount" | "number" | "wording";
  value: number;
}

export interface Reply {
  reply: string;
  blocked: boolean;
  claims: Claim[];
}

export interface DealEvent {
  replayId: string;
  quoteId: string | null;
  type: string | null;
  summary: string | null;
}

export const EVENTS_URL = "/api/events";

export const getDeals = () => call<Deals>("GET", "/deals");

export const startSession = ({ accountId, id }: Quote) =>
  call<{ sessionId: string; greeting: string }>("POST", "/sessions", {
    accountId,
    quoteId: id,
  });

export const sendMessage = (sessionId: string, text: string) =>
  call<Reply>("POST", `/sessions/${sessionId}/messages`, { text });

export const endSession = (sessionId: string) =>
  call<null>("DELETE", `/sessions/${sessionId}`);

/** Throws if the request can no longer be decided. */
export const decide = (approvalId: string, approve: boolean) =>
  call<{ status: string; reason: string | null }>(
    "POST",
    `/approvals/${approvalId}`,
    { approve },
  );

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    // An agent reply can take more than a minute.
    signal: AbortSignal.timeout(180_000),
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const text = await response.text();
  if (response.ok) return (text ? JSON.parse(text) : null) as T;
  let message: string | undefined;
  try {
    const { error, reason } = JSON.parse(text) as Record<string, string>;
    message = error ?? reason;
  } catch {
    // The dev server answers with plain text if the bridge is not running.
  }
  throw new Error(
    message ??
      `The bridge does not answer (HTTP ${response.status}). Start it with npm start in bridge/.`,
  );
}
