"use client";

import { usePersistentScroll } from "@/lib/history-state";
import { Markdown } from "./markdown";
import { useRoom } from "./store";

export function ProblemPanel() {
  const ch = useRoom((s) => s.s?.challenge);
  const ref = usePersistentScroll<HTMLDivElement>("problem");
  if (!ch) return null;
  return (
    <div ref={ref} className="scroll-area h-full px-4 py-4">
      <article className="flex max-w-prose flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h2 className="text-xl font-medium text-fg">{ch.title}</h2>
          <p className="text-sm capitalize text-fg-muted">{ch.difficulty}</p>
        </header>
        <Markdown source={ch.statement} />
        <section className="flex flex-col gap-2">
          <h3 className="label">Constraints</h3>
          <ul className="flex list-disc flex-col gap-1 pl-6 text-base text-fg">
            {ch.constraints.map((c) => (
              <li key={c} className="font-mono text-sm">
                {c}
              </li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-3">
          <h3 className="label">Examples</h3>
          {ch.samples.map((s, i) => (
            <div key={i} className="flex flex-col gap-1 rounded-control bg-surface-3 px-3 py-2 font-mono text-sm">
              <span className="text-fg-muted">Input</span>
              <span className="text-fg">{s.input}</span>
              <span className="mt-1 text-fg-muted">Output</span>
              <span className="text-fg">{s.output}</span>
              {s.explanation ? <span className="mt-1 font-sans text-fg-muted">{s.explanation}</span> : null}
            </div>
          ))}
        </section>
        <p className="text-sm text-fg-muted">
          The assistant already knows this problem. You do not need to paste it into your prompts.
        </p>
      </article>
    </div>
  );
}
