import { BriefForm } from "./brief-form";

export function NewBriefScreen() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="mb-1 text-sm font-semibold tracking-wide text-indigo-600 uppercase">
        Nova análise
      </p>
      <h1 className="text-3xl font-bold tracking-tight">Envie um briefing</h1>
      <p className="mt-2 text-slate-600">
        A IA vai organizar os objetivos, temas, ações sugeridas e riscos.
      </p>
      <BriefForm />
    </main>
  );
}
