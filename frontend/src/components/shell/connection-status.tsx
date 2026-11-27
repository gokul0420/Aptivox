"use client";

import { WifiSlash } from "@phosphor-icons/react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "@/components/ui/toast";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

/** Floating notice while the browser is offline. Queued test data is sent by its own hooks on reconnect. */
export function ConnectionStatus() {
  const online = useOnline();
  const was = useRef(online);
  useEffect(() => {
    if (!was.current && online) toast.success("Back online");
    was.current = online;
  }, [online]);
  if (online) return null;
  return (
    <div role="status" className="floating-layer fixed bottom-safe-4 left-safe-4 z-toast flex max-w-form items-center gap-2 rounded-card px-3 py-2 text-base text-fg">
      <WifiSlash size={16} aria-hidden className="shrink-0 text-warn" />
      You are offline. Changes reach the server after you reconnect.
    </div>
  );
}
