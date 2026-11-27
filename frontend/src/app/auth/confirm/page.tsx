import type { Metadata } from "next";
import { Suspense } from "react";
import { ConfirmClient } from "./confirm-client";

export const metadata: Metadata = { title: "Email verification" };

export default function ConfirmPage() {
  return (
    <Suspense>
      <ConfirmClient />
    </Suspense>
  );
}
