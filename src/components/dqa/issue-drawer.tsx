"use client";

import { useMemo, useState } from "react";
import { Check as CheckIcon, Copy, Crosshair, ExternalLink } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ToleranceRuler } from "./tolerance-ruler";
import { SuppressControl } from "./suppress-control";
import { figmaNodeDeepLink } from "@/lib/figma/url";
import { formatDelta } from "@/lib/report/export";
import { useCopyToClipboard } from "@/lib/hooks";
import type { Breakpoint, Category, Check, DqaReport, Grade, Issue } from "@/lib/types";

/**
 * Slide-out detail for a single element: where it is on the page, what
 * disagrees with the design, and the CSS to close the gap.
 */

const GRADE_LABEL: Record<Grade, string> = {
  pass: "Pass",
  close: "Close",
  fix: "Fix needed",
};

const GRADE_PILL: Record<Grade, string> = {
  pass: "bg-pass/15 text-pass",
  close: "bg-close/15 text-close",
  fix: "bg-fix/15 text-fix",
};

interface IssueDrawerProps {
  issue: Issue;
  report: DqaReport;
  onClose: () => void;
  /** Called after an acceptance is added or revoked, so the caller can re-scan. */
  onSuppressionsChanged?: () => void;
}

export function IssueDrawer({ issue, report, onClose, onSuppressionsChanged }: IssueDrawerProps) {
  const { copied, copy } = useCopyToClipboard();

  // Default to everything when the element passes outright — otherwise the
  // drawer would open empty, which reads as a bug rather than as good news.
  const hasFailures = issue.checks.some((check) => check.grade !== "pass");
  const [showAll, setShowAll] = useState(!hasFailures);

  const visibleChecks = useMemo(
    () => (showAll ? issue.checks : issue.checks.filter((check) => check.grade !== "pass")),
    [issue, showAll],
  );

  const groupedChecks = useMemo(() => groupByCategory(visibleChecks), [visibleChecks]);
  const passingCount = issue.checks.filter((check) => check.grade === "pass").length;

  const cssFix = useMemo(() => buildCssFix(issue), [issue]);
  const isWeakMatch = issue.matchConfidence < 0.7;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto border-line bg-panel p-0 sm:max-w-[520px]">
        <SheetHeader className="sticky top-0 z-10 border-b border-line bg-panel/95 p-5 text-left backdrop-blur">
          <div className="flex items-center gap-2">
            <GradePill grade={issue.grade} />
            {isWeakMatch && (
              <span className="rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-muted">
                {Math.round(issue.matchConfidence * 100)}% match
              </span>
            )}
          </div>
          <SheetTitle className="font-display text-lg tracking-tight text-fg">
            {issue.elementName}
          </SheetTitle>
          <SheetDescription className="break-all font-mono text-[11px] text-muted">
            {issue.selector}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 p-5">
          <ElementCrop issue={issue} report={report} />

          {isWeakMatch && (
            <p className="rounded-lg border border-close/30 bg-close/10 p-3 text-xs leading-relaxed text-close">
              This element was paired to <strong>{issue.figmaLayerName}</strong> on weak evidence.
              Confirm it&apos;s the right layer before applying the fix.
            </p>
          )}

          <section>
            <div className="flex items-center justify-between">
              <SectionLabel>Live site vs Figma</SectionLabel>
              {hasFailures && passingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAll((previous) => !previous)}
                  className="text-[11px] text-accent underline-offset-4 hover:underline"
                >
                  {showAll ? "Only mismatches" : `Show all ${issue.checks.length} checks`}
                </button>
              )}
            </div>

            <div className="mt-2 space-y-3">
              {groupedChecks.map(([category, checks]) => (
                <div key={category} className="overflow-hidden rounded-lg border border-line">
                  <p className="border-b border-line bg-ink/40 px-3.5 py-1.5 text-[10px] uppercase tracking-[0.1em] text-muted">
                    {category}
                  </p>
                  <ul className="divide-y divide-line">
                    {checks.map((check) => (
                      <li key={check.id} className="p-3.5">
                        <CheckRow
                          check={check}
                          issue={issue}
                          breakpoint={report.meta.breakpoint}
                          onSuppressionsChanged={onSuppressionsChanged}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            {!hasFailures && (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Every measured property on this element agrees with the design, within tolerance.
              </p>
            )}
          </section>

          {cssFix && (
            <section>
              <div className="flex items-center justify-between">
                <SectionLabel>Suggested fix</SectionLabel>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => copy(cssFix)}
                  className="h-7 gap-1.5 text-accent hover:bg-accent/10 hover:text-accent"
                >
                  {copied ? <CheckIcon className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copied ? "Copied" : "Copy fix CSS"}
                </Button>
              </div>
              <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-ink p-3.5 font-mono text-[11.5px] leading-relaxed text-fg">
                <code>{cssFix}</code>
              </pre>
            </section>
          )}

          <a
            href={figmaNodeDeepLink(report.meta.fileKey, issue.figmaNodeId)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-muted transition-colors hover:text-accent"
          >
            <ExternalLink className="size-3.5" />
            <span className="truncate">Open {issue.figmaLayerName} in Figma</span>
          </a>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CheckRow({
  check,
  issue,
  breakpoint,
  onSuppressionsChanged,
}: {
  check: Check;
  issue: Issue;
  breakpoint: Breakpoint;
  onSuppressionsChanged?: () => void;
}) {
  const matches = check.grade === "pass";
  // An accepted check stays visible, greyed rather than hidden. Hiding it would
  // make the report agree with itself by omission — the exact failure a
  // suppression system exists to prevent.
  const silenced = check.suppression?.state === "active";

  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`text-[13px] ${matches ? "text-muted" : "text-fg"}`}>{check.label}</span>
        <span className="font-mono text-[11px] text-muted">
          {matches ? "match" : formatDelta(check)}
        </span>
      </div>

      {/* A passing check still shows both values — confirming 16px meets 16px is
          the point of an audit, not noise to be collapsed away. */}
      <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs">
        <ColorSwatch value={check.found} />
        <span className={matches ? "text-fg" : "text-fix"}>{check.found}</span>
        <span className="text-muted">→</span>
        <ColorSwatch value={check.expected} />
        <span className={matches ? "text-fg" : "text-pass"}>{check.expected}</span>
      </div>

      <ToleranceRuler check={check} className="mt-3" />

      <SuppressControl
        issue={issue}
        check={check}
        breakpoint={breakpoint}
        onChanged={() => onSuppressionsChanged?.()}
      />
    </>
  );
}

const CATEGORY_ORDER: Category[] = ["typography", "color", "spacing", "layout"];

function groupByCategory(checks: Check[]): Array<[Category, Check[]]> {
  return CATEGORY_ORDER.map(
    (category) => [category, checks.filter((check) => check.category === category)] as [Category, Check[]],
  ).filter(([, group]) => group.length > 0);
}

/**
 * Crops the full-page screenshot to the element with CSS transforms rather than
 * re-cutting server-side, so one screenshot serves every issue in the report.
 */
function ElementCrop({ issue, report }: { issue: Issue; report: DqaReport }) {
  const padding = 24;
  const frameWidth = 456;

  const cropWidth = issue.rect.width + padding * 2;
  const scale = Math.min(2, frameWidth / Math.max(cropWidth, 1));
  const frameHeight = Math.min(280, (issue.rect.height + padding * 2) * scale);

  return (
    <div
      className="relative overflow-hidden rounded-lg border border-line bg-ink"
      style={{ height: Math.max(frameHeight, 96) }}
    >
      <img
        src={report.screenshots.dev}
        alt=""
        className="absolute max-w-none origin-top-left"
        style={{
          width: report.meta.viewportWidth,
          transform: `scale(${scale}) translate(${-(issue.rect.x - padding)}px, ${-(issue.rect.y - padding)}px)`,
        }}
      />

      {/* Dim everything outside the element via a very large spread shadow. */}
      <div
        className="pointer-events-none absolute border border-accent"
        style={{
          left: padding * scale,
          top: padding * scale,
          width: issue.rect.width * scale,
          height: issue.rect.height * scale,
          boxShadow: "0 0 0 9999px rgb(var(--ink) / 0.55)",
        }}
      />

      <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-ink/85 px-2 py-1 font-mono text-[10px] text-muted">
        <Crosshair className="size-3" />
        {Math.round(issue.rect.width)}×{Math.round(issue.rect.height)}
      </span>
    </div>
  );
}

function buildCssFix(issue: Issue): string {
  const declarations = issue.checks
    .filter((check) => check.cssFix)
    .flatMap((check) => check.cssFix!.split("\n"))
    .map((line) => `  ${line.trim()}`);

  return declarations.length ? `${issue.selector} {\n${declarations.join("\n")}\n}` : "";
}

/** Renders a chip only when the value actually parses as a colour. */
function ColorSwatch({ value }: { value: string }) {
  if (!/^#[0-9a-f]{6,8}$/i.test(value)) return null;
  return (
    <span
      className="inline-block size-3 shrink-0 rounded-[3px] ring-1 ring-inset ring-white/20"
      style={{ background: value }}
    />
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h4 className="text-[11px] uppercase tracking-[0.12em] text-muted">{children}</h4>;
}

export function GradePill({ grade }: { grade: Grade }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-[0.08em] ${GRADE_PILL[grade]}`}>
      {GRADE_LABEL[grade]}
    </span>
  );
}
