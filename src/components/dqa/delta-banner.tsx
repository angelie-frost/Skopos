"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Clock, Minus } from "lucide-react";
import type { RunDelta } from "@/lib/types";

/**
 * Change since the previous scan.
 *
 * The most common action after filing DQA issues is re-checking them, and
 * without this that comparison happens by eye across two reports. The four
 * buckets exist because they carry different instructions:
 *
 *   fixed        gone since last time — confirm and close the ticket
 *   introduced   new since last time — a regression, and the most urgent thing
 *                on the page even when the overall score improved
 *   changed      still failing, but the number moved — someone is working on
 *                it, and rolling this into "still broken" hides that
 *   unchanged    untouched
 *
 * Findings are keyed on Figma node + property rather than on a DOM id, because
 * DOM ids here are positional and shift the moment a section is inserted above.
 */

function relative(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function Delta({ value, suffix = "" }: { value: number; suffix?: string }) {
  if (value === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-muted">
        <Minus className="size-3" />0{suffix}
      </span>
    );
  }
  const up = value > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 ${up ? "text-pass" : "text-fix"}`}>
      {up ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
      {Math.abs(value)}
      {suffix}
    </span>
  );
}

export function DeltaBanner({ delta }: { delta: RunDelta }) {
  const [open, setOpen] = useState(false);

  const hasDetail =
    delta.fixed.length > 0 || delta.introduced.length > 0 || delta.changed.length > 0;

  return (
    <div className="surface theme-surface rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-xs">
        <span className="inline-flex items-center gap-1.5 text-muted">
          <Clock className="size-3.5" />
          Since {relative(delta.previousAt)}
        </span>

        <span className="font-mono">
          score <Delta value={delta.scoreDelta} />
        </span>
        <span className="font-mono">
          coverage <Delta value={delta.coverageDelta} suffix="%" />
        </span>

        <span className="h-3 w-px bg-line" aria-hidden />

        {delta.fixed.length > 0 && (
          <span className="text-pass">{delta.fixed.length} fixed</span>
        )}
        {delta.introduced.length > 0 && (
          <span className="text-fix">{delta.introduced.length} new</span>
        )}
        {delta.changed.length > 0 && (
          <span className="text-close">{delta.changed.length} moved</span>
        )}
        {!hasDetail && <span className="text-muted">nothing changed</span>}

        {hasDetail && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="ml-auto inline-flex items-center gap-1 text-muted transition-colors hover:text-fg"
          >
            <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
            {open ? "Hide" : "What changed"}
          </button>
        )}
      </div>

      {open && hasDetail && (
        <div className="space-y-4 border-t border-line px-4 py-3">
          {delta.introduced.length > 0 && (
            <section>
              {/* First, deliberately. A regression matters more than a fix,
                  and can hide behind an improved overall score. */}
              <h4 className="text-[11px] font-medium uppercase tracking-[0.1em] text-fix">
                New since last scan — {delta.introduced.length}
              </h4>
              <ul className="mt-1.5 space-y-1">
                {delta.introduced.map((f) => (
                  <li key={f.key} className="text-xs">
                    <span className="text-fg">{f.element}</span>{" "}
                    <span className="text-muted">— {f.label}:</span>{" "}
                    <span className="font-mono text-fix">{f.found}</span>{" "}
                    <span className="font-mono text-muted">vs {f.expected}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {delta.changed.length > 0 && (
            <section>
              <h4 className="text-[11px] font-medium uppercase tracking-[0.1em] text-close">
                Still off, but the value moved — {delta.changed.length}
              </h4>
              <ul className="mt-1.5 space-y-1">
                {delta.changed.map((f) => (
                  <li key={f.key} className="text-xs">
                    <span className="text-fg">{f.element}</span>{" "}
                    <span className="text-muted">— {f.label}:</span>{" "}
                    <span className="font-mono text-muted line-through">{f.was}</span>{" "}
                    <span className="font-mono text-close">{f.now}</span>{" "}
                    <span className="font-mono text-muted">target {f.expected}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {delta.fixed.length > 0 && (
            <section>
              <h4 className="text-[11px] font-medium uppercase tracking-[0.1em] text-pass">
                Fixed — {delta.fixed.length}
              </h4>
              <ul className="mt-1.5 space-y-1">
                {delta.fixed.map((f) => (
                  <li key={f.key} className="text-xs text-muted">
                    <span className="text-fg/80">{f.element}</span> — {f.label} (was{" "}
                    <span className="font-mono">{f.found}</span>)
                  </li>
                ))}
              </ul>
            </section>
          )}

          <p className="text-[11px] text-muted">
            {delta.unchanged} finding{delta.unchanged === 1 ? "" : "s"} unchanged. Accepted
            deviations are excluded from this comparison.
          </p>
        </div>
      )}
    </div>
  );
}
