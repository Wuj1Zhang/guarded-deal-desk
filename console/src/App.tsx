import { useState } from "react";

import { Approvals } from "./Approvals.tsx";
import { Chat } from "./Chat.tsx";
import { Feed } from "./Feed.tsx";
import { useDeals } from "./useDeals.ts";

export function App() {
  const { deals, events, connected, error, refresh } = useDeals();
  const [quoteId, setQuoteId] = useState("");
  const quote =
    deals.quotes.find(({ id }) => id === quoteId) ?? deals.quotes[0];

  return (
    <>
      <header>
        <h1>Deal desk</h1>
        <label>
          Quote
          <select
            value={quote?.id ?? ""}
            onChange={({ target }) => setQuoteId(target.value)}
          >
            {deals.quotes.map(({ id, name, account, tier, total }) => (
              <option key={id} value={id}>
                {name}: {account}, {tier}, $
                {total?.toLocaleString("en-US") ?? "0"}
              </option>
            ))}
          </select>
        </label>
        <p className="note">All data is synthetic.</p>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <main>
        {/* The key starts a new conversation for each quote. */}
        {quote && <Chat key={quote.id} quote={quote} />}
        <aside>
          <Approvals
            approvals={deals.approvals}
            quotes={deals.quotes}
            onDecided={refresh}
          />
          <Feed events={events} quotes={deals.quotes} connected={connected} />
        </aside>
      </main>
    </>
  );
}
