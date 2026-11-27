"use client";

import { Bug } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { fmtInt } from "@/lib/format";
import { useRoom } from "./store";

export function SubmitDialog({ open, onOpenChange, onConfirm, submitting }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void; submitting: boolean }) {
  const phase = useRoom((s) => s.phase);
  const run = useRoom((s) => s.lastRun);
  const tokens = useRoom((s) => s.tokens);
  const hidden = useRoom((s) => s.s?.challenge.hidden_test_count ?? 0);
  const allPass = run ? run.passed === run.total : false;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Submit your test?"
      description="You cannot change your code after submitting."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Keep working
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={submitting}>
            Submit test
          </Button>
        </>
      }
    >
      <dl className="grid grid-cols-2 gap-4 text-base">
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-fg-muted">Public tests</dt>
          <dd className="num text-fg">{run ? `${run.passed} of ${run.total} passed` : "Not run"}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-fg-muted">Tokens used</dt>
          <dd className="num text-fg">{tokens ? `${fmtInt(tokens.used)} of ${fmtInt(tokens.budget)}` : "0"}</dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-col gap-2 text-base text-fg-muted">
        <p>Your code runs against the public tests and {hidden} hidden tests, then the report is prepared.</p>
        {phase === "coding" ? (
          <p className="text-warn">
            {allPass
              ? "Run the tests once more to reach the debug stage, which is worth 20 marks."
              : "You have not passed all public tests yet, so the debug stage, worth 20 marks, will score 0."}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

export function BugNotice({ open, onClose }: { open: boolean; onClose: () => void }) {
  const bug = useRoom((s) => s.bug);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="A bug was introduced into your code"
      description="All public tests passed. Your solution was saved for scoring, and a deliberate bug was injected."
      footer={
        <Button variant="primary" onClick={onClose} autoFocus>
          Start debugging
        </Button>
      }
    >
      <div className="flex flex-col gap-3 text-base">
        <p className="flex items-start gap-2 text-fg">
          <Bug size={18} className="mt-px shrink-0 text-fail" />
          Find and fix the bug, then run the tests again. The assistant can help, but debugging prompts count toward your budget.
        </p>
        {bug?.failing_tests.length ? (
          <div className="flex flex-col gap-1">
            <span className="text-sm text-fg-muted">Now failing</span>
            <ul className="flex list-disc flex-col gap-1 pl-6 text-fg">
              {bug.failing_tests.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="text-sm text-fg-muted">The editor now holds the buggy code, marked as the Bug revision. Earlier revisions are hidden until you submit.</p>
      </div>
    </Dialog>
  );
}
