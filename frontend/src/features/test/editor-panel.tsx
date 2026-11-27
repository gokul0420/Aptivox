"use client";

import Editor, { DiffEditor, type Monaco, type OnMount } from "@monaco-editor/react";
import { ArrowCounterClockwise, Columns, Play } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { ContextMenu } from "@/components/ui/menus";
import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status";
import { Kbd } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/hotkey";
import type { Revision } from "@/types/api";
import { latestRevision, useRoom } from "./store";

const SOURCE_LABEL: Record<Revision["source"], string> = {
  starter: "Starter",
  ai: "AI",
  manual: "Edit",
  bug: "Bug",
  submit: "Submitted",
};

function defineTheme(monaco: Monaco) {
  monaco.editor.defineTheme("assess", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "9397A0" },
      { token: "keyword", foreground: "C3EA90" },
      { token: "string", foreground: "F0B44C" },
      { token: "number", foreground: "9CC9F5" },
    ],
    colors: {
      "editor.background": "#111216",
      "editor.foreground": "#EDEEF0",
      "editorGutter.background": "#111216",
      "editor.lineHighlightBackground": "#16181D",
      "editor.lineHighlightBorder": "#16181D",
      "editorLineNumber.foreground": "#9397A0",
      "editorLineNumber.activeForeground": "#EDEEF0",
      "editorCursor.foreground": "#B5E27A",
      "editor.selectionBackground": "#2B2F37",
      "editor.inactiveSelectionBackground": "#23262D",
      "editorIndentGuide.background1": "#1C1E24",
      "editorWidget.background": "#16181D",
      "editorWidget.border": "#2B2F37",
      "diffEditor.insertedTextBackground": "#4CC38A26",
      "diffEditor.removedTextBackground": "#F2666B26",
      "scrollbarSlider.background": "#2B2F3780",
    },
  });
}

const OPTIONS = {
  fontFamily: "var(--font-geist-mono), ui-monospace, SFMono-Regular, monospace",
  fontSize: 13,
  lineHeight: 20,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  padding: { top: 8, bottom: 8 },
  renderLineHighlight: "line" as const,
  smoothScrolling: true,
  bracketPairColorization: { enabled: true },
  fixedOverflowWidgets: true,
  accessibilitySupport: "auto" as const,
};

export function EditorPanel({ onRun, onSaveNow }: { onRun: () => void; onSaveNow: () => void }) {
  const s = useRoom((st) => st.s);
  const code = useRoom((st) => st.code);
  const setCode = useRoom((st) => st.setCode);
  const revisions = useRoom((st) => st.revisions);
  const viewId = useRoom((st) => st.viewRevisionId);
  const setView = useRoom((st) => st.setView);
  const diff = useRoom((st) => st.diff);
  const setDiff = useRoom((st) => st.setDiff);
  const running = useRoom((st) => st.running);
  const phase = useRoom((st) => st.phase);
  const runRef = useRef(onRun);
  const saveRef = useRef(onSaveNow);
  runRef.current = onRun;
  saveRef.current = onSaveNow;

  const language = s?.language ?? "python";
  const viewing = viewId ? revisions.find((r) => r.id === viewId) ?? null : null;
  const compareBase = viewing ?? latestRevision(revisions);
  const closed = phase === "scoring" || phase === "completed";

  const onMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
    editor.focus();
  };

  useEffect(() => {
    if (viewId && !revisions.some((r) => r.id === viewId)) setView(null);
  }, [viewId, revisions, setView]);

  const restore = (r: Revision) => {
    setCode(r.code);
    setView(null);
    toast.info(`R${r.seq} restored into the editor`);
  };

  const mod = typeof window !== "undefined" && isMac() ? "Cmd" : "Ctrl";

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-1">
      <div className="flex h-tap shrink-0 items-center gap-2 border-b border-line pl-2 pr-3">
        <div role="tablist" aria-label="Code revisions" className="scroll-area flex min-w-0 flex-1 items-center gap-1 overflow-y-hidden">
          <button
            role="tab"
            aria-selected={viewId === null}
            onClick={() => setView(null)}
            className={cn(
              "tap h-control shrink-0 rounded-control px-2 text-sm transition-tone hover:bg-surface-3 hover:shadow-inset-hi",
              viewId === null ? "bg-surface-4 text-fg" : "text-fg-muted",
            )}
          >
            Working copy
          </button>
          {[...revisions].reverse().map((r) => (
            <ContextMenu
              key={r.id}
              label={`Revision ${r.seq} actions`}
              items={[
                { label: "Restore into editor", onSelect: () => restore(r), disabled: closed },
                { label: "Compare with working copy", onSelect: () => { setView(r.id); setDiff(true); } },
                { label: "Copy code", onSelect: () => void navigator.clipboard?.writeText(r.code) },
              ]}
            >
              <button
                role="tab"
                aria-selected={viewId === r.id}
                onClick={() => setView(r.id)}
                title={`${SOURCE_LABEL[r.source]} revision ${r.seq}`}
                className={cn(
                  "tap inline-flex h-control shrink-0 items-center gap-1 rounded-control px-2 text-sm transition-tone hover:bg-surface-3 hover:shadow-inset-hi",
                  viewId === r.id ? "bg-surface-4 text-fg" : "text-fg-muted",
                )}
              >
                {r.source === "bug" ? <StatusDot tone="fail" /> : null}
                <span className="num">R{r.seq}</span>
                <span className="text-xs text-fg-muted">{SOURCE_LABEL[r.source]}</span>
              </button>
            </ContextMenu>
          ))}
        </div>
        <IconButton
          size="sm"
          label={diff ? "Hide diff" : "Show diff against the selected revision"}
          aria-pressed={diff}
          onClick={() => setDiff(!diff)}
          className={diff ? "bg-surface-4 text-fg" : undefined}
        >
          <Columns size={16} />
        </IconButton>
        {viewing && !closed ? (
          <Button size="sm" variant="secondary" icon={<ArrowCounterClockwise size={14} />} onClick={() => restore(viewing)}>
            Restore R{viewing.seq}
          </Button>
        ) : null}
        <Button size="sm" variant="primary" icon={running ? <Spinner size={14} /> : <Play size={14} weight="fill" />} onClick={onRun} disabled={running || closed}>
          Run tests
        </Button>
        <span className="hidden text-xs text-fg-muted lg:inline-flex lg:items-center lg:gap-1">
          <Kbd>{mod}</Kbd>
          <Kbd>Enter</Kbd>
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        {diff && compareBase ? (
          <DiffEditor
            beforeMount={defineTheme}
            theme="assess"
            language={language}
            original={compareBase.code}
            modified={code}
            options={{ ...OPTIONS, readOnly: true, renderSideBySide: true, originalEditable: false }}
          />
        ) : viewing ? (
          <Editor
            key={`rev-${viewing.id}`}
            beforeMount={defineTheme}
            theme="assess"
            language={language}
            value={viewing.code}
            options={{ ...OPTIONS, readOnly: true, ariaLabel: `Revision ${viewing.seq}, read only` }}
          />
        ) : (
          <Editor
            key="working"
            beforeMount={defineTheme}
            onMount={onMount}
            theme="assess"
            language={language}
            value={code}
            onChange={(v) => setCode(v ?? "")}
            loading={<Spinner size={16} />}
            options={{ ...OPTIONS, readOnly: closed, tabSize: language === "python" ? 4 : 2, ariaLabel: "Code editor" }}
          />
        )}
      </div>
    </div>
  );
}
