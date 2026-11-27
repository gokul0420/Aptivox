import { Suspense } from "react";
import { ReviewerDashboard } from "@/features/reviewer/dashboard";
import { serverApi } from "@/lib/supabase/server";
import type { ReviewerList } from "@/types/api";

async function StreamedDashboard() {
  const initial = await serverApi<ReviewerList>("/reviewer/sessions").catch(() => undefined);
  return <ReviewerDashboard initialList={initial} />;
}

/** The shell renders at once; the candidate list streams in from the server as soon as FastAPI answers. */
export default function ReviewerPage() {
  return (
    <Suspense>
      <Suspense fallback={<ReviewerDashboard streaming />}>
        <StreamedDashboard />
      </Suspense>
    </Suspense>
  );
}
