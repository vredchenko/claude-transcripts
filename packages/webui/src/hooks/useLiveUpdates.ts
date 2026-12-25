import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { createRefresher, listenForChanges, refreshChanged } from "../live-updates";

/** Keep what's on screen current as sessions are recorded. Mounted once, in the shell. */
export function useLiveUpdates(): void {
  const client = useQueryClient();
  useEffect(() => {
    const refresher = createRefresher((changed) => refreshChanged(client, changed));
    const stopListening = listenForChanges(refresher.add);
    return () => {
      stopListening();
      refresher.stop();
    };
  }, [client]);
}
