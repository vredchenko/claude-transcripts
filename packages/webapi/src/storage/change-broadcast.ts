/**
 * Tells whoever is listening which sessions the change follower just handled: the link
 * between the one `_changes` feed and every open `GET /api/changes` stream.
 *
 * Listeners hang off this rather than each opening a CouchDB feed of their own, so the
 * number of open browsers costs CouchDB nothing. Nothing is kept for later: a listener
 * that was away refetches when it returns.
 */
export interface ChangeBroadcast {
  /** Announce that these sessions changed. No-op for an empty list. */
  publish(sessionIds: string[]): void;
  /** Hear every later announcement, until the returned function is called. */
  subscribe(listener: (sessionIds: string[]) => void): () => void;
}

export function createChangeBroadcast(): ChangeBroadcast {
  const listeners = new Set<(sessionIds: string[]) => void>();
  return {
    publish(sessionIds) {
      if (sessionIds.length === 0) return;
      for (const listener of listeners) listener(sessionIds);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
