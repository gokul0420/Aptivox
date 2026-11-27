"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthFrame, Notice } from "@/components/auth/auth-frame";
import { OtpInput } from "@/components/auth/otp-input";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { useTransitionNavigate } from "@/lib/view-transition";

export function VerifyForm() {
  const params = useSearchParams();
  const cfg = useConfig();
  const navigate = useTransitionNavigate();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const cooldownSeconds = cfg?.otp_resend_cooldown_seconds ?? 30;

  useEffect(() => {
    if (!email) setEmail(sessionStorage.getItem("otp_email") ?? "");
    const sentAt = Number(sessionStorage.getItem("otp_sent_at") ?? 0);
    const left = Math.ceil(cooldownSeconds - (Date.now() - sentAt) / 1000);
    setCooldown(left > 0 ? left : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cooldownSeconds]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function verify(token: string) {
    if (!email || token.length !== 6) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabaseBrowser().auth.verifyOtp({ email, token, type: "email" });
    if (err) {
      setBusy(false);
      setError("That code is not valid or has expired. Check the latest email or request a new code.");
      setCode("");
      return;
    }
    sessionStorage.removeItem("otp_sent_at");
    const next = params.get("next");
    navigate(next && next.startsWith("/") ? next : "/", { replace: true });
  }

  async function resend() {
    setError(null);
    try {
      await api("/auth/otp/send", { method: "POST", body: { email }, auth: false, retries: 1 });
      sessionStorage.setItem("otp_sent_at", String(Date.now()));
      setCooldown(cooldownSeconds);
      setInfo("A new code is on its way.");
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  return (
    <AuthFrame
      title="Enter your code"
      lead={
        email ? (
          <>
            We sent a 6-digit code to <span className="text-fg">{email}</span>.
            {cfg?.dev_otp_bypass ? " Demo mode: the code is printed in the backend console." : ""}
          </>
        ) : (
          "Go back and enter your email first."
        )
      }
      footer={
        <Link href="/login" className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
          Use a different email
        </Link>
      }
    >
      {error ? <Notice tone="error">{error}</Notice> : null}
      {info && !error ? <Notice tone="info">{info}</Notice> : null}
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void verify(code);
        }}
      >
        <OtpInput value={code} onChange={setCode} onComplete={(v) => void verify(v)} disabled={busy || !email} invalid={!!error} />
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={code.length !== 6 || !email}>
          Verify and sign in
        </Button>
        <div className="flex items-center justify-between text-base text-fg-muted">
          <span aria-live="polite">{cooldown > 0 ? <>Resend available in <span className="num">{cooldown}</span>s</> : "Did not get it?"}</span>
          <Button variant="ghost" size="sm" onClick={resend} disabled={cooldown > 0 || !email}>
            Resend code
          </Button>
        </div>
      </form>
    </AuthFrame>
  );
}
