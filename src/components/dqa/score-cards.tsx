"use client";

import type { CategoryScore, Coverage } from "@/lib/types";
import { toneForScore } from "./score-dial";

/**
 * The weighted score and the four category scores that produce it.
 *
 * Layout decision worth stating: the overall card is in the same row as the
 * categories but separated by a divider and marked "weighted average". Dropped
 * into the row as a fifth equal card it reads as a peer category, which is a
 * hierarchy error — it is the *sum* of the other four, not a sibling of them.
 *
 * Every number carries its unit. The previous version showed `78` above
 * `3 to fix · 2 close · 21 pass`, and those four figures cannot be reconciled
 * by inspection: 78 is not 21/26, because a "close" earns partial credit. A
 * number a reader can't derive from the numbers beside it reads as arbitrary.
 */

const TONE_TEXT = {
  pass: "text-pass",
  close: "text-close",
  fix: "text-fix",
} as const;

const TONE_BAR = {
  pass: "bg-pass",
  close: "bg-close",
  fix: "bg-fix",
} as const;

function Segment({ count, total, className }: { count: number; total: number; className: string }) {
  if (count <= 0) return null;
  return <div className={className} style={{ width: `${(count / total) * 100}%` }} />;
}

function CategoryCard({ category }: { category: CategoryScore }) {
  const measured = category.score !== null;
  const tone = measured ? toneForScore(category.score as number) : null;
  const total = Math.max(1, category.pass + category.close + category.fix);

  return (
    <div className="surface theme-surface min-w-0 rounded-xl border border-line bg-panel p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[11px] uppercase tracking-[0.12em] text-muted">
          {category.category}
        </span>
        <span
          className={`font-display text-2xl font-semibold tnum ${tone ? TONE_TEXT[tone] : "text-muted/50"}`}
          title={measured ? undefined : "Nothing in this category was checked on this scan"}
        >
          {measured ? category.score : "—"}
        </span>
      </div>

      <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-line">
        <Segment count={category.pass} total={total} className="bg-pass" />
        <Segment count={category.close} total={total} className="bg-close" />
        <Segment count={category.fix} total={total} className="bg-fix" />
      </div>

      {/* Stated as a fraction of checks, so the bar and the caption describe the
          same quantity and the reader can see where the number comes from. */}
      <p className="mt-2 font-mono text-[11px] text-muted">
        {measured ? (
          <>
            {category.pass}/{total} checks pass
            {category.fix > 0 && <span className="text-fix"> · {category.fix} to fix</span>}
          </>
        ) : (
          "not measured"
        )}
      </p>
    </div>
  );
}

export function ScoreCards({
  score,
  categories,
  coverage,
}: {
  score: number;
  categories: CategoryScore[];
  coverage: Coverage;
}) {
  const tone = toneForScore(score);
  const measured = categories.filter((c) => c.score !== null);
  const lowCoverage = coverage.percent < 50;

  return (
    /*
     * Six tracks at `lg` gave each card roughly 180px inside a 1132px
     * container, which is narrower than the content ("Typography" plus
     * "21/26 checks pass") and where the overlap came from. The row only forms
     * at `xl`, and below that the cards stack in twos — a card that wraps
     * cleanly is better than a row that holds together at the cost of clipping.
     */
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(190px,0.95fr)_repeat(4,minmax(0,1fr))]">
      {/* The aggregate, held apart from its inputs. */}
      <div
        className={`surface theme-surface rounded-xl border p-4 sm:col-span-2 xl:col-span-1 ${
          lowCoverage ? "border-line bg-panel/60" : "border-line bg-panel"
        }`}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[11px] uppercase tracking-[0.12em] text-muted">
            Overall
          </span>
          <span
            className={`font-display text-[32px] font-semibold leading-none tnum ${
              lowCoverage ? "text-muted/40" : TONE_TEXT[tone]
            }`}
          >
            {lowCoverage ? "—" : score}
          </span>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          {lowCoverage
            ? "Withheld — too few layers matched for this to describe the page."
            : `Weighted average of the ${measured.length} categories measured.`}
        </p>
      </div>

      {categories.map((category) => (
        <CategoryCard key={category.category} category={category} />
      ))}
    </div>
  );
}
