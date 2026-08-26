"use client";

import { useMemo, useState } from "react";
import type { DqaReport, Grade, Issue } from "@/lib/types";

/**
 * Error map — where the findings are, on the page.
 *
 * An SVG overlay rather than absolutely-positioned divs: the viewBox handles
 * scaling, so no coordinate maths is done against a responsive image and the
 * markers stay crisp at any zoom. A hardcoded scale divisor is exactly the bug
 * that made an earlier version of this feature point at the wrong elements on
 * every breakpoint but one.
 *
 * The image is evidence, not comparison. Nothing here is diffed against a
 * baseline — every finding was already proven numerically by the engine, and
 * this only saves someone hunting down a long page for the element.
 *
 * Two problems that make a naive version unusable:
 *
 * **Nesting.** A section fails, and so does the heading inside it. Draw both and
 * you get stacked translucent reds until the page is a solid block. Only the
 * deepest failing element in any ancestor chain is drawn.
 *
 * **Scale.** A full-width hero rect tints a third of the page for one wrong
 * font-size. Opacity falls off with area, so large containers barely register
 * while a small mis-styled button reads clearly.
 */

const STROKE: Record<Grade, string> = {
  fix: "rgb(var(--fix))",
  close: "rgb(var(--close))",
  pass: "rgb(var(--pass))",
};

interface Marker {
  issue: Issue;
  opacity: number;
}

export function ErrorMap({
  report,
  onSelect,
}: {
  report: DqaReport;
  onSelect: (issue: Issue) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [showAccepted, setShowAccepted] = useState(false);

  const pageWidth = report.meta.viewportWidth;
  const pageHeight = report.screenshots.devHeight || 1;

  const markers = useMemo<Marker[]>(() => {
    const failing = report.elements.filter(
      (element) =>
        element.grade !== "pass" ||
        (showAccepted && element.suppressedCount > 0),
    );

    // Drop any element that has a failing descendant — the child is the more
    // precise location, and drawing both just stacks tint.
    const deepest = failing.filter(
      (element) =>
        !failing.some(
          (other) =>
            other.id !== element.id &&
            other.rect.x >= element.rect.x &&
            other.rect.y >= element.rect.y &&
            other.rect.x + other.rect.width <= element.rect.x + element.rect.width &&
            other.rect.y + other.rect.height <= element.rect.y + element.rect.height,
        ),
    );

    const pageArea = pageWidth * pageHeight;
    return deepest.map((issue) => {
      const share = (issue.rect.width * issue.rect.height) / pageArea;
      // Large containers fade toward nothing; small elements stay legible.
      const opacity = Math.max(0.05, Math.min(0.24, 0.24 - share * 1.6));
      return { issue, opacity };
    });
  }, [report.elements, showAccepted, pageWidth, pageHeight]);

  const active = markers.find((m) => m.issue.id === hovered);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>
          {markers.length} finding{markers.length === 1 ? "" : "s"} located on the page
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm" style={{ background: "rgb(var(--fix))" }} /> fix
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm" style={{ background: "rgb(var(--close))" }} /> close
        </span>
        {report.suppressedCount > 0 && (
          <label className="ml-auto flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={showAccepted}
              onChange={(event) => setShowAccepted(event.target.checked)}
              className="size-3.5 accent-accent"
            />
            Show accepted
          </label>
        )}
      </div>

      <div className="relative overflow-hidden rounded-xl border border-line bg-ink">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={report.screenshots.dev}
          alt="Page under review"
          className="block w-full"
          draggable={false}
        />

        <svg
          viewBox={`0 0 ${pageWidth} ${pageHeight}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full"
          role="group"
          aria-label="Finding locations"
        >
          {markers.map(({ issue, opacity }) => {
            const isHovered = hovered === issue.id;
            const accepted = issue.grade === "pass" && issue.suppressedCount > 0;
            return (
              <g key={issue.id}>
                <rect
                  x={issue.rect.x}
                  y={issue.rect.y}
                  width={Math.max(2, issue.rect.width)}
                  height={Math.max(2, issue.rect.height)}
                  fill={accepted ? "transparent" : STROKE[issue.grade]}
                  fillOpacity={isHovered ? opacity * 2 : opacity}
                  stroke={accepted ? "rgb(var(--muted))" : STROKE[issue.grade]}
                  strokeWidth={isHovered ? 3 : 1.5}
                  strokeDasharray={accepted ? "6 4" : undefined}
                  vectorEffect="non-scaling-stroke"
                  className="cursor-pointer"
                  onMouseEnter={() => setHovered(issue.id)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => onSelect(issue)}
                >
                  <title>
                    {issue.elementName} — {issue.checks.filter((c) => c.grade !== "pass").length}{" "}
                    issue(s)
                  </title>
                </rect>
              </g>
            );
          })}
        </svg>

        {/* Hover card, positioned in CSS percentages so it tracks the image at
            any rendered size without a resize observer. */}
        {active && (
          <div
            className="pointer-events-none absolute z-10 max-w-64 rounded-lg border border-line bg-panel/95 p-2.5 shadow-xl backdrop-blur"
            style={{
              left: `${Math.min(70, (active.issue.rect.x / pageWidth) * 100)}%`,
              top: `${Math.min(92, ((active.issue.rect.y + active.issue.rect.height) / pageHeight) * 100)}%`,
            }}
          >
            <p className="truncate text-xs font-medium text-fg">{active.issue.elementName}</p>
            <p className="mt-0.5 truncate font-mono text-[10px] text-muted">
              {active.issue.figmaLayerName}
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {active.issue.checks
                .filter((c) => c.grade !== "pass")
                .slice(0, 4)
                .map((c) => (
                  <li key={c.id} className="font-mono text-[10px] text-muted">
                    <span className={c.grade === "fix" ? "text-fix" : "text-close"}>{c.property}</span>{" "}
                    {c.found} → {c.expected}
                  </li>
                ))}
            </ul>
          </div>
        )}
      </div>

      <p className="text-[11px] leading-relaxed text-muted">
        Click any region to open its detail. Nested elements are collapsed to the deepest failing one,
        and large containers are tinted lightly so a single wrong value on a full-width section doesn&apos;t
        obscure everything inside it.
      </p>
    </div>
  );
}
