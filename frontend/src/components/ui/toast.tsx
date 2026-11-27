"use client";

import { CheckCircle, Info, WarningCircle, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { spring } from "@/lib/motion";

type Tone = "success" | "info" | "error";
interface Toast {
  id: number;
  tone: Tone;
  title: string;
  body?: string;
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, "id">, ms?: number) => void;
  dismiss: (id: number) => void;
}

let seq = 0;
const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t, ms = 5000) => {
    const id = ++seq;
    set({ toasts: [...get().toasts, { ...t, id }].slice(-4) });
    setTimeout(() => get().dismiss(id), ms);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const toast = {
  success: (title: string, body?: string) => useToasts.getState().push({ tone: "success", title, body }),
  info: (title: string, body?: string) => useToasts.getState().push({ tone: "info", title, body }),
  error: (title: string, body?: string) => useToasts.getState().push({ tone: "error", title, body }, 7000),
};

const icons = {
  success: <CheckCircle size={16} className="text-pass" />,
  info: <Info size={16} className="text-fg-muted" />,
  error: <WarningCircle size={16} className="text-fail" />,
};

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div
      className="pointer-events-none fixed bottom-0 right-0 z-toast flex w-full max-w-dialog flex-col items-end gap-2 pb-safe-4 pl-safe-4 pr-safe-4 pt-4"
      aria-live="polite"
      role="region"
      aria-label="Notifications"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24 }}
            transition={spring.snappy}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={{ left: 0, right: 0.6 }}
            onDragEnd={(_, info) => info.offset.x > 80 && dismiss(t.id)}
            className="floating-layer pointer-events-auto flex w-full items-start gap-3 rounded-card px-4 py-3"
            role={t.tone === "error" ? "alert" : "status"}
          >
            <span className="mt-1">{icons[t.tone]}</span>
            <div className="flex flex-1 flex-col gap-1">
              <p className="text-base font-medium text-fg">{t.title}</p>
              {t.body ? <p className="text-base text-fg-muted">{t.body}</p> : null}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="tap rounded-control p-1 text-fg-muted transition-tone hover:bg-surface-4 hover:text-fg hover:shadow-inset-hi"
            >
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
