"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { effectiveScore } from "@/features/report/score-block";
import { ApiError, api, newIdempotencyKey } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { fmtScore } from "@/lib/format";
import type { OverrideRecord, ScoreComponent, Scorecard, SessionDetail } from "@/types/api";

/** Reviewer override with a mandatory reason. The engine score and every override stay on record. */
export function OverrideDialog({ sessionId, component, onClose }: { sessionId: string; component: ScoreComponent | null; onClose: () => void }) {
  const cfg = useConfig();
  const minChars = cfg?.review.override_reason_min_chars ?? 1;
  const qc = useQueryClient();
  const [score, setScore] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(newIdempotencyKey);

  useEffect(() => {
    if (component) {
      setScore(String(effectiveScore(component)));
      setReason("");
      setKey(newIdempotencyKey());
    }
  }, [component]);

  const value = Number(score);
  const max = component ? Number(component.max) : 0;
  const scoreError = score === "" || Number.isNaN(value) || value < 0 || value > max ? `Enter a score from 0 to ${fmtScore(max)}.` : null;
  const reasonError = reason.trim().length < minChars ? `Write at least ${minChars} characters. ${reason.trim().length} so far.` : null;

  const save = useMutation({
    mutationFn: () =>
      api<{ scorecard: Scorecard; overrides: OverrideRecord[] }>(`/reviewer/sessions/${sessionId}/overrides`, {
        method: "POST",
        body: { component: component!.key, score: value, reason: reason.trim() },
        idempotencyKey: key,
      }),
    onSuccess: (res) => {
      qc.setQueryData<SessionDetail>(["reviewer-session", sessionId], (cur) =>
        cur ? { ...cur, report: { ...cur.report, scorecard: res.scorecard }, overrides: res.overrides } : cur,
      );
      qc.invalidateQueries({ queryKey: ["reviewer-sessions"] });
      qc.invalidateQueries({ queryKey: ["reviewer-analytics"] });
      toast.success(`${component!.label} set to ${fmtScore(value)}`, `New total ${fmtScore(res.scorecard.total)}. The original score is kept on record.`);
      onClose();
    },
    onError: (e) => toast.error("The override was not saved", (e as ApiError).message),
  });

  if (!component) return null;
  const engine = component.override ? component.override.original_score : component.score;
  return (
    <Dialog
      open={!!component}
      onOpenChange={(o) => !o && onClose()}
      title={`Adjust ${component.label}`}
      description={`The scoring engine gave ${fmtScore(engine)} of ${component.max}. Both the engine score and your override are kept, with your reason, in the integrity log.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!!scoreError || !!reasonError} onClick={() => save.mutate()}>
            Save override
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!scoreError && !reasonError) save.mutate();
        }}
      >
        <Field label={`Score out of ${component.max}`} error={score !== "" ? scoreError : null}>
          {(p) => <Input {...p} type="number" inputMode="decimal" min={0} max={max} step={0.5} value={score} onChange={(e) => setScore(e.target.value)} className="num" />}
        </Field>
        <Field label="Reason" hint={reasonError ?? "Shown to other reviewers and on the candidate's report, and recorded in the integrity log."}>
          {(p) => <Textarea {...p} rows={4} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} placeholder="What the engine missed, with evidence from the prompts, code or tests." />}
        </Field>
      </form>
    </Dialog>
  );
}
