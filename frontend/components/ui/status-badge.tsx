import type { BriefStatus } from "@/features/briefs/api/briefs-api";

const styles: Record<BriefStatus, { label: string; className: string }> = {
  PENDING: { label: "Pendente", className: "bg-slate-100 text-slate-700 ring-slate-200" },
  PROCESSING: { label: "Processando", className: "bg-blue-50 text-blue-700 ring-blue-200" },
  COMPLETED: { label: "Concluída", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  FAILED: { label: "Falhou", className: "bg-red-50 text-red-700 ring-red-200" },
};

export function StatusBadge({ status }: { status: BriefStatus }) {
  const style = styles[status as keyof typeof styles];
  return (
    <span
      className={`w-fit rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${style.className}`}
    >
      {style.label}
    </span>
  );
}
