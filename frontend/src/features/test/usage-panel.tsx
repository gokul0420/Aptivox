"use client";

import { WarningCircle } from "@phosphor-icons/react";
import { fmtInt } from "@/lib/format";
import { Sparkline, TokenMeter } from "./token-meter";
import { useRoom } from "./store";

export function UsagePanel() {
  const tokens = useRoom((s) => s.tokens);
  const prompts = useRoom((s) => s.prompts);
  if (!tokens) return null;
  const saved = prompts.reduce((acc, p) => acc + Math.max(0, p.context_tokens_before - p.context_tokens_after), 0);
  const cached = prompts.reduce((acc, p) => acc + p.cached_tokens, 0);
  const warnings = prompts.flatMap((p) => p.warnings.map((w) => ({ seq: p.seq, ...w })));
  return (
    <div className="scroll-area flex h-full flex-col gap-6 px-4 py-4">
      <TokenMeter tokens={tokens} prompts={prompts} pending={0} />
      <section className="flex flex-col gap-2">
        <h3 className="label">Tokens per prompt</h3>
        <Sparkline prompts={prompts} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="label">Context reductions</h3>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-fg-muted">Saved by trimming context</dt>
            <dd className="num text-md text-fg">{fmtInt(saved)}</dd>
          </div>
          <div>
            <dt className="text-fg-muted">Cached system instruction</dt>
            <dd className="num text-md text-fg">{fmtInt(cached)}</dd>
          </div>
        </dl>
        <p className="text-sm text-fg-muted">
          The problem statement is sent once as a cached instruction, older turns are summarized, and only your latest code is sent.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="label">Per prompt</h3>
        {prompts.length === 0 ? (
          <p className="text-sm text-fg-muted">No prompts yet.</p>
        ) : (
          <table className="w-full border-collapse text-left text-sm" aria-label="Tokens per prompt">
            <thead>
              <tr className="text-fg-muted">
                <th scope="col" className="h-row border-b border-line pr-3 font-medium">Prompt</th>
                <th scope="col" className="h-row border-b border-line pr-3 text-right font-medium">Charged</th>
                <th scope="col" className="h-row border-b border-line pr-3 text-right font-medium">Context</th>
                <th scope="col" className="h-row border-b border-line text-right font-medium">Reply</th>
              </tr>
            </thead>
            <tbody>
              {prompts.map((p) => (
                <tr key={p.id}>
                  <td className="h-row border-b border-line pr-3 text-fg">{p.seq}</td>
                  <td className="num h-row border-b border-line pr-3 text-right text-fg">{fmtInt(p.charged_tokens)}</td>
                  <td className="num h-row border-b border-line pr-3 text-right text-fg-muted">
                    {fmtInt(p.context_tokens_after)}
                  </td>
                  <td className="num h-row border-b border-line text-right text-fg-muted">{fmtInt(p.completion_tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {warnings.length ? (
        <section className="flex flex-col gap-2">
          <h3 className="label">Warnings</h3>
          <ul className="flex flex-col gap-2">
            {warnings.map((w, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-warn">
                <WarningCircle size={14} className="mt-px shrink-0" />
                <span>
                  Prompt {w.seq}: {w.message}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
