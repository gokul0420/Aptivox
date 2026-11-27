"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthFrame, Notice } from "@/components/auth/auth-frame";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useConfig } from "@/lib/config";

export function CheckEmail() {
  const params = useSearchParams();
  const cfg = useConfig();
  const email = params.get("email") ?? "";
  const [cooldown, setCooldown] = useState(cfg?.otp_resend_cooldown_seconds ?? 30);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function resend() {
    try {
      await api("/auth/verification/resend", { method: "POST", body: { email }, auth: false });
      setMessage({ tone: "info", text: "We sent another confirmation link." });
      setCooldown(cfg?.otp_resend_cooldown_seconds ?? 30);
    } catch (e) {
      setMessage({ tone: "error", text: (e as ApiError).message });
    }
  }

  return (
    <AuthFrame
      title="Check your email"
      lead={
        <>
          We sent a confirmation link to <span className="text-fg">{email || "your inbox"}</span>. Open it to confirm your account, then sign in with a one-time code.
        </>
      }
      footer={
        <Link href="/login" className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
          Back to sign in
        </Link>
      }
    >
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {cfg?.dev_otp_bypass ? <Notice tone="info">Demo mode is on. The confirmation link is printed in the backend console.</Notice> : null}
      <div className="flex items-center justify-between gap-3 text-base text-fg-muted">
        <span aria-live="polite">
          {cooldown > 0 ? (
            <>
              You can resend in <span className="num">{cooldown}</span>s
            </>
          ) : (
            "Nothing arrived? Check spam, or resend."
          )}
        </span>
        <Button size="sm" onClick={resend} disabled={cooldown > 0 || !email}>
          Resend link
        </Button>
      </div>
    </AuthFrame>
  );
}
