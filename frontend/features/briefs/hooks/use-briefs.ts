"use client";

import { listBriefs, type BriefListItem } from "../api/briefs-api";
import { usePolling } from "@/lib/hooks/use-polling";

const POLL_INTERVAL_MS = 4_000;
const MAX_BACKOFF_MS = 30_000;

export type BriefsState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; briefs: BriefListItem[] };

function hasActiveItems(items: BriefListItem[]): boolean {
  return items.some((item) => item.status === "PENDING" || item.status === "PROCESSING");
}

export function useBriefs(): { state: BriefsState; reload: () => void } {
  const { state: pollingState, refresh } = usePolling<BriefListItem[]>({
    fetcher: (signal) => listBriefs({ signal }),
    intervalMs: POLL_INTERVAL_MS,
    maxBackoffMs: MAX_BACKOFF_MS,
    shouldContinue: hasActiveItems,
  });

  const state: BriefsState =
    pollingState.status === "success"
      ? { status: "success", briefs: pollingState.data }
      : pollingState.status === "error"
        ? {
            status: "error",
            message: "Não foi possível carregar as análises. Tente novamente em instantes.",
          }
        : { status: "loading" };

  return { state, reload: refresh };
}
