import { SessionDetailView } from "@/features/reviewer/session-detail";

export default async function ReviewerSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <SessionDetailView sessionId={sessionId} />;
}
