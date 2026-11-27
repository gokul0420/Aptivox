"use client";

import { Check } from "@phosphor-icons/react";
import { Field, Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";

export function SkillPicker({
  options,
  selected,
  onToggle,
  other,
  onOther,
}: {
  options: string[];
  selected: string[];
  onToggle: (skill: string) => void;
  other: string;
  onOther: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-fg-muted">Skills</legend>
        <div className="flex flex-wrap gap-2">
          {options.map((s) => {
            const on = selected.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(s)}
                className={cn(
                  "tap inline-flex h-control items-center gap-2 rounded-control border px-3 text-base transition-tone duration-tone",
                  on
                    ? "border-line-strong bg-surface-5 text-fg shadow-inset-hi"
                    : "border-line bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi",
                )}
              >
                {on ? <Check size={14} className="text-accent" aria-hidden /> : null}
                {s}
              </button>
            );
          })}
        </div>
      </fieldset>
      <Field label="Other skills" hint="Comma-separated, for example Go, Rust, Kubernetes.">
        {(p) => <Input {...p} value={other} onChange={(e) => onOther(e.target.value)} maxLength={300} />}
      </Field>
    </div>
  );
}
