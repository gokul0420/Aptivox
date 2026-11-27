"use client";

import { getAccessToken } from "@/lib/supabase/browser";

export class ApiError extends Error {
  status: number;
  code: string;
  detail: unknown;
  constructor(status: number, code: string, message: string, detail?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiOptions {
  method?: Method;
  body?: unknown;
  /** Reuse the same key when retrying so the server never runs the action twice. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  auth?: boolean;
  retries?: number;
  /** While the browser is offline, wait for the connection and retry with the same key instead of failing. */
  waitForOnline?: boolean;
}

const MUTATING: Method[] = ["POST", "PUT", "PATCH", "DELETE"];

async function buildHeaders(opts: ApiOptions, method: Method, key: string | undefined): Promise<Headers> {
  const headers = new Headers({ Accept: "application/json" });
  if (opts.body !== undefined) headers.set("Content-Type", "application/json");
  if (opts.auth !== false) {
    const token = await getAccessToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  if (MUTATING.includes(method) && key) headers.set("Idempotency-Key", key);
  return headers;
}

export async function toError(res: Response): Promise<ApiError> {
  let payload: { detail?: unknown; code?: string; message?: string } = {};
  try {
    payload = await res.json();
  } catch {
    /* body was not JSON */
  }
  const detail = payload.detail as { code?: string; message?: string } | string | undefined;
  const code = (typeof detail === "object" && detail?.code) || payload.code || `http_${res.status}`;
  const message =
    (typeof detail === "object" && detail?.message) ||
    (typeof detail === "string" ? detail : undefined) ||
    payload.message ||
    "Something went wrong. Try again.";
  return new ApiError(res.status, code, message, payload.detail);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

function onceOnline(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!isOffline()) return resolve();
    const done = () => {
      window.removeEventListener("online", done);
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const abort = () => {
      window.removeEventListener("online", done);
      reject(new DOMException("Aborted", "AbortError"));
    };
    window.addEventListener("online", done);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/** Fetch wrapper for the same-origin API proxy. Mutations always carry an Idempotency-Key. */
export async function apiRaw(path: string, opts: ApiOptions = {}): Promise<Response> {
  const method = opts.method ?? "GET";
  const key = MUTATING.includes(method) ? opts.idempotencyKey ?? newIdempotencyKey() : undefined;
  const retries = opts.retries ?? (method === "GET" ? 2 : 3);
  let attempt = 0;
  for (;;) {
    try {
      const res = await fetch(`/api${path}`, {
        method,
        headers: await buildHeaders(opts, method, key),
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: opts.signal,
        cache: "no-store",
      });
      // 409 with code request_in_progress means the first attempt is still running on the server.
      const retryable = res.status >= 500 || res.status === 429 || res.status === 425;
      const inProgress = res.status === 409 && res.headers.get("x-idempotency-status") === "in_progress";
      if ((retryable || inProgress) && attempt < retries) {
        attempt++;
        await sleep(400 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw await toError(res);
      return res;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if ((err as Error).name === "AbortError") throw err;
      if (opts.waitForOnline && isOffline()) {
        await onceOnline(opts.signal);
        continue;
      }
      if (attempt >= retries) throw new ApiError(0, "network", "The server could not be reached. Check your connection and try again.");
      attempt++;
      await sleep(400 * 2 ** attempt);
    }
  }
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const res = await apiRaw(path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
