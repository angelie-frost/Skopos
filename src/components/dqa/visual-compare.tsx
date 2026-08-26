"use client";

import { useState } from "react";
import { Slider } from "@/components/ui/slider";
import { useDragPercent } from "@/lib/hooks";
import type { DqaReport } from "@/lib/types";

/**
 * Three ways to look at the same two images, because they answer different
 * questions: side-by-side for "what changed", overlay for "how far off", wipe
 * for "is this edge aligned".
 *
 * The drag behaviour is shared between the split and wipe modes via
 * `useDragPercent` — previously this file implemented it twice, and the two
 * copies had already drifted (only one cleaned up its listeners).
 */

type Mode = "split" | "overlay" | "wipe";

const MODES: Array<{ value: Mode; label: string }> = [
  { value: "split", label: "Side by side" },
  { value: "overlay", label: "Overlay" },
  { value: "wipe", label: "Wipe" },
];

const FRAME_HEIGHT = 620;

export function VisualCompare({ report }: { report: DqaReport }) {
  const [mode, setMode] = useState<Mode>("split");
  const [figmaOpacity, setFigmaOpacity] = useState(50);
  const { percent, containerRef, startDrag, onKeyDown } = useDragPercent(50);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex rounded-lg border border-line bg-panel p-1">
          {MODES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              aria-pressed={mode === value}
              className={`rounded-md px-3 py-1.5 text-xs transition-colors ${
                mode === value ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === "overlay" && (
          <div className="flex min-w-[240px] flex-1 items-center gap-3 text-xs text-muted">
            <label htmlFor="figma-opacity">Figma opacity</label>
            <Slider
              id="figma-opacity"
              value={[figmaOpacity]}
              onValueChange={([next]) => setFigmaOpacity(next)}
              max={100}
              step={1}
              className="flex-1"
            />
            <span className="w-9 text-right font-mono tnum">{figmaOpacity}%</span>
          </div>
        )}
      </div>

      {report.meta.scale !== 1 && (
        <p className="font-mono text-[11px] text-muted">
          Frame is {report.meta.figmaFrameWidth}px wide, page captured at {report.meta.viewportWidth}px
          — the Figma render is scaled ×{report.meta.scale} to align.
        </p>
      )}

      <div
        ref={containerRef}
        className="relative overflow-hidden rounded-xl border border-line bg-ink"
        style={{ height: FRAME_HEIGHT }}
      >
        {mode === "split" ? (
          <div className="flex h-full">
            <Pane label="Dev build" src={report.screenshots.dev} widthPercent={percent} />
            <Divider onPointerDown={startDrag} onKeyDown={onKeyDown} percent={percent} />
            <Pane
              label="Figma frame"
              src={report.screenshots.figma}
              widthPercent={100 - percent}
              alignRight
            />
          </div>
        ) : (
          <>
            <ScrollingImage src={report.screenshots.dev} alt="Dev build" />

            <div
              className="absolute inset-0 overflow-hidden"
              style={
                mode === "wipe"
                  ? { clipPath: `inset(0 0 0 ${percent}%)` }
                  : { opacity: figmaOpacity / 100 }
              }
            >
              <ScrollingImage src={report.screenshots.figma} alt="Figma frame" />
            </div>

            {mode === "wipe" && (
              <div className="absolute inset-y-0 left-0 w-full">
                <Divider
                  onPointerDown={startDrag}
                  onKeyDown={onKeyDown}
                  percent={percent}
                  absolute
                />
              </div>
            )}

            <Tag className="left-3 top-3">Dev build</Tag>
            <Tag className="right-3 top-3">Figma frame</Tag>
          </>
        )}
      </div>
    </div>
  );
}

function Pane({
  label,
  src,
  widthPercent,
  alignRight,
}: {
  label: string;
  src: string;
  widthPercent: number;
  alignRight?: boolean;
}) {
  return (
    <div className="relative h-full overflow-hidden" style={{ width: `${widthPercent}%` }}>
      <div className="absolute inset-0 overflow-y-auto">
        {/* The image keeps its full width and is clipped by the pane, so both
            sides stay at the same scale as the divider moves. */}
        <img
          src={src}
          alt={label}
          className="max-w-none"
          style={{
            width: `${(100 / Math.max(widthPercent, 1)) * 100}%`,
            marginLeft: alignRight ? "auto" : 0,
          }}
        />
      </div>
      <Tag className={alignRight ? "right-3 top-3" : "left-3 top-3"}>{label}</Tag>
    </div>
  );
}

function ScrollingImage({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <img src={src} alt={alt} className="w-full" />
    </div>
  );
}

function Divider({
  onPointerDown,
  onKeyDown,
  percent,
  absolute,
}: {
  onPointerDown: (event: React.PointerEvent) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  percent: number;
  absolute?: boolean;
}) {
  return (
    <div
      role="slider"
      aria-label="Comparison divider position"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={`z-10 flex w-1 shrink-0 cursor-ew-resize touch-none items-center justify-center bg-accent/50 transition-colors hover:bg-accent focus-visible:bg-accent ${
        absolute ? "absolute inset-y-0 -translate-x-1/2" : ""
      }`}
      style={absolute ? { left: `${percent}%` } : undefined}
    >
      <span className="grid h-9 w-5 place-items-center rounded-full border border-accent bg-ink text-accent">
        <svg width="9" height="11" viewBox="0 0 9 11" fill="none" aria-hidden="true">
          <path
            d="M3 1L1 5.5 3 10M6 1l2 4.5L6 10"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </span>
    </div>
  );
}

function Tag({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={`pointer-events-none absolute z-10 rounded bg-ink/85 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted backdrop-blur ${className}`}
    >
      {children}
    </span>
  );
}
