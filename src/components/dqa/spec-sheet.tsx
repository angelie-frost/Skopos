"use client";

import { useMemo, useState } from "react";
import { Check as CheckIcon, Copy, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useCopyToClipboard } from "@/lib/hooks";
import { formatDelta } from "@/lib/report/export";
import type { Category, Check, DqaReport, Grade, Issue } from "@/lib/types";

/**
 * The spec sheet: every measurement the scan took, passing included.
 *
 * The issue list answers "what do I fix". This answers a different question —
 * "what is this element actually measuring, and does it agree with the design" —
 * which is the one you ask when auditing a spec rather than triaging a bug. That
 * distinction is why passing rows are shown by default here and hidden by
 * default there.
 *
 * Rows are grouped by element and rendered as found-vs-expected pairs so a
 * column scan reads as a comparison rather than a list of numbers.
 */

const GRADE_DOT: Record<Grade, string> = {
  pass: "bg-pass",
  close: "bg-close",
  fix: "bg-fix",
};

const GRADE_VALUE: Record<Grade, string> = {
  pass: "text-fg",
  close: "text-close",
  fix: "text-fix",
};

const CATEGORIES: Array<Category | "all"> = ["all", "typography", "color", "spacing", "layout"];

interface SpecSheetProps {
  report: DqaReport;
  onInspect: (element: Issue) => void;
}

export function SpecSheet({ report, onInspect }: SpecSheetProps) {
  const [category, setCategory] = useState<Category | "all">("all");
  const [query, setQuery] = useState("");
  const [hidePassing, setHidePassing] = useState(false);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return report.elements
      .map((element) => ({
        element,
        checks: element.checks.filter((check) => {
          if (category !== "all" && check.category !== category) return false;
          if (hidePassing && check.grade === "pass") return false;
          return true;
        }),
      }))
      .filter(({ element, checks }) => {
        if (!checks.length) return false;
        if (!needle) return true;
        return (
          element.elementName.toLowerCase().includes(needle) ||
          element.selector.toLowerCase().includes(needle) ||
          element.figmaLayerName.toLowerCase().includes(needle)
        );
      });
  }, [report.elements, category, query, hidePassing]);

  const totalChecks = rows.reduce((sum, row) => sum + row.checks.length, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by element, selector or layer"
            className="h-9 pl-9 text-xs"
          />
        </div>

        <div className="flex gap-1">
          {CATEGORIES.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setCategory(value)}
              aria-pressed={category === value}
              className={`rounded-full px-3 py-1 text-xs capitalize transition-colors ${
                category === value ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
              }`}
            >
              {value}
            </button>
          ))}
        </div>

        <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={hidePassing}
            onChange={(event) => setHidePassing(event.target.checked)}
            className="size-3.5 accent-accent"
          />
          Hide passing
        </label>
      </div>

      <p className="font-mono text-[11px] text-muted">
        {totalChecks} checks across {rows.length} elements
      </p>

      {rows.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted">
          Nothing matches those filters.
        </p>
      ) : (
        <div className="space-y-3">
          {rows.map(({ element, checks }) => (
            <ElementSpecCard
              key={element.id}
              element={element}
              checks={checks}
              onInspect={() => onInspect(element)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ElementSpecCard({
  element,
  checks,
  onInspect,
}: {
  element: Issue;
  checks: Check[];
  onInspect: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5">
        <span className={`size-1.5 shrink-0 rounded-full ${GRADE_DOT[element.grade]}`} />
        <button
          type="button"
          onClick={onInspect}
          className="truncate text-sm text-fg transition-colors hover:text-accent"
        >
          {element.elementName}
        </button>
        <code className="truncate font-mono text-[11px] text-muted">{element.selector}</code>
        <span className="ml-auto shrink-0 font-mono text-[11px] text-muted">
          ← {element.figmaLayerName}
        </span>
      </header>

      <table className="w-full">
        <thead>
          <tr className="border-b border-line text-left text-[10px] uppercase tracking-[0.1em] text-muted">
            <th className="px-4 py-1.5 font-normal">Property</th>
            <th className="px-4 py-1.5 font-normal">Live site</th>
            <th className="px-4 py-1.5 font-normal">Figma</th>
            <th className="px-4 py-1.5 text-right font-normal">Δ</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {checks.map((check) => (
            <SpecRow key={check.id} check={check} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SpecRow({ check }: { check: Check }) {
  const { copied, copy } = useCopyToClipboard(1200);
  const matches = check.grade === "pass";

  return (
    <tr className="group text-[12.5px]">
      <td className="px-4 py-2">
        <span className="flex items-center gap-2">
          <span className={`size-1.5 shrink-0 rounded-full ${GRADE_DOT[check.grade]}`} />
          <code className="font-mono text-muted">{check.property}</code>
        </span>
      </td>

      <td className="px-4 py-2">
        <ValueCell value={check.found} className={GRADE_VALUE[check.grade]} />
      </td>

      <td className="px-4 py-2">
        <span className="flex items-center gap-2">
          <ValueCell value={check.expected} className={matches ? "text-fg" : "text-pass"} />
          {check.cssFix && (
            <button
              type="button"
              onClick={() => copy(check.cssFix!)}
              title={`Copy "${check.cssFix}"`}
              className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
            >
              {copied ? (
                <CheckIcon className="size-3 text-pass" />
              ) : (
                <Copy className="size-3 text-muted hover:text-accent" />
              )}
            </button>
          )}
        </span>
      </td>

      <td className="px-4 py-2 text-right font-mono text-[11px] tnum">
        {matches ? (
          <span className="text-muted/50">match</span>
        ) : (
          <span className={GRADE_VALUE[check.grade]}>{formatDelta(check)}</span>
        )}
      </td>
    </tr>
  );
}

/** Prefixes a colour chip when the value is a hex code. */
function ValueCell({ value, className }: { value: string; className: string }) {
  const isColor = /^#[0-9a-f]{6,8}$/i.test(value);

  return (
    <span className={`flex items-center gap-1.5 font-mono ${className}`}>
      {isColor && (
        <span
          className="inline-block size-3 shrink-0 rounded-[3px] ring-1 ring-inset ring-white/20"
          style={{ background: value }}
        />
      )}
      {value}
    </span>
  );
}
