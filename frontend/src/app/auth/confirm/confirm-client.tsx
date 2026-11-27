"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { EmailOtpType } from "@supabase/supabase-js";
import { AuthFrame, Notice } from "@/components/auth/auth-frame";
import { Spinner } from "@/components/ui/spinner";
import { supabaseBrowser } from "@/lib/supabase/browser";

type State = "verifying" | "verified" | "error";

export function ConfirmClient() {
  const params = useSearchParams();
  const tokenHash = params.get("token_hash") ?? "";
  const type = (params.get("type") ?? "invite") as EmailOtpType;
  const [state, setState] = useState<State>(tokenHash ? "verifying" : "error");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!tokenHash) {
      setState("error");
      return;
    }

    (async () => {
      try {
        const supabase = supabaseBrowser();
        const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
        await supabase.auth.signOut().catch(() => undefined);
        setState(error ? "error" : "verified");
      } catch {
        setState("error");
      }
    })();
  }, [tokenHash, type]);

  if (state === "verifying") {
    return (
      <AuthFrame title="Confirming your email" lead="Please wait a moment while we verify your email address.">
        <div className="flex items-center gap-3 text-base text-fg-muted">
          <Spinner />
          <span>Verifying link...</span>
        </div>
      </AuthFrame>
    );
  }

  const ok = state === "verified";
  return (
    <AuthFrame
      title={ok ? "Email verified" : "Confirmation link expired"}
      lead={
        ok
          ? "Your account is active. Go back to the sign-in page and enter your email for a 6-digit code."
          : "This verification link is invalid or has already been used. Return to sign in to request a new link."
      }
    >
      <Notice tone={ok ? "success" : "error"}>
        {ok ? "Email verified. You can sign in now." : "Could not verify this link."}
      </Notice>
      <Link
        href={ok ? "/login?verified=1" : "/login?verify_error=expired"}
        className="tap inline-flex h-11 w-full items-center justify-center rounded-control bg-accent px-4 text-base font-medium text-accent-fg transition-tone duration-tone hover:bg-accent-hover"
      >
        Back to sign in
      </Link>
    </AuthFrame>
  );
}
