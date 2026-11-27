"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ViewTransitionProvider } from "@/lib/view-transition";
import { useConfig } from "@/lib/config";
import { CommandMenu } from "./command-menu";
import { ConnectionStatus } from "./connection-status";

function ConfigGuard({ children }: { children: ReactNode }) {
  const cfg = useConfig();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (mounted && !cfg) {
    return (
      <div role="alert" className="mx-auto flex min-h-dvh max-w-form flex-col justify-center gap-2 px-6">
        <h1 className="text-xl">Service unavailable</h1>
        <p className="text-base text-fg-muted">The app could not load its configuration from the API. Check that the backend is running, then reload.</p>
      </div>
    );
  }
  return <>{children}</>;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { refetchOnWindowFocus: false, retry: 1 },
          mutations: { retry: 0 },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <TooltipProvider>
          <ViewTransitionProvider>
            <ConfigGuard>
              {children}
              <CommandMenu />
            </ConfigGuard>
            <Toaster />
            <ConnectionStatus />
          </ViewTransitionProvider>
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
