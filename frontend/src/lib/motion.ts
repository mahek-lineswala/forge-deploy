import type { Transition, Variants } from "motion/react";

/*
 * Shared motion tokens.
 *
 * Animation is part of the design system, not something each page invents. Keeping the
 * curves and durations here is what stops one view easing over 180ms and the next over
 * 500ms, which is what makes an interface feel improvised.
 *
 * The curve is the same cubic-bezier as `heat-rise` in index.css: a fast start that
 * settles gently, so CSS and JS animation agree with each other.
 */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const DURATION = {
  /** Hovers, presses: fast enough to feel like a direct response. */
  fast: 0.16,
  /** Entrances, page changes. */
  base: 0.28,
  /** Something arriving that deserves to be noticed. */
  slow: 0.45,
} as const;

export const spring: Transition = { type: "spring", stiffness: 420, damping: 32, mass: 0.7 };

// ============================================
// VARIANTS
// ============================================

/** The default entrance: rise a little and fade in. */
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: DURATION.base, ease: EASE_OUT } },
  exit: { opacity: 0, y: -6, transition: { duration: DURATION.fast, ease: "easeIn" } },
};

/** A page arriving. Shorter travel than a card: the whole viewport is moving. */
export const pageIn: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: DURATION.base, ease: EASE_OUT } },
  exit: { opacity: 0, y: -4, transition: { duration: 0.14, ease: "easeIn" } },
};

/**
 * A list whose children arrive one after another.
 *
 * `staggerChildren` is small on purpose. Much past 60ms and a grid of eight cards takes
 * half a second to finish, which reads as the page being slow rather than as polish.
 */
export function staggerChildren(stagger = 0.045, delay = 0.02): Variants {
  return {
    hidden: {},
    show: { transition: { staggerChildren: stagger, delayChildren: delay } },
  };
}
