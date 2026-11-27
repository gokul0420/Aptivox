import type { ReactNode } from "react";
import { SpeculationRules } from "@/components/shell/speculation-rules";
import { STAFF_PRERENDER } from "@/components/shell/staff-routes";

export const metadata = { title: "Admin" };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SpeculationRules patterns={STAFF_PRERENDER} />
      {children}
    </>
  );
}
