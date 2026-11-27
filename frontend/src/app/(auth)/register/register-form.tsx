"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthFrame, Notice } from "@/components/auth/auth-frame";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { useTransitionNavigate } from "@/lib/view-transition";

interface Form {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
}

type Errors = Partial<Record<keyof Form, string>>;

function validate(f: Form): Errors {
  const e: Errors = {};
  if (!f.first_name.trim()) e.first_name = "Enter your first name.";
  if (!f.last_name.trim()) e.last_name = "Enter your last name.";
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = "Enter a valid email address.";
  if (!/^\+?[0-9 ()-]{7,20}$/.test(f.phone.trim())) e.phone = "Enter a phone number with 7 to 20 digits.";
  return e;
}

export function RegisterForm() {
  const params = useSearchParams();
  const navigate = useTransitionNavigate();
  const [form, setForm] = useState<Form>({ first_name: "", last_name: "", email: params.get("email") ?? "", phone: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    setProblem(null);
    try {
      await api("/auth/register", { method: "POST", body: { ...form, email: form.email.trim() }, auth: false, retries: 1 });
      navigate(`/check-email?email=${encodeURIComponent(form.email.trim())}`);
    } catch (err) {
      setProblem(err as ApiError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title="Create account"
      lead="Candidates register here. We will email you a link to confirm your address."
      footer={
        <>
          Already registered?{" "}
          <Link href="/login" className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
            Sign in
          </Link>
        </>
      }
    >
      {problem ? (
        <Notice tone="error">
          {problem.message}
          {problem.code === "already_registered" ? (
            <Link href={`/login?email=${encodeURIComponent(form.email)}`} className="ml-1 text-fg underline underline-offset-4">
              Sign in
            </Link>
          ) : null}
        </Notice>
      ) : null}
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="First name" error={errors.first_name}>
            {(p) => <Input {...p} name="given-name" autoComplete="given-name" value={form.first_name} onChange={set("first_name")} autoFocus />}
          </Field>
          <Field label="Last name" error={errors.last_name}>
            {(p) => <Input {...p} name="family-name" autoComplete="family-name" value={form.last_name} onChange={set("last_name")} />}
          </Field>
        </div>
        <Field label="Email" error={errors.email}>
          {(p) => <Input {...p} type="email" name="email" autoComplete="email" inputMode="email" value={form.email} onChange={set("email")} />}
        </Field>
        <Field label="Phone number" error={errors.phone} hint="Include the country code, for example +1 415 555 0100.">
          {(p) => <Input {...p} type="tel" name="tel" autoComplete="tel" inputMode="tel" value={form.phone} onChange={set("phone")} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy}>
          Register
        </Button>
      </form>
    </AuthFrame>
  );
}
