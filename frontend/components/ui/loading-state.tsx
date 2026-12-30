export function LoadingState({ children }: { children: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">
      {children}
    </div>
  );
}
