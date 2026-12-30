import Link from "next/link";
import type { BriefListItem as BriefListItemDto } from "../api/briefs-api";
import { BriefListItem } from "./brief-list-item";

export function BriefList({ briefs }: { briefs: BriefListItemDto[] }) {
  if (briefs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
        <h2 className="text-lg font-semibold">Nenhuma análise por aqui ainda</h2>
        <p className="mt-2 text-slate-600">Envie seu primeiro briefing para começar.</p>
        <Link
          href="/new"
          className="mt-5 inline-block font-semibold text-indigo-600 hover:text-indigo-800"
        >
          Nova análise →
        </Link>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <ul className="divide-y divide-slate-200">
        {briefs.map((brief) => (
          <BriefListItem key={brief.id} brief={brief} />
        ))}
      </ul>
    </div>
  );
}
