import { useEffect, useRef, useState } from "react";

import { usePrefersReducedMotion } from "../../lib/hooks";

/*
 * A build log that types itself out, one line after another, and loops.
 *
 * WHY A SINGLE CLOCK, NOT A CHAIN OF TIMERS
 *
 * The obvious build is a setTimeout per character that schedules the next one. It works
 * until something interrupts it: a background tab throttles timers, the component
 * re-renders, React 19 StrictMode mounts the effect twice. Then you have two chains
 * racing, or one that resumed in the wrong place, and the bug only shows on someone
 * else's machine.
 *
 * So: one rAF loop, and the state is *derived* from elapsed time rather than
 * accumulated. At any instant we can compute exactly which character should be visible
 * from the timestamp alone. Dropped frames do not drift, a paused tab catches up when
 * it wakes, and looping is `elapsed % total`. This is the same reasoning as the
 * delta-scaled smoothing in the forge strip, applied to discrete steps.
 */

export interface TypedState {
  /** Index of the line currently typing. Lines before it are complete. */
  line: number;
  /** How many characters of that line are visible. */
  chars: number;
  /** True once every line has finished, during the pause before the loop restarts. */
  settled: boolean;
}

interface Options {
  /** Milliseconds per character. */
  charMs?: number;
  /** Pause after a line completes, before the next starts. */
  linePauseMs?: number;
  /** Pause on the finished log before looping. 0 disables looping. */
  loopPauseMs?: number;
}

const DONE = { line: Number.MAX_SAFE_INTEGER, chars: 0, settled: true } as const;

export function useTypedLines(lines: string[], options: Options = {}): TypedState {
  const { charMs = 18, linePauseMs = 260, loopPauseMs = 2600 } = options;
  const reducedMotion = usePrefersReducedMotion();

  const [state, setState] = useState<TypedState>(() => ({ line: 0, chars: 0, settled: false }));

  // The lengths are all the timeline needs, and keeping them as a primitive string
  // means the effect does not restart when the parent re-renders with a new array.
  const lengths = lines.map((line) => line.length).join(",");

  const frame = useRef(0);

  useEffect(() => {
    if (reducedMotion) {
      setState(DONE);
      return;
    }

    const sizes = lengths.split(",").map(Number);
    const lineMs = sizes.map((n) => n * charMs + linePauseMs);
    const typingMs = lineMs.reduce((a, b) => a + b, 0);
    const totalMs = typingMs + loopPauseMs;

    const start = performance.now();
    let previous = -1;

    const tick = (now: number) => {
      frame.current = requestAnimationFrame(tick);

      const elapsed = loopPauseMs > 0 ? (now - start) % totalMs : Math.min(now - start, typingMs);

      if (elapsed >= typingMs) {
        // Encode "finished" as one sentinel so the equality check below still works.
        if (previous !== -2) {
          previous = -2;
          setState(DONE);
        }
        return;
      }

      let remaining = elapsed;
      let index = 0;
      while (index < lineMs.length - 1 && remaining >= lineMs[index]!) {
        remaining -= lineMs[index]!;
        index++;
      }

      const chars = Math.min(sizes[index]!, Math.floor(remaining / charMs));

      // Only re-render when the visible output actually changes -- a 60 Hz loop over a
      // 18 ms/char timeline would otherwise re-render three times per new character.
      const key = index * 100_000 + chars;
      if (key !== previous) {
        previous = key;
        setState({ line: index, chars, settled: false });
      }
    };

    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [lengths, charMs, linePauseMs, loopPauseMs, reducedMotion]);

  return state;
}

/** The blinking block cursor. CSS-animated: it must not cost a React render. */
export function Caret({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: "inline-block",
        width: "0.5em",
        height: "1em",
        marginLeft: "0.1em",
        verticalAlign: "text-bottom",
        background: "currentColor",
        animation: "forge-caret 1s steps(1) infinite",
      }}
    />
  );
}
