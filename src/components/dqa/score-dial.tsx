"use client";

import { useCountUp } from "@/lib/hooks";
import type { CategoryScore, Grade } from "@/lib/types";

/**
 * A segmented dial rather than a smooth donut. Sixty discrete ticks read as an
 * instrument face, and — more usefully — make a two-point change legible, which
 * a continuous arc does not.
 */

const SEGMENTS = 60;
const SWEEP_DEGREES = 270; // the 90° gap at the bottom is where the caption sits

/** One place decides what a score looks like, so the dial and cards agree. */
export function toneForScore(score: number): Grade {
  if (score >= 90) return "pass";
  if (score >= 70) return "close";
  return "fix";
}

const TONE_TEXT: Record<Grade, string> = {
  pass: "text-pass",
  close: "text-close",
  fix: "text-fix",
};

const TONE_STROKE: Record<Grade, string> = {
  pass: "stroke-pass",
  close: "stroke-close",
  fix: "stroke-fix",
};

interface ScoreDialProps {
  score: number;
  size?: number;
  caption?: string;
}

export function ScoreDial({ score, size = 168, caption = "out of 100" }: ScoreDialProps) {
  const shown = useCountUp(score);
  const tone = toneForScore(score);

  const center = size / 2;
  const outerRadius = center - 6;
  const innerRadius = outerRadius - 16;
  const litSegments = Math.round((shown / 100) * SEGMENTS);

  return (
    <div
      className="relative"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Overall design quality score: ${score} ${caption}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, index) => {
          const fraction = index / (SEGMENTS - 1);
          const degrees = -SWEEP_DEGREES / 2 - 90 + fraction * SWEEP_DEGREES;
          const radians = degrees * (Math.PI / 180);

          const isLit = index < litSegments;
          const isMajor = index % 10 === 0;
          const start = isMajor ? innerRadius - 4 : innerRadius;

          return (
            <line
              key={index}
              x1={center + Math.cos(radians) * start}
              y1={center + Math.sin(radians) * start}
              x2={center + Math.cos(radians) * outerRadius}
              y2={center + Math.sin(radians) * outerRadius}
              className={isLit ? TONE_STROKE[tone] : "stroke-line"}
              strokeWidth={isMajor ? 2.5 : 1.5}
              strokeLinecap="round"
            />
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`font-display text-[44px] font-semibold leading-none tracking-tight tnum ${TONE_TEXT[tone]}`}>
          {shown}
        </span>
        <span className="mt-1 text-[11px] uppercase tracking-[0.14em] text-muted">{caption}</span>
      </div>
    </div>
  );
}

export function CategoryCard({ category }: { category: CategoryScore }) {
  // A category with no checks is unmeasured, not perfect. A dash rather than a
  // number stops a designer reading "100" off something never exercised.
  const measured = category.score !== null;
  const tone = measured ? toneForScore(category.score as number) : "pass";
  const total = Math.max(1, category.pass + category.close + category.fix);

  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-baseline justify-between">
        <span className="text-[11px] uppercase tracking-[0.12em] text-muted">{category.category}</span>
        <span
          className={`font-display text-2xl font-semibold tnum ${measured ? TONE_TEXT[tone] : "text-muted/50"}`}
          title={measured ? undefined : "Nothing in this category was checked on this scan"}
        >
          {measured ? category.score : "—"}
        </span>
      </div>

      {/* Stacked proportion bar — shows the composition, not just the score. */}
      <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-line">
        <Segment count={category.pass} total={total} className="bg-pass" />
        <Segment count={category.close} total={total} className="bg-close" />
        <Segment count={category.fix} total={total} className="bg-fix" />
      </div>

      <p className="mt-2 font-mono text-[11px] text-muted">
        {category.fix} to fix · {category.close} close · {category.pass} pass
      </p>
    </div>
  );
}

function Segment({ count, total, className }: { count: number; total: number; className: string }) {
  if (count <= 0) return null;
  return <div className={className} style={{ width: `${(count / total) * 100}%` }} />;
}
