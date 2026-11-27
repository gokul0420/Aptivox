import type { Metadata } from "next";
import { ReportView } from "@/features/report/report-view";

export const metadata: Metadata = { title: "Test report" };

export default async function ReportPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <ReportView sessionId={sessionId} />;
}
