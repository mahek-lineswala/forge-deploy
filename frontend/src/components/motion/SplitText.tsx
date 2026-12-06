import { motion } from "motion/react";

import { DURATION, EASE_OUT } from "../../lib/motion";

/*
 * Text that arrives a word (or a letter) at a time.
 *
 * This is the one effect every "awwwards" site has, and it is normally done with GSAP's
 * SplitText plugin. We do not use GSAP: it is a second animation engine next to
 * `motion`, ~70 kB, and the actual splitting is the easy part. What GSAP sells you here
 * is the line-splitting-on-resize logic, which we do not need for a headline.
 *
 * ACCESSIBILITY. Splitting text into one <span> per word is hostile to screen readers:
 * some announce it letter by letter, some insert pauses, some skip it. So the real
 * string goes in aria-label on the wrapper and every fragment is aria-hidden. The
 * visual effect is for sighted users only, and assistive tech reads one clean sentence.
 */

interface SplitTextProps {
  children: string;
  /** "word" reads well for a sentence; "char" suits a short label or a number. */
  by?: "word" | "char";
  /** Seconds before the first fragment moves. */
  delay?: number;
  /** Seconds between fragments. Keep it small: see the note in lib/motion.ts. */
  stagger?: number;
  className?: string;
}

export function SplitText({
  children,
  by = "word",
  delay = 0,
  stagger = by === "char" ? 0.022 : 0.055,
  className,
}: SplitTextProps) {
  // Keep the separators: splitting on /(\s+)/ returns them as entries, so the original
  // spacing survives and we do not have to guess where to put it back.
  const parts = by === "word" ? children.split(/(\s+)/) : [...children];

  return (
    <span className={className} aria-label={children}>
      <motion.span
        aria-hidden="true"
        initial="hidden"
        animate="show"
        variants={{ show: { transition: { staggerChildren: stagger, delayChildren: delay } } }}
        style={{ display: "inline" }}
      >
        {parts.map((part, index) =>
          /^\s+$/.test(part) ? (
            // Whitespace must not be wrapped in an inline-block, or the line cannot break.
            <span key={index}>{part}</span>
          ) : (
            <span key={index} style={{ display: "inline-block", overflow: "hidden", verticalAlign: "top" }}>
              <motion.span
                style={{ display: "inline-block", willChange: "transform" }}
                variants={{
                  // Starting below its own clipping box means the word rises out of
                  // nowhere rather than fading on the spot. The overflow:hidden on the
                  // parent is what makes it a reveal instead of a slide.
                  hidden: { y: "110%", opacity: 0 },
                  show: { y: 0, opacity: 1, transition: { duration: DURATION.slow, ease: EASE_OUT } },
                }}
              >
                {part}
              </motion.span>
            </span>
          ),
        )}
      </motion.span>
    </span>
  );
}
