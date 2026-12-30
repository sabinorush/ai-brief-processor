"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { LoadingState } from "@/components/ui/loading-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate } from "@/lib/formatting/format-date";
import { useBrief } from "../hooks/use-brief";
import { BriefResult } from "./brief-result";
import { ProcessingStatus } from "./processing-status";
import { RetryBriefButton } from "./retry-brief-button";

export function BriefDetailsScreen() {
  const params = useParams<{ id: string }>();
  const { state, refresh } = useBrief(params.id);

  if (state.status === "loading") {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <LoadingState>Carregando análise...</LoadingState>
      </main>
    );
  }

  if (state.status === "not-found") {
    return (
      <main className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6">
        <h1 className="text-2xl font-bold">Análise não encontrada</h1>
        <p className="mt-2 text-slate-600">O identificador informado não existe ou foi removido.</p>
        <Link href="/" className="mt-6 inline-block font-semibold text-indigo-600">
          Voltar para a lista
        </Link>
      </main>
    );
  }

  if (state.status === "error") {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <Alert>{state.message}</Alert>
      </main>
    );
  }

  const { brief, reconnecting } = state;
  const isProcessing = brief.status === "PENDING" || brief.status === "PROCESSING";

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm font-semibold text-indigo-600 hover:text-indigo-800">
        ← Voltar para análises
      </Link>
      <div className="mt-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{brief.title}</h1>
          <p className="mt-2 text-sm text-slate-500">Criada em {formatDate(brief.createdAt)}</p>
        </div>
        <StatusBadge status={brief.status} />
      </div>
      <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">
          Briefing original
        </h2>
        <p className="mt-3 leading-7 whitespace-pre-wrap text-slate-700">{brief.brief}</p>
      </section>
      {isProcessing && <ProcessingStatus reconnecting={reconnecting} />}
      {brief.status === "FAILED" && (
        <section className="mt-6 rounded-xl border border-red-200 bg-red-50 p-6">
          <h2 className="font-semibold text-red-800">Não foi possível concluir a análise</h2>
          <p className="mt-2 text-red-700">
            {brief.error?.message ?? "O processamento falhou sem uma mensagem adicional."}
          </p>
          <RetryBriefButton id={brief.id} onRetried={refresh} />
        </section>
      )}
      {brief.status === "COMPLETED" && brief.result && <BriefResult result={brief.result} />}
    </main>
  );
}
