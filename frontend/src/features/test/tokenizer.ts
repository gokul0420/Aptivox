"use client";

import { useEffect, useState } from "react";

type Encode = (text: string) => number[];
let encoder: Encode | null = null;
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  loading ??= import("gpt-tokenizer").then((m) => {
    encoder = m.encode;
  });
  return loading;
}

/** Counts tokens with the o200k encoding once loaded, and a 4 characters per token estimate before that. */
export function countTokens(text: string): number {
  if (!text) return 0;
  if (encoder) return encoder(text).length;
  return Math.ceil(text.length / 4);
}

export function useTokenizerReady(): boolean {
  const [ready, setReady] = useState(encoder !== null);
  useEffect(() => {
    if (!ready) void load().then(() => setReady(true));
  }, [ready]);
  return ready;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export interface DraftHint {
  kind: "statement" | "code" | "questions" | "vague";
  text: string;
  saves?: number;
}

/** Checks a draft before it is sent so the candidate can fix it without spending tokens. */
export function draftHints(draft: string, statement: string, code: string): DraftHint[] {
  const out: DraftHint[] = [];
  const d = norm(draft);
  if (!d) return out;
  const sentences = statement.split(/(?<=[.!?])\s+/).map(norm).filter((s) => s.length >= 40);
  const restated = sentences.filter((s) => d.includes(s));
  if (restated.length) {
    out.push({ kind: "statement", text: "Problem statement is already in context.", saves: countTokens(restated.join(" ")) });
  }
  const lines = code
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 8);
  if (lines.length >= 3) {
    const pasted = lines.filter((l) => draft.includes(l));
    if (pasted.length / lines.length >= 0.5) {
      out.push({ kind: "code", text: "Reference the previous code instead of pasting it. The current code is sent with every prompt.", saves: countTokens(pasted.join("\n")) });
    }
  }
  if ((draft.match(/\?/g) ?? []).length >= 3) out.push({ kind: "questions", text: "Ask one specific question per prompt." });
  if (d.split(" ").length < 4) out.push({ kind: "vague", text: "Say what you expect: the input, the output, or the failing test." });
  return out;
}
