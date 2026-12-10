import { useId, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

import { DURATION, EASE_OUT } from "../../lib/motion";
import { usePrefersReducedMotion } from "../../lib/hooks";

/*
 * A collapsible section whose height animates.
 *
 * Why this exists rather than <details>: you cannot animate a <details> open and shut.
 * The element flips between display:none and display:block, so there is no height to
 * interpolate, and `content-visibility` tricks only get you a fade. Every "animated
 * details" snippet online is really a <div> wearing a costume -- so this is that, done
 * properly, with the ARIA the native element would have given us for free.
 *
 * height: "auto" is the interesting part. The browser cannot interpolate to `auto`, so
 * motion measures the laid-out element, animates to that pixel value, then sets `auto`
 * at the end -- which is what keeps the panel correct when its contents later change.
 */

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const reducedMotion = usePrefersReducedMotion();
  const panelId = useId();

  return (
    <div className="rounded-lg border border-line" data-open={open || undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-sm font-medium"
      >
        {summary}
        <motion.span
          aria-hidden="true"
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: DURATION.base, ease: EASE_OUT }}
          className="text-muted"
        >
          ⌄
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panelId}
            key="panel"
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{
              height: { duration: DURATION.base, ease: EASE_OUT },
              // Fading slightly faster than the height collapses stops the text from
              // being visibly squashed on the way out.
              opacity: { duration: DURATION.fast },
            }}
            // Without this the contents spill past the shrinking box mid-animation.
            style={{ overflow: "hidden" }}
          >
            <div className="space-y-4 border-t border-line p-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
