import type { BriefDto } from "../api/briefs-api";
import { ResultList } from "./result-list";

export function BriefResult({ result }: { result: NonNullable<BriefDto["result"]> }) {
  return (
    <section className="mt-6 space-y-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <h2 className="text-xl font-bold">Resultado da análise</h2>
      <section>
        <h3 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">Resumo</h3>
        <p className="mt-2 leading-7 text-slate-700">{result.summary}</p>
      </section>
      <section>
        <h3 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">Objetivo</h3>
        <p className="mt-2 leading-7 text-slate-700">{result.objective}</p>
      </section>
      <section>
        <h3 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">
          Público-alvo
        </h3>
        <p className="mt-2 leading-7 text-slate-700">{result.targetAudience}</p>
      </section>
      <ResultList title="Temas" items={result.themes} />
      <ResultList title="Ações sugeridas" items={result.suggestedActions} />
      <ResultList title="Riscos" items={result.risks} />
    </section>
  );
}
