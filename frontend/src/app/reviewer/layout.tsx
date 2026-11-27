import type { ReactNode } from "react";
import { SpeculationRules } from "@/components/shell/speculation-rules";
import { STAFF_PRERENDER } from "@/components/shell/staff-routes";

export const metadata = { title: "Candidate review" };

export default function ReviewerLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SpeculationRules patterns={STAFF_PRERENDER} />
      {children}
    </>
  );
}
