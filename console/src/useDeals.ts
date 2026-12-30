import { useCallback, useEffect, useState } from "react";

import { type DealEvent, type Deals, EVENTS_URL, getDeals } from "./api.ts";

const MAX_EVENTS = 100;
const RECONNECT_MS = 3000;

export interface ReceivedEvent extends DealEvent {
  receivedAt: Date;
}

/** Keeps the deals and the event feed current while the page is open. */
export function useDeals() {
  const [deals, setDeals] = useState<Deals>({ quotes: [], approvals: [] });
  const [events, setEvents] = useState<ReceivedEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setDeals(await getDeals());
      setError("");
    } catch (error) {
      setError((error as Error).message);
    }
  }, []);

  useEffect(() => {
    let source: EventSource;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      source = new EventSource(EVENTS_URL);
      // Also after a reconnect, because events may have been missed.
      source.onopen = () => {
        setConnected(true);
        void refresh();
      };
      source.onerror = () => {
        setConnected(false);
        // The browser gives up if the answer is an HTTP error, for example
        // from the dev server while the bridge is down.
        if (source.readyState === EventSource.CLOSED) {
          timer = setTimeout(connect, RECONNECT_MS);
        }
      };
      source.onmessage = ({ data }: MessageEvent<string>) => {
        const event = JSON.parse(data) as DealEvent;
        setEvents((events) => addEvent(events, event));
        void refresh();
      };
    };
    connect();
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [refresh]);

  return { deals, events, connected, error, refresh };
}

/** Newest first. The bridge may deliver an event twice. */
export function addEvent(
  events: ReceivedEvent[],
  event: DealEvent,
): ReceivedEvent[] {
  if (events.some(({ replayId }) => replayId === event.replayId)) return events;
  return [{ ...event, receivedAt: new Date() }, ...events].slice(0, MAX_EVENTS);
}
