export function ProcessingStatus({ reconnecting }: { reconnecting: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="mt-6 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-5 text-blue-800"
    >
      <span className="h-3 w-3 animate-pulse rounded-full bg-blue-500" />
      <div>
        <p className="font-semibold">Processando seu briefing...</p>
        <p className="text-sm">
          {reconnecting
            ? "Conexão instável — tentando reconectar..."
            : "Esta página será atualizada automaticamente."}
        </p>
      </div>
    </div>
  );
}
