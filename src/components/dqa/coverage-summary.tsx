"use client";

import { Layers } from "lucide-react";
import type { Coverage } from "@/lib/types";

/**
 * Coverage summary.
 *
 * This replaced a ring chart, and the reason is worth recording: the ring
 * encoded one number in three ways — arc length, fill colour, and the numeral
 * in the middle — while costing a 180px square that pushed everything else
 * down. A donut showing a single percentage is decoration, not data density.
 * The fraction alone carries the same information and leaves room for the
 * thing designers actually asked for, which is a way *into* the unpaired
 * layers rather than a prettier count of them.
 *
 * The fraction stays the primary figure. A ratio carries its own denominator;
 * a percentage hides it, and 75% of eight layers is a very different claim
 * from 75% of eighty.
 */

function tone(percent: number): string {
  if (percent >= 70) return "text-pass";
  if (percent >= 50) return "text-close";
  return "text-fix";
}

export function CoverageSummary({
  coverage,
  onInspect,
}: {
  coverage: Coverage;
  onInspect: () => void;
}) {
  const unmatched = coverage.totalFigmaNodes - coverage.matched;

  return (
    <div className="surface theme-surface flex h-full flex-col justify-center rounded-xl border border-line bg-panel p-5">
      <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Layers matched</p>

      <p className="mt-2 font-display text-[34px] font-semibold leading-none tnum">
        <span className={tone(coverage.percent)}>{coverage.matched}</span>
        <span className="text-muted/50">/{coverage.totalFigmaNodes}</span>
      </p>

      <p className="mt-1.5 font-mono text-xs text-muted">
        {coverage.percent}% of the design was checked
      </p>

      {unmatched > 0 && (
        <>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {unmatched} layer{unmatched === 1 ? "" : "s"} couldn&apos;t be paired with anything on
            the page, so {unmatched === 1 ? "it wasn't" : "they weren't"} checked.
          </p>

          <button
            type="button"
            onClick={onInspect}
            className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs text-fg transition-colors hover:border-accent/50 hover:text-accent"
          >
            <Layers className="size-3.5" />
            View layers
          </button>
        </>
      )}

      {unmatched === 0 && coverage.totalFigmaNodes > 0 && (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Every layer in the frame was paired with an element on the page.
        </p>
      )}
    </div>
  );
}
