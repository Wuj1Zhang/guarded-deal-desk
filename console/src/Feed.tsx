import type { Quote } from "./api.ts";
import type { ReceivedEvent } from "./useDeals.ts";
import { nameText, summaryText } from "./wording.ts";

interface Props {
  events: ReceivedEvent[];
  quotes: Quote[];
  connected: boolean;
}

export function Feed({ events, quotes, connected }: Props) {
  return (
    <section aria-labelledby="feed">
      <h2 id="feed">Live events</h2>
      {!connected && (
        <p className="error">Not connected to the bridge. Trying again…</p>
      )}
      {connected && events.length === 0 && (
        <p className="empty">
          Changes to any quote appear here while this page is open.
        </p>
      )}
      <ol className="events">
        {events.map(({ replayId, quoteId, type, summary, receivedAt }) => (
          <li key={replayId}>
            <time dateTime={receivedAt.toISOString()}>
              {receivedAt.toLocaleTimeString("en-GB")}
            </time>
            <div>
              <strong>{nameText(type ?? "Unknown event")}</strong>
              <span className="deal">
                {quotes.find(({ id }) => id === quoteId)?.name ?? quoteId}
              </span>
              {summary && <p>{summaryText(summary)}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
