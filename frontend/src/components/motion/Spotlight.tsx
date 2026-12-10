import { useEffect, useRef } from "react";
import { motion, useMotionTemplate, useMotionValue, useSpring } from "motion/react";

import { usePrefersReducedMotion } from "../../lib/hooks";

/*
 * A warm glow that follows the cursor across a card -- steel catching the light from
 * the forge. Drop it inside any element that is `relative`; it binds to its own parent
 * so the card does not need to know it is there.
 *
 * THE POINT OF THIS FILE is that it never re-renders React. A pointermove handler that
 * calls setState runs React's whole render-and-diff cycle for every mouse event, and on
 * a grid of cards that is how a 60 fps effect ends up stuttering on a fast machine.
 * Here the coordinates live in MotionValues, which write straight to the element's
 * style. React renders this component once and then never again.
 *
 * The springs are what make it read as light rather than as something glued to the
 * pointer: the glow lags a few frames behind and catches up, so it has mass.
 */

export function Spotlight({
  size = 320,
  color = "var(--h-ember)",
  /** Keep this low. It should suggest warmth, not shine a torch. */
  opacity = 0.1,
}: {
  size?: number;
  color?: string;
  opacity?: number;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const host = useRef<HTMLDivElement>(null);

  const x = useMotionValue(-9999);
  const y = useMotionValue(-9999);
  const lit = useMotionValue(0);

  const smoothX = useSpring(x, { stiffness: 260, damping: 28, mass: 0.4 });
  const smoothY = useSpring(y, { stiffness: 260, damping: 28, mass: 0.4 });
  const smoothLit = useSpring(lit, { stiffness: 180, damping: 26 });

  useEffect(() => {
    const parent = host.current?.parentElement;
    if (!parent || reducedMotion) return;

    const move = (event: globalThis.PointerEvent) => {
      const box = parent.getBoundingClientRect();
      x.set(event.clientX - box.left);
      y.set(event.clientY - box.top);
    };
    const enter = () => lit.set(1);
    const leave = () => lit.set(0);

    parent.addEventListener("pointermove", move);
    parent.addEventListener("pointerenter", enter);
    parent.addEventListener("pointerleave", leave);

    return () => {
      parent.removeEventListener("pointermove", move);
      parent.removeEventListener("pointerenter", enter);
      parent.removeEventListener("pointerleave", leave);
    };
  }, [reducedMotion, x, y, lit]);

  // A radial gradient positioned by MotionValues. useMotionTemplate stitches them into
  // a single string that is itself a MotionValue, so the whole effect stays off the
  // React render path.
  const background = useMotionTemplate`radial-gradient(${size}px circle at ${smoothX}px ${smoothY}px, color-mix(in oklab, ${color} ${opacity * 100}%, transparent), transparent 70%)`;

  return (
    <div
      ref={host}
      aria-hidden="true"
      // The overlay must never swallow the click meant for the card underneath it.
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl"
    >
      {!reducedMotion && (
        <motion.div className="absolute inset-0" style={{ background, opacity: smoothLit }} />
      )}
    </div>
  );
}
