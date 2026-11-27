import type { Metadata } from "next";
import { TestEntry } from "@/features/test/test-entry";

export const metadata: Metadata = { title: "Test in progress" };

export default async function TestPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <TestEntry sessionId={sessionId} />;
}
