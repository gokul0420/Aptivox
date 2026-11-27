"use client";

import {
  BookOpenText,
  ChatCircleText,
  Gauge,
  Keyboard,
  ListChecks,
  PaperPlaneTilt,
  CloudCheck,
  CloudSlash,
  CircleNotch,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Brand } from "@/components/shell/brand";
import { useRegisterCommands } from "@/components/shell/commands";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { ApiError, api, newIdempotencyKey } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { cn } from "@/lib/cn";
import { fmtDateTime, fmtInt } from "@/lib/format";
import { hotkeyLabel, matchesHotkey, parseHotkey } from "@/lib/hotkey";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { MutationInfo, Phase, Revision, SessionState, TestRun, TokenState } from "@/types/api";
import { ChatPanel } from "./chat-panel";
import { BugNotice, SubmitDialog } from "./dialogs";
import { EditorPanel } from "./editor-panel";
import { installEventFlush, logEvent } from "./events";
import { IconRail, type RailItem } from "./icon-rail";
import { IdleWatch } from "./idle-watch";
import { ProblemPanel } from "./problem-panel";
import { SplitPane } from "./split-pane";
import { latestRevision, useRoom, type LeftView } from "./store";
import { TestsPanel } from "./tests-panel";
import { Timer } from "./timer";
import { SegmentBar } from "./token-meter";
import { readLocalDraft, useAutosave } from "./use-autosave";
import { UsagePanel } from "./usage-panel";

interface RunResponse {
  run: TestRun;
  phase: Phase;
  mutation: MutationInfo | null;
  tokens: TokenState | null;
  revision: Revision | null;
}

/** Picks the code to resume with: the newest of the local draft, the server draft and the latest revision. */
function resumeCode(s: SessionState): { code: string; chat: string } {
  const latest = latestRevision(s.revisions);
  const local = readLocalDraft(s.id);
  const server = s.draft;
  const newest = [local, server]
    .filter((d): d is NonNullable<typeof d> => Boolean(d?.code))
    .sort((a, b) => (b.saved_at ?? "").localeCompare(a.saved_at ?? ""))[0];
  // A draft older than the latest revision (for example the injected bug) is stale.
  const usable = newest && latest && newest.saved_at && newest.saved_at > latest.created_at ? newest : null;
  return { code: usable?.code ?? latest?.code ?? "", chat: usable?.chat_draft ?? newest?.chat_draft ?? "" };
}

function SaveIndicator() {
  const save = useRoom((s) => s.save);
  if (save.status === "offline")
    return (
      <span className="inline-flex items-center gap-1 text-sm text-warn" role="status">
        <CloudSlash size={16} /> Offline, saved on this device
      </span>
    );
  if (save.status === "saving")
    return (
      <span className="inline-flex items-center gap-1 text-sm text-fg-muted" role="status">
        <CircleNotch size={16} className="spinner" /> Saving
      </span>
    );
  if (save.at)
    return (
      <span className="hidden items-center gap-1 text-sm text-fg-muted lg:inline-flex" role="status">
        <CloudCheck size={16} /> Saved {fmtDateTime(save.at).split(", ").pop()}
      </span>
    );
  return null;
}

export function TestRoom({
  initial,
  proctorSlot,
  railFooter,
  onPhaseChange,
}: {
  initial: SessionState;
  proctorSlot?: React.ReactNode;
  railFooter?: React.ReactNode;
  onPhaseChange?: (phase: Phase) => void;
}) {
  const sessionId = initial.id;
  const cfg = useConfig();
  const router = useRouter();
  const wide = useMediaQuery("(min-width: 768px)");
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [ready, setReady] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bugOpen, setBugOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [mobileView, setMobileView] = useState<"left" | "code" | "tests">("left");
  const submitKey = useRef(newIdempotencyKey());

  const phase = useRoom((s) => s.phase);
  const tokens = useRoom((s) => s.tokens);
  const leftView = useRoom((s) => s.leftView);
  const setLeftView = useRoom((s) => s.setLeftView);
  const bug = useRoom((s) => s.bug);
  const title = initial.challenge.title;

  useEffect(() => {
    const { code, chat } = resumeCode(initial);
    useRoom.getState().init(initial, code, chat);
    setReady(true);
    if (initial.phase === "debug" && !localStorage.getItem(`bug-seen:${sessionId}`)) setBugOpen(true);
  }, [initial, sessionId]);

  useEffect(() => installEventFlush(sessionId), [sessionId]);
  useEffect(() => {
    if (ready) onPhaseChange?.(phase);
  }, [ready, phase, onPhaseChange]);

  const active = ready && (phase === "coding" || phase === "debug");
  const { flush } = useAutosave(sessionId, active);

  const focusComposer = useCallback(() => {
    setLeftView("chat");
    setMobileView("left");
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }, [setLeftView]);

  // AI_HOTKEY is captured before Monaco sees it, because Monaco binds Ctrl+Shift+L to "select all occurrences".
  const hotkey = useMemo(() => parseHotkey(cfg?.ai_hotkey ?? "Ctrl+Shift+L"), [cfg?.ai_hotkey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesHotkey(e, hotkey)) {
        e.preventDefault();
        e.stopPropagation();
        focusComposer();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [hotkey, focusComposer]);

  const runTests = useCallback(async () => {
    const st = useRoom.getState();
    if (st.running || !(st.phase === "coding" || st.phase === "debug")) return;
    st.setRunning(true);
    try {
      const res = await api<RunResponse>(`/sessions/${sessionId}/run`, { method: "POST", body: { code: st.code }, retries: 1 });
      st.applyRun(res.run, res.tokens, res.phase, res.mutation, res.revision);
      if (res.mutation) {
        localStorage.removeItem(`bug-seen:${sessionId}`);
        setBugOpen(true);
      } else if (res.run.passed === res.run.total) {
        toast.success("All public tests passed", res.phase === "debug" ? "The bug is fixed. Submit when you are ready." : undefined);
      }
    } catch (err) {
      toast.error("Tests did not run", err instanceof ApiError ? err.message : undefined);
    } finally {
      useRoom.getState().setRunning(false);
    }
  }, [sessionId]);

  const submit = useCallback(
    async (auto = false) => {
      setSubmitting(true);
      if (!navigator.onLine) {
        toast.info(
          "Waiting for the connection",
          "Your test is submitted as soon as you are back online. If time runs out first, your last autosaved code is submitted for you.",
        );
      }
      try {
        await flush();
        await api(`/sessions/${sessionId}/submit`, {
          method: "POST",
          body: { code: useRoom.getState().code, auto },
          idempotencyKey: submitKey.current,
          retries: 4,
          waitForOnline: true,
        });
        localStorage.removeItem(`draft:${sessionId}`);
        useRoom.getState().setPhase("scoring");
        router.replace(`/candidate/report/${sessionId}`);
      } catch (err) {
        setSubmitting(false);
        if (err instanceof ApiError && err.code === "session_closed") {
          router.replace(`/candidate/report/${sessionId}`);
          return;
        }
        toast.error("Submission failed", err instanceof ApiError ? err.message : "Check your connection and try again.");
      }
    },
    [flush, router, sessionId],
  );

  const onExpire = useCallback(() => {
    toast.info("Time is up", "Your latest code is being submitted.");
    void submit(true);
  }, [submit]);

  const show = useCallback(
    (v: LeftView) => {
      setLeftView(v);
      setMobileView("left");
    },
    [setLeftView],
  );

  const hk = hotkeyLabel(hotkey);
  useRegisterCommands("test-room", [
    { id: "focus-ai", group: "Test", label: "Ask the assistant", shortcut: hk, run: focusComposer },
    { id: "run-tests", group: "Test", label: "Run public tests", shortcut: "Ctrl+Enter", run: () => void runTests() },
    { id: "show-problem", group: "Test", label: "Show the problem", run: () => show("problem") },
    { id: "show-usage", group: "Test", label: "Show token usage", run: () => show("usage") },
    { id: "submit", group: "Test", label: "Submit test", run: () => setSubmitOpen(true) },
  ]);

  const rail: RailItem[] = [
    { id: "problem", label: "Problem", icon: BookOpenText, onSelect: () => show("problem"), active: leftView === "problem" },
    { id: "chat", label: "Assistant", icon: ChatCircleText, onSelect: focusComposer, active: leftView === "chat", shortcut: hk },
    { id: "usage", label: "Token usage", icon: Gauge, onSelect: () => show("usage"), active: leftView === "usage" },
    {
      id: "tests",
      label: "Run tests",
      icon: ListChecks,
      onSelect: () => {
        setMobileView("tests");
        void runTests();
      },
    },
    { id: "keys", label: "Shortcuts", icon: Keyboard, onSelect: () => setKeysOpen(true) },
  ];

  if (!ready || !tokens) return null;

  const left = leftView === "problem" ? <ProblemPanel /> : leftView === "usage" ? <UsagePanel /> : <ChatPanel sessionId={sessionId} composerRef={composerRef} />;
  const leftTitle = leftView === "problem" ? "Problem" : leftView === "usage" ? "Token usage" : "Assistant";
  const usedPct = tokens.budget ? (tokens.used / tokens.budget) * 100 : 0;

  const rightPane = (
    <SplitPane
      id="editor-tests"
      orientation="vertical"
      defaultPercent={cfg?.split.editor_default_height_percent ?? 65}
      maxPercent={cfg?.split.max_percent ?? 80}
      first={<EditorPanel onRun={() => void runTests()} onSaveNow={() => void flush()} />}
      second={<TestsPanel />}
      firstLabel="Editor"
      secondLabel="Tests"
    />
  );

  return (
    <div className="flex h-dvh flex-col bg-bg">
      {phase === "debug" ? <div className="h-bar shrink-0 bg-fail" role="presentation" /> : null}
      <header className="box-content flex h-nav shrink-0 items-center gap-3 border-b border-line bg-surface-1 pl-safe-4 pr-safe-4 pt-safe">
        <Brand compact />
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-md font-medium text-fg">{title}</h1>
          <span className={cn("hidden text-sm sm:inline", phase === "debug" ? "text-fail" : "text-fg-muted")}>
            {phase === "debug" ? "Debug stage" : phase === "coding" ? "Coding stage" : "Submitted"}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-4">
          <SaveIndicator />
          {proctorSlot}
          <button
            type="button"
            onClick={() => show("usage")}
            className="tap hidden items-center gap-2 rounded-control px-2 py-1 transition-tone hover:bg-surface-3 hover:shadow-inset-hi sm:inline-flex"
            aria-label={`Tokens: ${fmtInt(tokens.used)} of ${fmtInt(tokens.budget)} used. Open token usage.`}
          >
            <SegmentBar used={tokens.used} budget={tokens.budget} compact />
            <span className={cn("num text-sm", usedPct >= (cfg?.token.red_percent ?? 90) ? "text-fail" : usedPct >= (cfg?.token.amber_percent ?? 70) ? "text-warn" : "text-fg-muted")}>
              {fmtInt(tokens.remaining)} left
            </span>
          </button>
          <Timer onExpire={onExpire} />
          <Button variant="primary" size="sm" icon={<PaperPlaneTilt size={14} />} onClick={() => setSubmitOpen(true)} disabled={!active || submitting}>
            Submit
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <IconRail items={rail} footer={railFooter} />
        {wide ? (
          <main id="main" className="flex min-h-0 min-w-0 flex-1">
            <SplitPane
              id="main"
              defaultPercent={cfg?.split.default_left_percent ?? 30}
              maxPercent={cfg?.split.max_percent ?? 80}
              first={
                <div className="flex h-full min-h-0 flex-col bg-surface-1">
                  <div className="flex h-tap shrink-0 items-center border-b border-line px-4">
                    <h2 className="text-base font-medium text-fg">{leftTitle}</h2>
                  </div>
                  <div className="min-h-0 flex-1">{left}</div>
                </div>
              }
              second={rightPane}
              firstLabel={leftTitle}
              secondLabel="Code and tests"
            />
          </main>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <main id="main" className="min-h-0 flex-1">
              {mobileView === "left" ? left : mobileView === "code" ? <EditorPanel onRun={() => void runTests()} onSaveNow={() => void flush()} /> : <TestsPanel />}
            </main>
            <nav aria-label="Panels" className="grid shrink-0 grid-cols-4 border-t border-line bg-surface-1 pb-safe px-safe">
              {(
                [
                  ["Problem", () => show("problem"), mobileView === "left" && leftView === "problem"],
                  ["Assistant", () => show("chat"), mobileView === "left" && leftView === "chat"],
                  ["Code", () => setMobileView("code"), mobileView === "code"],
                  ["Tests", () => setMobileView("tests"), mobileView === "tests"],
                ] as const
              ).map(([label, fn, on]) => (
                <button key={label} type="button" onClick={fn} aria-current={on ? "page" : undefined} className={cn("tap h-tap text-sm transition-tone hover:bg-surface-3 hover:shadow-inset-hi", on ? "text-fg" : "text-fg-muted")}>
                  {label}
                </button>
              ))}
            </nav>
          </div>
        )}
      </div>

      <IdleWatch
        active={active}
        onIdle={(seconds) => logEvent(sessionId, { type: "idle", severity: "low", details: { seconds } })}
        onReturn={(seconds) => logEvent(sessionId, { type: "idle_return", severity: "low", details: { away_seconds: seconds } })}
      />
      <SubmitDialog open={submitOpen} onOpenChange={setSubmitOpen} onConfirm={() => void submit(false)} submitting={submitting} />
      <BugNotice
        open={bugOpen}
        onClose={() => {
          setBugOpen(false);
          localStorage.setItem(`bug-seen:${sessionId}`, "1");
          setMobileView("code");
        }}
      />
      <Dialog open={keysOpen} onOpenChange={setKeysOpen} title="Keyboard shortcuts">
        <dl className="flex flex-col gap-3 text-base">
          {[
            ["Ask the assistant", hk],
            ["Run public tests", "Ctrl+Enter"],
            ["Save now", "Ctrl+S"],
            ["Command menu", "Ctrl+K"],
            ["Resize panes", "Focus the divider, then use the arrow keys"],
          ].map(([label, keys]) => (
            <div key={label} className="flex items-center gap-3">
              <dt className="flex-1 text-fg">{label}</dt>
              <dd>{keys.includes("+") ? keys.split("+").map((k) => <Kbd key={k}>{k}</Kbd>) : <span className="text-sm text-fg-muted">{keys}</span>}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-fg-muted">
          On macOS, Cmd works wherever Ctrl is shown. Windows+L cannot be used because Windows reserves it to lock the computer.
        </p>
      </Dialog>
    </div>
  );
}
