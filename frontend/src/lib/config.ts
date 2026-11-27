"use client";

import { useSyncExternalStore } from "react";
import type { PublicConfig } from "@/types/config";

function read(): PublicConfig | null {
  if (typeof window === "undefined") return null;
  return window.__APP_CONFIG__ ?? null;
}

const subscribe = () => () => {};

/** Runtime config injected by /runtime-config.js before hydration. Null during SSR. */
export function useConfig(): PublicConfig | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export function getConfig(): PublicConfig {
  const cfg = read();
  if (!cfg) throw new Error("Runtime configuration is not loaded. Check that the backend is reachable.");
  return cfg;
}

export function tryGetConfig(): PublicConfig | null {
  return read();
}
