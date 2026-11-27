"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";

type Navigate = (href: string, opts?: { replace?: boolean; scroll?: boolean }) => void;

const Ctx = createContext<Navigate | null>(null);

type DocWithVT = Document & {
  startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void> };
};

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Wraps client navigations in document.startViewTransition where supported. */
export function ViewTransitionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const pending = useRef<(() => void) | null>(null);

  useEffect(() => {
    pending.current?.();
    pending.current = null;
  }, [pathname]);

  const navigate = useCallback<Navigate>(
    (href, opts) => {
      const go = () => (opts?.replace ? router.replace(href, { scroll: opts?.scroll }) : router.push(href, { scroll: opts?.scroll }));
      const doc = document as DocWithVT;
      const target = new URL(href, window.location.href).pathname;
      if (!doc.startViewTransition || reducedMotion() || target === window.location.pathname) {
        go();
        return;
      }
      doc.startViewTransition(
        () =>
          new Promise<void>((resolve) => {
            pending.current = resolve;
            go();
            // Never hold the transition open if the route takes long to resolve.
            setTimeout(resolve, 600);
          }),
      );
    },
    [router],
  );

  return <Ctx.Provider value={navigate}>{children}</Ctx.Provider>;
}

export function useTransitionNavigate(): Navigate {
  const nav = useContext(Ctx);
  const router = useRouter();
  return nav ?? ((href, opts) => (opts?.replace ? router.replace(href) : router.push(href)));
}

/** Runs a synchronous state update inside a view transition (used for tile expansion). */
export function withViewTransition(update: () => void) {
  const doc = document as DocWithVT;
  if (!doc.startViewTransition || reducedMotion()) {
    update();
    return;
  }
  doc.startViewTransition(() => {
    flushSync(update);
  });
}
