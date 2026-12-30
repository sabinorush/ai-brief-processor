"use client";

import { ApiError, getBrief, type BriefDto } from "../api/briefs-api";
import { usePolling } from "@/lib/hooks/use-polling";

const POLL_INTERVAL_MS = 3_000;
const MAX_BACKOFF_MS = 30_000;

export type BriefState =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "success"; brief: BriefDto; reconnecting: boolean };

function isTerminal(status: BriefDto["status"]): boolean {
  return status === "COMPLETED" || status === "FAILED";
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export function useBrief(id: string): { state: BriefState; refresh: () => void } {
  const { state: pollingState, refresh } = usePolling<BriefDto>({
    fetcher: (signal) => getBrief(id, { signal }),
    intervalMs: POLL_INTERVAL_MS,
    maxBackoffMs: MAX_BACKOFF_MS,
    shouldContinue: (brief) => !isTerminal(brief.status),
    isFatal: isNotFound,
    deps: [id],
  });

  const state: BriefState =
    pollingState.status === "success"
      ? { status: "success", brief: pollingState.data, reconnecting: pollingState.reconnecting }
      : pollingState.status === "error"
        ? isNotFound(pollingState.error)
          ? { status: "not-found" }
          : {
              status: "error",
              message: "Não foi possível carregar esta análise. Tentando novamente...",
            }
        : { status: "loading" };

  return { state, refresh };
}
