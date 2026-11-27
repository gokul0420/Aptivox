"use client";

import { Line, LineChart, ResponsiveContainer, YAxis } from "recharts";

export interface SparkPoint {
  value: number;
  flagged?: boolean;
}

interface DotProps {
  cx?: number;
  cy?: number;
  index?: number;
  payload?: SparkPoint;
}

function renderDot(raw: unknown) {
  const { cx, cy, index, payload } = raw as DotProps;
  if (typeof cx !== "number" || typeof cy !== "number") return <g key={index} />;
  return <circle key={index} cx={cx} cy={cy} r={payload?.flagged ? 3.5 : 2} fill={payload?.flagged ? "#F2666B" : "#EDEEF0"} />;
}

/** Small trend line. Flagged points are drawn larger in the fail tone. Pass width for fixed-size cells such as tables. */
export function Sparkline({ points, label, height = 48, width }: { points: SparkPoint[]; label: string; height?: number; width?: number }) {
  const chart = (
    <LineChart width={width} height={width ? height : undefined} data={points} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
      <YAxis hide domain={[0, "dataMax"]} />
      <Line type="linear" dataKey="value" stroke="#A6A9B1" strokeWidth={1.5} isAnimationActive={false} dot={renderDot} activeDot={false} />
    </LineChart>
  );
  return (
    <div role="img" aria-label={`${label}: ${points.map((p) => p.value).join(", ")}`} style={{ height, width: width ?? "100%" }}>
      {width ? chart : <ResponsiveContainer width="100%" height="100%">{chart}</ResponsiveContainer>}
    </div>
  );
}
