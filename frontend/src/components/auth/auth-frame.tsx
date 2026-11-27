import type { ReactNode } from "react";
import { Brand } from "@/components/shell/brand";

/** Shared frame for login, verify, register and onboarding. */
export function AuthFrame({ title, lead, children, footer }: { title: string; lead?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col pt-safe px-safe">
      <header className="flex h-nav items-center px-6">
        <Brand />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pb-16 pt-12 sm:items-center sm:pt-0">
        <div className="w-full max-w-form">
          <div className="tile px-6 py-8">
            <h1 className="text-2xl">{title}</h1>
            {lead ? <div className="mt-2 text-base text-fg-muted">{lead}</div> : null}
            <div className="mt-6">{children}</div>
          </div>
          {footer ? <div className="mt-4 px-2 text-base text-fg-muted">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
}

export function Notice({ tone, children }: { tone: "info" | "error" | "success"; children: ReactNode }) {
  const bar = tone === "error" ? "bg-fail" : tone === "success" ? "bg-pass" : "bg-fg-muted";
  return (
    <div role={tone === "error" ? "alert" : "status"} className="mb-4 flex gap-3 rounded-control border border-line bg-surface-3 px-3 py-2 text-base text-fg">
      <span aria-hidden className={`mt-1 h-3 w-px shrink-0 ${bar}`} />
      <div className="flex-1">{children}</div>
    </div>
  );
}
