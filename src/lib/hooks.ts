"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Hooks shared across the report components. These were previously inline in
 * score-dial and visual-compare — the drag logic in particular existed twice in
 * the same file, once for the split pane and once for the wipe handle.
 */

/**
 * Counts from 0 to `target` on mount and on change.
 *
 * Respects prefers-reduced-motion by jumping straight to the value: a score
 * animating in is decorative, and for anyone who has asked the OS to stop
 * moving things it's just noise.
 */
export function useCountUp(target: number, durationMs = 700): number {
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setValue(target);
      return;
    }

    let frame = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
      setValue(Math.round(target * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs]);

  return value;
}

/**
 * Horizontal drag as a percentage of a container's width.
 *
 * Pointer events (not mouse) so it works with touch and pen. Listeners go on
 * `window` rather than the handle, because a fast drag outruns the element and
 * the gesture would otherwise stall the moment the cursor leaves it.
 */
export function useDragPercent(initial = 50) {
  const [percent, setPercent] = useState(initial);
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = useCallback((clientX: number) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const next = ((clientX - box.left) / box.width) * 100;
    setPercent(Math.max(0, Math.min(100, next)));
  }, []);

  const startDrag = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      draggingRef.current = true;
      updateFromClientX(event.clientX);

      const onMove = (e: PointerEvent) => {
        if (draggingRef.current) updateFromClientX(e.clientX);
      };
      const onUp = () => {
        draggingRef.current = false;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [updateFromClientX],
  );

  /** Arrow keys move the divider, so the comparison isn't mouse-only. */
  const onKeyDown = useCallback((event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 2;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setPercent((p) => Math.max(0, p - step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setPercent((p) => Math.min(100, p + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      setPercent(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setPercent(100);
    }
  }, []);

  return { percent, setPercent, containerRef, startDrag, onKeyDown };
}

/**
 * localStorage read/write that survives SSR and private-mode quota errors.
 *
 * `legacyKey` exists so a rename doesn't silently discard what the user already
 * stored: the old key is read once, written under the new one, then removed.
 */
export function useLocalStorage(
  key: string,
  initial = "",
  legacyKey?: string,
): [string, (value: string) => void] {
  const [value, setValue] = useState(initial);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored !== null) {
        setValue(stored);
        return;
      }

      if (legacyKey) {
        const legacy = window.localStorage.getItem(legacyKey);
        if (legacy !== null) {
          window.localStorage.setItem(key, legacy);
          window.localStorage.removeItem(legacyKey);
          setValue(legacy);
        }
      }
    } catch {
      // Private browsing or a blocked-storage policy. Fall back to in-memory.
    }
  }, [key, legacyKey]);

  const update = useCallback(
    (next: string) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        /* non-fatal — the value still works for this session */
      }
    },
    [key],
  );

  return [value, update];
}

/** Copy-to-clipboard with a self-resetting "copied" flag. */
export function useCopyToClipboard(resetMs = 1600) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), resetMs);
        return true;
      } catch {
        return false;
      }
    },
    [resetMs],
  );

  return { copied, copy };
}
