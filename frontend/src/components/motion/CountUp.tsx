import { useEffect } from "react";
import { motion, useSpring, useTransform } from "motion/react";

import { usePrefersReducedMotion } from "../../lib/hooks";

/*
 * A number that springs to its new value instead of jumping.
 *
 * There is a good library for this (@number-flow/react) which animates each digit
 * column like a slot machine. We do not use it: this is a dashboard, the numbers are
 * small, and `motion` already ships every piece needed. One dependency not added.
 *
 * The trick worth stealing: a MotionValue passed as a child of a motion component is
 * written straight to the DOM text node, bypassing React. The spring runs at 60 fps and
 * React re-renders zero times.
 */

export function CountUp({
  value,
  className,
  format = (n) => String(n),
}: {
  value: number;
  className?: string;
  format?: (n: number) => string;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const spring = useSpring(value, { stiffness: 90, damping: 20, mass: 0.8 });
  const text = useTransform(spring, (current) => format(Math.round(current)));

  useEffect(() => {
    // jump:true sets the value without animating, which is what reduced motion means
    // here -- the number still updates, it just does not count.
    spring.jump ? (reducedMotion ? spring.jump(value) : spring.set(value)) : spring.set(value);
  }, [spring, value, reducedMotion]);

  return <motion.span className={className}>{text}</motion.span>;
}
