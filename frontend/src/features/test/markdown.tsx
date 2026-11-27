"use client";

import { Copy, ArrowSquareIn } from "@phosphor-icons/react";
import { Fragment, type ReactNode } from "react";
import { IconButton } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

type Block = { kind: "code"; lang: string; code: string } | { kind: "text"; text: string };

const FENCE = /```([\w+-]*)[ \t]*\n([\s\S]*?)(?:```|$)/g;

export function splitBlocks(src: string): Block[] {
  const out: Block[] = [];
  let last = 0;
  for (const m of src.matchAll(FENCE)) {
    if (m.index! > last) out.push({ kind: "text", text: src.slice(last, m.index) });
    out.push({ kind: "code", lang: m[1] || "", code: m[2].replace(/\n$/, "") });
    last = m.index! + m[0].length;
  }
  if (last < src.length) out.push({ kind: "text", text: src.slice(last) });
  return out;
}

function inline(text: string): ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((p, i) => {
    if (p.startsWith("`") && p.endsWith("`") && p.length > 2)
      return (
        <code key={i} className="rounded-control bg-surface-4 px-1 font-mono text-sm text-fg">
          {p.slice(1, -1)}
        </code>
      );
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4)
      return (
        <strong key={i} className="font-medium text-fg">
          {p.slice(2, -2)}
        </strong>
      );
    return <Fragment key={i}>{p}</Fragment>;
  });
}

function TextBlock({ text }: { text: string }) {
  const paras = text.trim().split(/\n{2,}/);
  return (
    <>
      {paras.map((para, i) => {
        const lines = para.split("\n");
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) {
          const ordered = /^\s*\d+\./.test(lines[0]);
          const Tag = ordered ? "ol" : "ul";
          return (
            <Tag key={i} className={ordered ? "flex list-decimal flex-col gap-1 pl-6" : "flex list-disc flex-col gap-1 pl-6"}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={i} className="whitespace-pre-wrap">
            {inline(para)}
          </p>
        );
      })}
    </>
  );
}

export function CodeBlock({ lang, code, onInsert }: { lang: string; code: string; onInsert?: (code: string) => void }) {
  return (
    <div className="overflow-hidden rounded-control border border-line bg-surface-1">
      <div className="flex h-control items-center gap-1 border-b border-line pl-3 pr-1">
        <span className="font-mono text-xs text-fg-muted">{lang || "code"}</span>
        <span className="flex-1" />
        <IconButton
          size="sm"
          label="Copy code"
          onClick={() => {
            void navigator.clipboard?.writeText(code);
            toast.info("Code copied");
          }}
        >
          <Copy size={14} />
        </IconButton>
        {onInsert ? (
          <IconButton size="sm" label="Replace editor code with this block" onClick={() => onInsert(code)}>
            <ArrowSquareIn size={14} />
          </IconButton>
        ) : null}
      </div>
      <pre className="scroll-area max-h-menu px-3 py-2 font-mono text-sm leading-5 text-fg">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function Markdown({ source, onInsert }: { source: string; onInsert?: (code: string) => void }) {
  return (
    <div className="flex flex-col gap-2 text-base text-fg">
      {splitBlocks(source).map((b, i) =>
        b.kind === "code" ? <CodeBlock key={i} lang={b.lang} code={b.code} onInsert={onInsert} /> : <TextBlock key={i} text={b.text} />,
      )}
    </div>
  );
}
