"use client";

import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { Status } from "@/components/ui/status";
import { Empty, Stat, Tile, TileHeader } from "@/components/ui/tile";
import { fmtInt, fmtPercent, fmtScore } from "@/lib/format";
import type { AnalyticsPoint, AnalyticsResponse } from "@/types/api";

const AXIS = { stroke: "#9397A0", fontSize: 12 };

function Tip({ active, payload }: { active?: boolean; payload?: { payload: AnalyticsPoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="floating-layer flex flex-col gap-1 rounded-card px-3 py-2">
      <span className="text-base font-medium text-fg">{p.candidate}</span>
      <span className="text-sm text-fg-muted">{p.challenge}</span>
      <span className="num text-sm text-fg">
        {fmtInt(p.tokens_used)} tokens, {fmtPercent(p.correctness)} correct, total {fmtScore(p.total)}
      </span>
      <Status tone={p.passed ? "pass" : "fail"}>{p.passed ? "Passed" : "Not passed"}</Status>
    </div>
  );
}

function correlationText(r: number | null): string {
  if (r === null) return "Needs at least three scored sessions with varied results.";
  const strength = Math.abs(r) >= 0.6 ? "strong" : Math.abs(r) >= 0.3 ? "moderate" : "weak";
  const direction = r < 0 ? "candidates who used more tokens tended to be less correct" : "candidates who used more tokens tended to be more correct";
  return `r = ${r.toFixed(2)}, a ${strength} relationship: ${direction}.`;
}

/** Correctness against tokens used. Correctness is the share of Test Cases and Debug points earned. */
export function AnalyticsTile({ data }: { data: AnalyticsResponse | undefined }) {
  const points = data?.points ?? [];
  const passed = points.filter((p) => p.passed);
  const failed = points.filter((p) => !p.passed);
  const s = data?.summary;
  const label = `Scatter plot of correctness against tokens used for ${points.length} sessions. ${correlationText(s?.tokens_vs_correctness ?? null)}`;
  return (
    <Tile aria-labelledby="analytics-title">
      <TileHeader title={<span id="analytics-title">Correctness and token use</span>} as="h2" meta="Correctness is Test Cases plus Debug points, as a percent of their maximum" />
      {points.length ? (
        <div className="grid gap-4 px-4 py-4 lg:grid-cols-4">
          <div className="lg:col-span-3" role="img" aria-label={label} style={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 16, bottom: 24, left: 0 }}>
                <CartesianGrid stroke="rgb(255 255 255 / 0.06)" />
                <XAxis
                  type="number"
                  dataKey="tokens_used"
                  name="Tokens used"
                  tick={AXIS}
                  stroke="#9397A0"
                  tickFormatter={(v: number) => fmtInt(v)}
                  label={{ value: "Tokens used", position: "insideBottom", offset: -16, fill: "#A6A9B1", fontSize: 12 }}
                />
                <YAxis
                  type="number"
                  dataKey="correctness"
                  name="Correctness"
                  domain={[0, 100]}
                  tick={AXIS}
                  stroke="#9397A0"
                  tickFormatter={(v: number) => `${v}%`}
                  width={48}
                />
                <Tooltip content={<Tip />} cursor={{ stroke: "rgb(255 255 255 / 0.14)" }} />
                <Scatter name="Passed" data={passed} fill="#4CC38A" isAnimationActive={false} />
                <Scatter name="Not passed" data={failed} fill="#F2666B" isAnimationActive={false} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex gap-4">
              <Status tone="pass">Passed</Status>
              <Status tone="fail">Not passed</Status>
            </div>
            <Stat label="Scored sessions" value={fmtInt(s?.count)} />
            <Stat label="Average score" value={s?.average_total === null ? "None" : fmtScore(s?.average_total)} sub={`Pass rate ${fmtPercent(s?.pass_rate ?? 0)}`} />
            <Stat label="Average tokens" value={fmtInt(s?.average_tokens)} />
            <p className="text-sm text-fg-muted">{correlationText(s?.tokens_vs_correctness ?? null)}</p>
          </div>
          <table className="sr-only">
            <caption>Correctness and tokens per session</caption>
            <thead>
              <tr>
                <th scope="col">Candidate</th>
                <th scope="col">Tokens used</th>
                <th scope="col">Correctness</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.session_id}>
                  <td>{p.candidate}</td>
                  <td>{p.tokens_used}</td>
                  <td>{p.correctness}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No scored sessions yet" body="The chart fills in as candidates finish their tests." />
      )}
    </Tile>
  );
}
