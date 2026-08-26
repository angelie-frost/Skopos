"use client";

import { useState } from "react";
import { Ban, Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import type { Breakpoint, Check, Issue } from "@/lib/types";

/**
 * Accept / revoke control for a single check.
 *
 * The reason field is required and deliberately not pre-filled. An acceptance
 * with a default rationale is worth nothing six months later, when the only
 * question that matters is "did someone decide this, or did someone hide it?"
 */

interface Props {
  issue: Issue;
  check: Check;
  breakpoint: Breakpoint;
  onChanged: () => void;
}

export function SuppressControl({ issue, check, breakpoint, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [author, setAuthor] = useState("");
  const [scope, setScope] = useState<Breakpoint | "all">(breakpoint);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suppression = check.suppression;

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/suppressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          figmaNodeId: issue.figmaNodeId,
          property: check.property,
          layerName: issue.figmaLayerName,
          // The premise is stored alongside the decision. If the design later
          // specifies something else, this acceptance goes stale rather than
          // silently covering a check nobody agreed to.
          acceptedExpected: check.expected,
          acceptedFound: check.found,
          reason,
          author,
          breakpoint: scope,
          expiresAt: null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Couldn't save that.");
        return;
      }
      setOpen(false);
      setReason("");
      onChanged();
    } catch {
      setError("Couldn't reach the scanner.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      await fetch(`/api/suppressions?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  if (suppression) {
    const stale = suppression.state !== "active";
    return (
      <div
        className={`mt-2 rounded-md border px-3 py-2 text-[11px] ${
          stale ? "border-close/30 bg-close/10" : "border-line bg-ink/40"
        }`}
      >
        <div className="flex items-start gap-2">
          {stale ? (
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-close" />
          ) : (
            <Ban className="mt-0.5 size-3.5 shrink-0 text-muted" />
          )}
          <div className="min-w-0 flex-1">
            <p className={stale ? "text-close" : "text-muted"}>
              {stale
                ? suppression.state === "expired"
                  ? "This acceptance has expired and is no longer silencing the check."
                  : `Accepted when the design specified ${suppression.premiseWas}. It now specifies ${check.expected}, so this decision no longer applies.`
                : "Accepted deviation — excluded from the score."}
            </p>
            <p className="mt-1 text-fg/80">“{suppression.reason}”</p>
            <p className="mt-0.5 text-muted">
              {suppression.author} · {new Date(suppression.createdAt).toLocaleDateString()}
            </p>
          </div>
          <button
            type="button"
            onClick={() => revoke(suppression.id)}
            disabled={busy}
            className="flex shrink-0 items-center gap-1 text-muted hover:text-fg"
            title="Remove this acceptance"
          >
            <RotateCcw className="size-3" />
            Revoke
          </button>
        </div>
      </div>
    );
  }

  if (check.grade === "pass") return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1.5 flex items-center gap-1 text-[11px] text-muted transition-colors hover:text-fg"
      >
        <Ban className="size-3" />
        Accept this deviation
      </button>
    );
  }

  return (
    <div className="mt-2 space-y-2 rounded-md border border-line bg-ink/40 p-3">
      <p className="text-[11px] text-muted">
        Silences <span className="font-mono text-fg">{check.property}</span> on this layer while the
        design still specifies <span className="font-mono text-fg">{check.expected}</span>.
      </p>

      <textarea
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Why is this correct as built? e.g. raised to 44px to meet the tap-target minimum"
        rows={2}
        className="w-full rounded border border-line bg-panel px-2 py-1.5 text-xs text-fg placeholder:text-muted/60 focus:outline-none focus:ring-1 focus:ring-accent"
      />

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={author}
          onChange={(event) => setAuthor(event.target.value)}
          placeholder="Your name"
          className="w-32 rounded border border-line bg-panel px-2 py-1 text-xs text-fg placeholder:text-muted/60 focus:outline-none focus:ring-1 focus:ring-accent"
        />

        <select
          value={scope}
          onChange={(event) => setScope(event.target.value as Breakpoint | "all")}
          className="rounded border border-line bg-panel px-2 py-1 text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent"
          title="Padding can be right at 1440 and wrong at 390 — scope the acceptance accordingly"
        >
          <option value={breakpoint}>{breakpoint} only</option>
          <option value="all">All breakpoints</option>
        </select>

        <button
          type="button"
          onClick={accept}
          disabled={busy || reason.trim().length < 4}
          className="ml-auto flex items-center gap-1.5 rounded bg-accent/15 px-2.5 py-1 text-xs text-accent disabled:opacity-40"
        >
          {busy && <Loader2 className="size-3 animate-spin" />}
          Accept
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-xs text-muted hover:text-fg"
        >
          Cancel
        </button>
      </div>

      {error && <p className="text-[11px] text-fix">{error}</p>}

      <p className="text-[11px] text-muted/70">
        Written to <span className="font-mono">.skopos/suppressions.json</span> — commit it so the
        team shares the decision and it shows up in review.
      </p>
    </div>
  );
}
