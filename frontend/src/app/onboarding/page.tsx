"use client";

import { useState } from "react";
import { AuthFrame, Notice } from "@/components/auth/auth-frame";
import { SkillPicker } from "@/components/auth/skill-picker";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { useTransitionNavigate } from "@/lib/view-transition";

export default function OnboardingPage() {
  const cfg = useConfig();
  const navigate = useTransitionNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (s: string) => setSelected((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await api("/me/onboarding", { method: "POST", body: { skills: selected, skills_other: other || null } });
      // Refresh so the new onboarding claim is in the JWT the middleware reads.
      await supabaseBrowser().auth.refreshSession();
      navigate("/candidate", { replace: true });
    } catch (e) {
      setError((e as ApiError).message);
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Select your skills" lead="This tells reviewers what you work with. You can change it later from your dashboard.">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <SkillPicker options={cfg?.skills ?? []} selected={selected} onToggle={toggle} other={other} onOther={setOther} />
      <Button className="mt-6 w-full" variant="primary" size="lg" loading={busy} disabled={!selected.length && !other.trim()} onClick={finish}>
        Continue to dashboard
      </Button>
    </AuthFrame>
  );
}
