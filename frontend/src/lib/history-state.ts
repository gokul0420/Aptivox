"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

type CloseWatcherCtor = new () => { onclose: (() => void) | null; destroy: () => void };

/**
 * Makes an overlay (sheet, dialog) participate in browser and predictive back:
 * opening pushes a history entry, back closes the overlay instead of leaving the page.
 */
export function useBackDismiss(open: boolean, close: () => void, id: string) {
  const pushed = useRef(false);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) {
      if (pushed.current && window.history.state?.__overlay === id) window.history.back();
      pushed.current = false;
      return;
    }
    const CW = (window as unknown as { CloseWatcher?: CloseWatcherCtor }).CloseWatcher;
    if (CW) {
      const watcher = new CW();
      watcher.onclose = () => closeRef.current();
      return () => watcher.destroy();
    }
    window.history.pushState({ ...window.history.state, __overlay: id }, "");
    pushed.current = true;
    const onPop = () => {
      pushed.current = false;
      closeRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open, id]);
}

/**
 * Expanded tile, filters and similar view state live in the URL so back and forward restore them.
 * Native replaceState keeps useSearchParams in sync without a server round trip.
 */
export function useUrlState(key: string): [string | null, (value: string | null) => void] {
  const params = useSearchParams();
  const pathname = usePathname();
  const value = params.get(key);
  const set = useCallback(
    (next: string | null) => {
      const sp = new URLSearchParams(window.location.search);
      if (next === null) sp.delete(key);
      else sp.set(key, next);
      const qs = sp.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, key],
  );
  return [value, set];
}

/** Persists and restores the scroll offset of an inner scroll container per history entry. */
export function usePersistentScroll<T extends HTMLElement>(id: string) {
  const ref = useRef<T | null>(null);
  const pathname = usePathname();
  const storageKey = `scroll:${pathname}:${id}`;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const saved = sessionStorage.getItem(storageKey);
    if (saved) el.scrollTop = Number(saved);
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => sessionStorage.setItem(storageKey, String(el.scrollTop)));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
    };
  }, [storageKey]);

  return ref;
}
