"use client";

import { ArrowUp, Lightbulb, LockSimple, WarningCircle, ArrowsInLineVertical } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { ContextMenu } from "@/components/ui/menus";
import { BottomSheet } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Spinner } from "@/components/ui/spinner";
import { Kbd } from "@/components/ui/tile";
import { useConfig } from "@/lib/config";
import { cn } from "@/lib/cn";
import { fmtInt } from "@/lib/format";
import { hotkeyLabel, parseHotkey } from "@/lib/hotkey";
import type { PromptRecord } from "@/types/api";
import { Markdown, splitBlocks } from "./markdown";
import { latestRevision, useRoom } from "./store";
import { countTokens, draftHints, useTokenizerReady, type DraftHint } from "./tokenizer";
import { useChat } from "./use-chat";

function Warnings({ p }: { p: PromptRecord }) {
  if (!p.warnings.length && !p.hints.length) return null;
  return (
    <div className="flex flex-col gap-1">
      {p.warnings.map((w, i) => (
        <p key={i} className="flex items-start gap-2 text-sm text-warn">
          <WarningCircle size={14} className="mt-px shrink-0" />
          <span>{w.message}</span>
        </p>
      ))}
      {p.hints.map((h) => (
        <p key={h} className="flex items-start gap-2 text-sm text-fg-muted">
          <Lightbulb size={14} className="mt-px shrink-0" />
          <span>{h}</span>
        </p>
      ))}
    </div>
  );
}

function HintList({ hints }: { hints: DraftHint[] }) {
  return (
    <ul className="mb-2 flex flex-col gap-1" aria-label="Suggestions before sending">
      {hints.map((h) => (
        <li key={h.kind} className="flex items-start gap-2 text-sm text-warn">
          <Lightbulb size={14} className="mt-px shrink-0" />
          <span>
            {h.text}
            {h.saves ? ` Removing it saves about ${fmtInt(h.saves)} tokens.` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ReducedNote({ before, after }: { before: number; after: number }) {
  return (
    <p className="flex items-center gap-2 border-y border-line py-2 text-sm text-fg-muted">
      <ArrowsInLineVertical size={14} />
      Context reduced: older turns summarized, {fmtInt(before)} to {fmtInt(after)} tokens.
    </p>
  );
}

function Turn({ p, onInsert, onReuse }: { p: PromptRecord; onInsert: (code: string) => void; onReuse: (text: string) => void }) {
  const revisions = useRoom((s) => s.revisions);
  const setView = useRoom((s) => s.setView);
  const rev = p.revision_id ? revisions.find((r) => r.id === p.revision_id) : null;
  const firstCode = splitBlocks(p.assistant_text).find((b) => b.kind === "code");
  return (
    <li className="flex flex-col gap-3">
      {p.summarized ? <ReducedNote before={p.context_tokens_before} after={p.context_tokens_after} /> : null}
      <ContextMenu
        label="Prompt actions"
        items={[
          { label: "Copy prompt", onSelect: () => void navigator.clipboard?.writeText(p.user_text) },
          { label: "Edit as new prompt", onSelect: () => onReuse(p.user_text) },
        ]}
      >
        <div className="flex flex-col gap-2 rounded-card bg-surface-3 px-3 py-2">
          <div className="flex items-center gap-2 text-sm text-fg-muted">
            <span className="font-medium text-fg">You</span>
            <span>Prompt {p.seq}</span>
            <span className="ml-auto num">{fmtInt(p.charged_tokens)} tokens</span>
          </div>
          <p className="whitespace-pre-wrap text-base text-fg">{p.user_text}</p>
          <Warnings p={p} />
        </div>
      </ContextMenu>
      <ContextMenu
        label="Reply actions"
        items={[
          { label: "Copy reply", onSelect: () => void navigator.clipboard?.writeText(p.assistant_text) },
          { label: "Put code in editor", onSelect: () => firstCode?.kind === "code" && onInsert(firstCode.code), disabled: !firstCode },
          { label: "Open revision", onSelect: () => rev && setView(rev.id), disabled: !rev },
        ]}
      >
        <div className="flex flex-col gap-2 px-1">
          <div className="flex items-center gap-2 text-sm text-fg-muted">
            <span className="font-medium text-fg">Assistant</span>
            {rev ? (
              <button type="button" onClick={() => setView(rev.id)} className="tap rounded-control px-1 text-accent transition-tone hover:bg-surface-3 hover:shadow-inset-hi">
                Saved as R{rev.seq}
              </button>
            ) : null}
            <span className="ml-auto num">{fmtInt(p.completion_tokens)} reply tokens</span>
          </div>
          <Markdown source={p.assistant_text || "No reply."} onInsert={onInsert} />
        </div>
      </ContextMenu>
    </li>
  );
}

function Streaming({ onRetry, onDismiss }: { onRetry: () => void; onDismiss: () => void }) {
  const stream = useRoom((s) => s.stream);
  if (!stream) return null;
  return (
    <li className="flex flex-col gap-3" aria-live="polite">
      {stream.reduced ? <ReducedNote before={stream.reduced.before} after={stream.reduced.after} /> : null}
      <div className="flex flex-col gap-2 rounded-card bg-surface-3 px-3 py-2">
        <span className="text-sm font-medium text-fg">You</span>
        <p className="whitespace-pre-wrap text-base text-fg">{stream.userText}</p>
      </div>
      <div className="flex flex-col gap-2 px-1">
        <div className="flex items-center gap-2 text-sm text-fg-muted">
          <span className="font-medium text-fg">Assistant</span>
          {stream.contextAfter ? <span className="ml-auto num">context {fmtInt(stream.contextAfter)} tokens</span> : null}
        </div>
        {stream.text ? <Markdown source={stream.text} /> : !stream.error ? <Spinner size={16} /> : null}
        {stream.error ? (
          <div className="flex flex-col gap-2">
            <p className="flex items-start gap-2 text-sm text-fail">
              <WarningCircle size={14} className="mt-px shrink-0" />
              {stream.error}
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" onClick={onDismiss}>
                Edit prompt
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function ChatPanel({ sessionId, composerRef }: { sessionId: string; composerRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const cfg = useConfig();
  const prompts = useRoom((s) => s.prompts);
  const tokens = useRoom((s) => s.tokens);
  const stream = useRoom((s) => s.stream);
  const draft = useRoom((s) => s.chatDraft);
  const setDraft = useRoom((s) => s.setChatDraft);
  const code = useRoom((s) => s.code);
  const revisions = useRoom((s) => s.revisions);
  const statement = useRoom((s) => s.s?.challenge.statement ?? "");
  const setCode = useRoom((s) => s.setCode);
  const { send, retry, dismiss } = useChat(sessionId);
  const ready = useTokenizerReady();
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const hk = hotkeyLabel(parseHotkey(cfg?.ai_hotkey ?? "Ctrl+Shift+L"));

  const estimate = useMemo(() => {
    if (!tokens) return null;
    const latest = latestRevision(revisions);
    const codeDelta = latest && latest.code !== code ? countTokens(code) - countTokens(latest.code) : 0;
    const draftTokens = countTokens(draft);
    const context = Math.max(0, tokens.next_context_tokens + codeDelta);
    const total = draftTokens + context + tokens.avg_completion;
    return { draftTokens, context, reply: tokens.avg_completion, total, over: total > tokens.remaining };
    // ready is a dependency so counts refresh when the exact tokenizer finishes loading
  }, [tokens, revisions, code, draft, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const hints = useMemo(() => draftHints(draft, statement, code), [draft, statement, code]);
  const wide = useMediaQuery("(min-width: 768px)");
  const [hintsOpen, setHintsOpen] = useState(false);

  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [prompts.length, stream?.text, stream?.error]);

  const locked = Boolean(tokens?.locked);
  const busy = Boolean(stream);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(draft);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={listRef}
        className="scroll-area flex-1 px-4 py-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {prompts.length === 0 && !stream ? (
          <div className="flex max-w-prose flex-col gap-2 py-8">
            <p className="text-md font-medium text-fg">Ask the assistant for help</p>
            <p className="text-base text-fg-muted">
              The problem, constraints and your current code are already in context. Say what you want, the approach, and the edge cases that matter.
              Clear, specific prompts score higher and use fewer tokens.
            </p>
            <p className="text-sm text-fg-muted">
              Focus this box with <Kbd>{hk}</Kbd>
            </p>
          </div>
        ) : null}
        <ol className="flex flex-col gap-6">
          {prompts.map((p) => (
            <Turn key={p.id} p={p} onInsert={setCode} onReuse={(t) => { setDraft(t); composerRef.current?.focus(); }} />
          ))}
          <Streaming onRetry={retry} onDismiss={dismiss} />
        </ol>
      </div>

      <div className="shrink-0 border-t border-line px-4 pb-4 pt-3">
        {locked ? (
          <p className="flex items-start gap-2 rounded-control bg-fail-soft px-3 py-2 text-sm text-fg">
            <LockSimple size={16} className="mt-px shrink-0 text-fail" />
            Token budget used up. The assistant is locked. You can still edit code, run tests and submit.
          </p>
        ) : (
          <>
            {hints.length ? (
              wide ? (
                <HintList hints={hints} />
              ) : (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setHintsOpen(true)}
                  className="tap mb-2 inline-flex h-control items-center gap-2 rounded-control px-2 text-sm text-warn transition-tone hover:bg-surface-3 hover:shadow-inset-hi"
                >
                  <Lightbulb size={14} aria-hidden />
                  {hints.length === 1 ? "1 suggestion before sending" : `${hints.length} suggestions before sending`}
                </button>
              )
            ) : null}
            {!wide ? (
              <BottomSheet
                open={hintsOpen && hints.length > 0}
                onOpenChange={setHintsOpen}
                title="Suggestions before sending"
                description="These make the prompt clearer or cheaper. Sending without them is allowed."
                id="draft-hints"
              >
                <HintList hints={hints} />
              </BottomSheet>
            ) : null}
            <div className="flex items-end gap-2">
              <label htmlFor="composer" className="sr-only">
                Prompt for the assistant
              </label>
              <textarea
                id="composer"
                ref={composerRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onKey}
                rows={Math.min(8, Math.max(2, draft.split("\n").length))}
                maxLength={8000}
                placeholder="Describe what you need. Enter sends, Shift+Enter adds a line."
                className="scroll-area flex-1 resize-none rounded-control border border-line bg-surface-1 px-3 py-2 text-base text-fg placeholder:text-fg-faint transition-tone hover:border-line-strong focus:border-accent focus:outline-none"
              />
              <IconButton label="Send prompt" variant="primary" onClick={() => send(draft)} disabled={busy || !draft.trim()}>
                <ArrowUp size={18} weight="bold" />
              </IconButton>
            </div>
            {estimate ? (
              <p className={cn("mt-2 text-sm num", estimate.over ? "text-fail" : "text-fg-muted")} aria-live="polite">
                {draft.trim()
                  ? `About ${fmtInt(estimate.total)} tokens: prompt ${fmtInt(estimate.draftTokens)}, context ${fmtInt(estimate.context)}, reply ${fmtInt(estimate.reply)}.`
                  : `Context for the next prompt: ${fmtInt(estimate.context)} tokens.`}
                {estimate.over && draft.trim() ? " This may exceed your remaining budget." : ""}
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
