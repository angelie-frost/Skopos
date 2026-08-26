"use client";

import { CircleCheck, CircleSlash, Search, TriangleAlert } from "lucide-react";
import type { DqaReport } from "@/lib/types";

/**
 * Score header.
 *
 * The old headline was a bare "92 / 100", which is ambiguous in a specific and
 * damaging way: it hides its denominator. Ninety-two percent of fifty-one
 * checks is a page worth shipping; ninety-two percent of four checks, on a scan
 * where only a fifth of the design matched, is a page nobody has looked at.
 * Both rendered as the same confident green number.
 *
 * Three changes:
 *
 * 1. **A verdict, not a number.** People want a decision. "Ready to review" and
 *    "Needs fixes" are decisions; 92 is a datum they then have to interpret.
 * 2. **The fraction is the primary figure.** `47 of 51 checks match` cannot be
 *    misread the way a percentage can.
 * 3. **Below 50% coverage the score is withheld entirely**, replaced by a
 *    prompt to fix the matching. A number computed from a fifth of the design
 *    is worse than no number, because it looks exactly as authoritative.
 */

const COVERAGE_FLOOR = 50;

type Verdict = "clean" | "review" | "fixes" | "insufficient";

function verdictOf(report: DqaReport): Verdict {
  if (report.coverage.percent < COVERAGE_FLOOR) return "insufficient";
  const failing = report.elements.length - report.passingCount;
  if (failing === 0) return "clean";
  const blocking = report.elements.filter((e) => e.grade === "fix").length;
  return blocking > 0 ? "fixes" : "review";
}

const VERDICT: Record<Verdict, { label: string; tone: string; icon: typeof CircleCheck }> = {
  clean: { label: "Matches the design", tone: "text-pass", icon: CircleCheck },
  review: { label: "Close — worth a look", tone: "text-close", icon: Search },
  fixes: { label: "Needs fixes", tone: "text-fix", icon: TriangleAlert },
  insufficient: { label: "Not enough matched to judge", tone: "text-muted", icon: CircleSlash },
};

export function ScoreHeader({ report }: { report: DqaReport }) {
  const verdict = verdictOf(report);
  const { label, tone, icon: Icon } = VERDICT[verdict];

  // Elements, not checks. A designer fixes elements; "15 of 25 checks" invited
  // the reader to assume 25 elements, and the two counts never reconciled.
  const toFix = report.elements.filter((e) => e.grade === "fix").length;
  const close = report.elements.filter((e) => e.grade === "close").length;
  const needsAttention = toFix + close;

  return (
    <div className="rounded-xl border border-line bg-panel p-5">
      <p className={`flex items-center gap-2 font-display text-xl font-semibold ${tone}`}>
        <Icon className="size-5" />
        {label}
      </p>

      {verdict === "insufficient" ? (
        <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-muted">
          Only {report.coverage.matched} of {report.coverage.totalFigmaNodes} design layers were paired
          with elements on the page, so any score would describe a small and unrepresentative slice.
          Check the Figma frame is the right one for this page and breakpoint, then re-scan.
        </p>
      ) : (
        <>
          <p className="mt-1.5 font-mono text-sm text-fg">
            {needsAttention === 0
              ? `All ${report.elements.length} matched elements agree with the design`
              : `${needsAttention} of ${report.elements.length} elements need attention`}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 font-mono text-[11px]">
            {toFix > 0 && <span className="text-fix">{toFix} to fix</span>}
            {close > 0 && <span className="text-close">{close} close</span>}
            <span className="text-muted">{report.passingCount} clean</span>
            {report.suppressedCount > 0 && (
              <span className="text-muted">{report.suppressedCount} accepted</span>
            )}
            <span className="ml-auto text-muted">
              {(report.meta.durationMs / 1000).toFixed(1)}s
            </span>
          </div>
        </>
      )}
    </div>
  );
}
