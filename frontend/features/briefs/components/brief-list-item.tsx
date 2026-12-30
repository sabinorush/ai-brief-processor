import Link from "next/link";
import type { BriefListItem as BriefListItemDto } from "../api/briefs-api";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate } from "@/lib/formatting/format-date";

export function BriefListItem({ brief }: { brief: BriefListItemDto }) {
  return (
    <li>
      <Link
        href={`/briefs/${brief.id}`}
        className="flex flex-col gap-3 p-5 hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0">
          <h2 className="truncate font-semibold text-slate-900">{brief.title}</h2>
          <p className="mt-1 text-sm text-slate-500">Criada em {formatDate(brief.createdAt)}</p>
        </div>
        <StatusBadge status={brief.status} />
      </Link>
    </li>
  );
}
