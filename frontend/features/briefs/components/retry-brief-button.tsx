"use client";

import { useState } from "react";
import { ApiError, retryBrief } from "../api/briefs-api";

export function RetryBriefButton({ id, onRetried }: { id: string; onRetried: () => void }) {
  const [isRetrying, setIsRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  async function handleRetry() {
    setIsRetrying(true);
    setRetryError(null);
    try {
      await retryBrief(id);
      onRetried();
    } catch (error) {
      setRetryError(
        error instanceof ApiError
          ? `Não foi possível reprocessar: ${error.message}`
          : "Não foi possível reprocessar. Verifique a conexão e tente novamente.",
      );
    } finally {
      setIsRetrying(false);
    }
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={handleRetry}
        disabled={isRetrying}
        className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isRetrying ? "Reprocessando..." : "Tentar novamente"}
      </button>
      {retryError && <p className="mt-2 text-sm text-red-600">{retryError}</p>}
    </div>
  );
}
