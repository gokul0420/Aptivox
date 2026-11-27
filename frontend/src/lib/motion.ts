import type { Transition } from "motion/react";

/** Shared spring presets. Springs are interruptible and reverse from their current velocity. */
export const spring = {
  snappy: { type: "spring", stiffness: 620, damping: 44, mass: 0.7 } satisfies Transition,
  soft: { type: "spring", stiffness: 380, damping: 36, mass: 0.9 } satisfies Transition,
  sheet: { type: "spring", stiffness: 420, damping: 40, mass: 1 } satisfies Transition,
};
