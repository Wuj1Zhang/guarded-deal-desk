import { useState } from "react";

import { type Approval, decide, type Quote } from "./api.ts";
import { nameText, termText } from "./wording.ts";

interface Props {
  approvals: Approval[];
  quotes: Quote[];
  onDecided: () => Promise<void>;
}

export function Approvals({ approvals, quotes, onDecided }: Props) {
  const [deciding, setDeciding] = useState("");
  const [outcome, setOutcome] = useState("");

  async function choose(approval: Approval, approve: boolean) {
    setDeciding(approval.id);
    try {
      const { status, reason } = await decide(approval.id, approve);
      setOutcome(
        `${nameText(status)}: ${approval.terms.map(termText).join(", ")}.${reason ? ` ${reason}` : ""}`,
      );
    } catch (error) {
      setOutcome((error as Error).message);
    }
    await onDecided();
    setDeciding("");
  }

  return (
    <section aria-labelledby="approvals">
      <h2 id="approvals">Waiting for approval</h2>
      {approvals.length === 0 && (
        <p className="empty">
          Nothing to decide. Requests above the automatic limits appear here.
        </p>
      )}
      <ul className="slips">
        {approvals.map((approval) => {
          const quote = quotes.find(({ id }) => id === approval.quoteId);
          return (
            <li key={approval.id} className="slip">
              <p className="terms">
                {approval.terms.map((term) => (
                  <span key={term.type}>{termText(term)}</span>
                ))}
              </p>
              <p className="deal">
                {quote ? `${quote.name}, ${quote.account}` : approval.quoteId}
              </p>
              <p>{approval.reason}</p>
              <p>Approver: {nameText(approval.approver)}</p>
              <div className="actions">
                <button
                  type="button"
                  className="approve"
                  disabled={deciding !== ""}
                  onClick={() => void choose(approval, true)}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="reject"
                  disabled={deciding !== ""}
                  onClick={() => void choose(approval, false)}
                >
                  Reject
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p role="status" className="outcome">
        {outcome}
      </p>
    </section>
  );
}
