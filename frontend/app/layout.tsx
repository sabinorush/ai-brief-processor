import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Brief Processor",
  description: "AI-powered brief analysis",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen bg-slate-50 text-slate-950 antialiased">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
            <Link href="/" className="text-lg font-bold tracking-tight text-slate-900">
              AI Brief Processor
            </Link>
            <nav
              className="flex items-center gap-4 text-sm font-medium"
              aria-label="Navegação principal"
            >
              <Link href="/" className="text-slate-600 hover:text-slate-950">
                Análises
              </Link>
              <Link
                href="/new"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700"
              >
                Nova análise
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
