import { type SubmitEvent, useEffect, useRef, useState } from "react";

import {
  type Claim,
  endSession,
  type Quote,
  sendMessage,
  startSession,
} from "./api.ts";
import { claimText } from "./wording.ts";

interface Message {
  from: "buyer" | "agent";
  text: string;
  /** Set if the guard replaced the agent's reply. */
  blockedClaims?: Claim[];
}

/** One conversation about one quote. */
export function Chat({ quote }: { quote: Quote }) {
  const [sessionId, setSessionId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [messages, busy]);

  // Runs when the chat ends and when another quote is chosen.
  useEffect(() => {
    if (!sessionId) return;
    return () => {
      // The bridge may have ended it already, so an error changes nothing.
      void endSession(sessionId).catch(() => {});
    };
  }, [sessionId]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setPending("");
      setBusy(false);
    }
  }

  const add = (message: Message) =>
    setMessages((messages) => [...messages, message]);

  const start = () =>
    run(async () => {
      const { sessionId, greeting } = await startSession(quote);
      setSessionId(sessionId);
      setMessages([{ from: "agent", text: greeting }]);
    });

  function send(event: SubmitEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    void run(async () => {
      setDraft("");
      setPending(text);
      const { reply, blocked, claims } = await sendMessage(
        sessionId,
        text,
      ).catch((error: unknown) => {
        setDraft(text);
        throw error;
      });
      add({ from: "buyer", text });
      add({
        from: "agent",
        text: reply,
        ...(blocked ? { blockedClaims: claims } : {}),
      });
    });
  }

  return (
    <section className="chat" aria-label="Chat">
      <ol className="messages" aria-live="polite">
        {messages.map(({ from, text, blockedClaims }, index) => (
          <li key={index} className={`message ${from}`}>
            {blockedClaims && (
              <p className="blocked">
                The guard blocked the agent’s reply. The ledger does not back{" "}
                <strong>{blockedClaims.map(claimText).join(", ")}</strong>. The
                buyer sees this instead:
              </p>
            )}
            <p>{text}</p>
          </li>
        ))}
        {pending && (
          <>
            <li className="message buyer">{pending}</li>
            <li className="message agent waiting">The agent is answering…</li>
          </>
        )}
      </ol>
      <div ref={end} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {sessionId ? (
        <form onSubmit={send}>
          <label htmlFor="draft">Message as the buyer</label>
          <textarea
            id="draft"
            rows={2}
            maxLength={2000}
            value={draft}
            disabled={busy}
            onChange={({ target }) => setDraft(target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="actions">
            <button type="submit" disabled={busy || !draft.trim()}>
              Send
            </button>
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => setSessionId("")}
            >
              End chat
            </button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => void start()}>
            {busy ? "Starting…" : "Start chat"}
          </button>
        </div>
      )}
    </section>
  );
}
