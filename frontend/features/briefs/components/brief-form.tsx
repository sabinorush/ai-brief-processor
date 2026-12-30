"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { createBriefInputSchema } from "@brief-processor/contracts";
import { ApiError, createBrief } from "../api/briefs-api";

type FieldErrors = Partial<Record<"title" | "brief", string>>;

export function BriefForm() {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    const formData = new FormData(event.currentTarget);
    const parsed = createBriefInputSchema.safeParse({
      title: formData.get("title"),
      brief: formData.get("brief"),
    });
    if (!parsed.success) {
      const errors = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        ...(errors.title?.[0] ? { title: errors.title[0] } : {}),
        ...(errors.brief?.[0] ? { brief: errors.brief[0] } : {}),
      });
      return;
    }
    setFieldErrors({});
    setIsSubmitting(true);
    try {
      const created = await createBrief(parsed.data);
      router.push(`/briefs/${created.id}`);
    } catch (error) {
      setSubmitError(
        error instanceof ApiError && error.status === 400
          ? `Não foi possível validar os dados: ${error.message}`
          : "Não foi possível criar a análise. Verifique a conexão e tente novamente.",
      );
      setIsSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="mt-8 space-y-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
    >
      <div>
        <label htmlFor="title" className="mb-2 block text-sm font-semibold">
          Título
        </label>
        <input
          id="title"
          name="title"
          maxLength={200}
          aria-invalid={Boolean(fieldErrors.title)}
          aria-describedby={fieldErrors.title ? "title-error" : undefined}
          className="w-full rounded-lg border border-slate-300 px-4 py-3 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          placeholder="Ex.: Campanha de lançamento"
        />
        {fieldErrors.title && (
          <p id="title-error" className="mt-2 text-sm text-red-600">
            {fieldErrors.title}
          </p>
        )}
      </div>
      <div>
        <label htmlFor="brief" className="mb-2 block text-sm font-semibold">
          Briefing
        </label>
        <textarea
          id="brief"
          name="brief"
          rows={12}
          maxLength={10_000}
          aria-invalid={Boolean(fieldErrors.brief)}
          aria-describedby={fieldErrors.brief ? "brief-error" : undefined}
          className="w-full resize-y rounded-lg border border-slate-300 px-4 py-3 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          placeholder="Cole aqui o contexto, objetivos e requisitos do projeto..."
        />
        {fieldErrors.brief && (
          <p id="brief-error" className="mt-2 text-sm text-red-600">
            {fieldErrors.brief}
          </p>
        )}
      </div>
      {submitError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          {submitError}
        </div>
      )}
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? "Enviando..." : "Analisar briefing"}
      </button>
    </form>
  );
}
