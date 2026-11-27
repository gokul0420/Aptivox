import { AssignmentsView } from "@/features/admin/assignments";

export default async function AdminAssignmentsPage({ searchParams }: { searchParams: Promise<{ challenge?: string }> }) {
  const { challenge } = await searchParams;
  return <AssignmentsView initialChallenge={challenge} />;
}
