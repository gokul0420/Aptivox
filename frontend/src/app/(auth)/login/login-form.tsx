"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthFrame, Notice } from "@/components/auth/auth-frame";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { useTransitionNavigate } from "@/lib/view-transition";

type Problem = { code: string; message: string } | null;

export function LoginForm() {
  const params = useSearchParams();
  const navigate = useTransitionNavigate();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [resent, setResent] = useState(false);

  const verified = params.get("verified") === "1";
  const verifyError = params.get("verify_error");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    setBusy(true);
    try {
      await api("/auth/otp/send", { method: "POST", body: { email: email.trim() }, auth: false, retries: 1 });
      sessionStorage.setItem("otp_email", email.trim());
      sessionStorage.setItem("otp_sent_at", String(Date.now()));
      const next = params.get("next");
      navigate(`/verify?email=${encodeURIComponent(email.trim())}${next ? `&next=${encodeURIComponent(next)}` : ""}`);
    } catch (err) {
      const e2 = err as ApiError;
      setProblem({ code: e2.code, message: e2.message });
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    try {
      await api("/auth/verification/resend", { method: "POST", body: { email: email.trim() }, auth: false });
      setResent(true);
    } catch (err) {
      setProblem({ code: "resend", message: (err as ApiError).message });
    }
  }

  return (
    <AuthFrame
      title="Sign in"
      lead="Enter your email and we will send you a 6-digit code."
      footer={
        <>
          No account?{" "}
          <Link href="/register" className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
            Create account
          </Link>
        </>
      }
    >
      {verified ? <Notice tone="success">Email confirmed. Sign in with a code to continue.</Notice> : null}
      {verifyError ? <Notice tone="error">That confirmation link is invalid or expired. Sign in to request a new one.</Notice> : null}
      {problem ? (
        <Notice tone="error">
          <p>{problem.message}</p>
          {problem.code === "not_registered" ? (
            <Link href={`/register?email=${encodeURIComponent(email)}`} className="mt-1 inline-block text-fg underline underline-offset-4">
              Create an account with this email
            </Link>
          ) : null}
          {problem.code === "not_verified" ? (
            resent ? (
              <p className="mt-1 text-fg-muted">A new confirmation link is on its way.</p>
            ) : (
              <button type="button" onClick={resendVerification} className="tap mt-1 text-fg underline underline-offset-4">
                Resend the confirmation email
              </button>
            )
          ) : null}
        </Notice>
      ) : null}
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="Email">
          {(p) => (
            <Input
              {...p}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              autoFocus
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!/\S+@\S+\.\S+/.test(email)}>
          Send code
        </Button>
      </form>
    </AuthFrame>
  );
}
