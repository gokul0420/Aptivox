import { ChallengeEditor } from "@/features/admin/challenge-editor";

export default async function EditChallengePage({ params }: { params: Promise<{ challengeId: string }> }) {
  const { challengeId } = await params;
  return <ChallengeEditor challengeId={challengeId} />;
}
