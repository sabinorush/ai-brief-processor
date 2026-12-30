"use client";

import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { LoadingState } from "@/components/ui/loading-state";
import { useBriefs } from "../hooks/use-briefs";
import { BriefList } from "./brief-list";

export function BriefListScreen() {
  const { state } = useBriefs();

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="mb-1 text-sm font-semibold tracking-wide text-indigo-600 uppercase">
            Histórico
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Análises de briefings</h1>
          <p className="mt-2 text-slate-600">
            Acompanhe o processamento e consulte resultados anteriores.
          </p>
        </div>
        <Link
          href="/new"
          className="self-start rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-700"
        >
          Criar nova análise
        </Link>
      </div>

      {state.status === "loading" && <LoadingState>Carregando análises...</LoadingState>}
      {state.status === "error" && <Alert>{state.message}</Alert>}
      {state.status === "success" && <BriefList briefs={state.briefs} />}
    </main>
  );
}
