"use client";

import type { Check } from "@/lib/types";

/**
 * The tolerance ruler — the one piece of this UI that isn't a table.
 *
 * "+6px" tells you the size of a deviation but not whether it matters. This
 * draws the deviation against its own tolerance bands: spec at centre, the pass
 * band as the tinted centre zone, the close band flanking it, and a caliper
 * tick where the built value landed. Severity reads at a glance without knowing
 * any of the thresholds.
 *
 * Renders nothing for non-numeric checks (font-family, text-transform), where
 * there's no axis to place a value on.
 */

const TONE_TEXT = { pass: "text-pass", close: "text-close", fix: "text-fix" } as const;
const TONE_BG = { pass: "bg-pass", close: "bg-close", fix: "bg-fix" } as const;

export function ToleranceRuler({ check, className = "" }: { check: Check; className?: string }) {
  if (check.delta === null || check.closeBand === null || check.fixBand === null) return null;

  // The ruler spans ±(fixBand × 1.6) so a value well past "fix" reads as
  // off-scale rather than pinning silently to the edge.
  const range = check.fixBand * 1.6;
  if (range <= 0) return null;

  const isOffScale = Math.abs(check.delta) > range;
  const clamped = Math.max(-range, Math.min(range, check.delta));

  const passHalfWidth = (check.closeBand / range) * 50;
  const closeHalfWidth = ((check.fixBand - check.closeBand) / range) * 50;
  const tickPercent = 50 + (clamped / range) * 50;

  return (
    <div className={`select-none ${className}`}>
      <div className="relative h-9">
        <div className="absolute inset-x-0 top-3 h-3 overflow-hidden rounded-[3px] bg-line">
          <div className="absolute inset-0 bg-fix/15" />
          <div
            className="absolute top-0 h-full bg-close/20"
            style={{
              left: `${50 - passHalfWidth - closeHalfWidth}%`,
              width: `${(passHalfWidth + closeHalfWidth) * 2}%`,
            }}
          />
          <div
            className="absolute top-0 h-full bg-pass/25"
            style={{ left: `${50 - passHalfWidth}%`, width: `${passHalfWidth * 2}%` }}
          />
        </div>

        {/* Spec line at centre. */}
        <div className="absolute left-1/2 top-1.5 h-6 w-px -translate-x-1/2 bg-fg/45" />

        {/* Caliper tick at the measured value. */}
        <div
          className="absolute top-0 flex -translate-x-1/2 flex-col items-center transition-[left] duration-300 ease-out"
          style={{ left: `${tickPercent}%` }}
        >
          <span className={`font-mono text-[10px] leading-none tnum ${TONE_TEXT[check.grade]}`}>
            {isOffScale ? "…" : ""}
            {check.delta > 0 ? "+" : ""}
            {check.delta}
          </span>
          <span className={`mt-1 h-6 w-[2px] rounded-full ${TONE_BG[check.grade]}`} />
        </div>
      </div>

      <div className="flex justify-between font-mono text-[10px] text-muted">
        <span>−{check.fixBand}</span>
        <span className="text-fg/60">spec</span>
        <span>+{check.fixBand}</span>
      </div>
    </div>
  );
}
