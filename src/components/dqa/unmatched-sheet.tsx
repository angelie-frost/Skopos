"use client";

import { useMemo, useState } from "react";
import { FileCode2, Frame, Search } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import type { UnmatchedNode } from "@/lib/types";

/**
 * Unpaired layers.
 *
 * The report used to state a count and stop there — "61 layers couldn't be
 * paired" — which is the single least actionable sentence it produced. That
 * number is also the trustworthiness signal for everything else on screen: if
 * two thirds of the frame went unchecked, the score describes a slice nobody
 * chose. Leaving it un-openable meant a designer could see that something was
 * wrong and had no route to finding out what.
 *
 * Each entry carries *why* it went unpaired, because the three reasons have
 * genuinely different fixes:
 *
 *   no-candidate       Nothing of a compatible role was anywhere near it.
 *                      Usually the frame and the page disagree structurally —
 *                      wrong frame, wrong breakpoint, or a section that simply
 *                      isn't built yet.
 *
 *   below-threshold    Something was close but not close enough to trust.
 *                      The near-miss name and score are shown, which is often
 *                      enough to see that the pairing is in fact correct and
 *                      the tolerance is too strict.
 *
 *   claimed-by-another A qualifying candidate existed but a stronger pair took
 *                      it first. Common with repeated components, where one
 *                      card wins the match and its three siblings are orphaned.
 */

const REASON_LABEL: Record<UnmatchedNode["reason"], string> = {
  "no-candidate": "Nothing comparable nearby",
  "below-threshold": "Close, but below the match threshold",
  "claimed-by-another": "A stronger pair claimed the counterpart",
};

const REASON_HINT: Record<UnmatchedNode["reason"], string> = {
  "no-candidate":
    "Usually means the frame and the page disagree structurally — check you've pointed at the right frame for this breakpoint, or that this section is actually built.",
  "below-threshold":
    "If the near-miss below looks correct, the pairing is right and the threshold is too strict for this page.",
  "claimed-by-another":
    "Common with repeated components: one instance wins the match and its siblings are left over.",
};

function SourceIcon({ source }: { source: UnmatchedNode["source"] }) {
  return source === "figma" ? (
    <Frame className="size-3.5 shrink-0 text-accent" />
  ) : (
    <FileCode2 className="size-3.5 shrink-0 text-muted" />
  );
}

function LayerRow({ node }: { node: UnmatchedNode }) {
  return (
    <li className="border-b border-line py-3 last:border-0">
      <div className="flex items-start gap-2">
        <span className="mt-0.5">
          <SourceIcon source={node.source} />
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-fg">{node.name}</p>

          {node.text && (
            <p className="mt-0.5 truncate text-xs text-muted">&ldquo;{node.text}&rdquo;</p>
          )}

          <p className="mt-1 font-mono text-[10px] text-muted">
            {node.role} · {Math.round(node.rect.width)}×{Math.round(node.rect.height)} at{" "}
            {Math.round(node.rect.x)},{Math.round(node.rect.y)}
          </p>

          <p className="mt-1.5 text-[11px] text-close">{REASON_LABEL[node.reason]}</p>

          {node.nearest && (
            <p className="mt-0.5 font-mono text-[10px] text-muted">
              closest: {node.nearest.name} ({Math.round(node.nearest.confidence * 100)}%)
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

export function UnmatchedSheet({
  unmatched,
  open,
  onClose,
}: {
  unmatched: UnmatchedNode[];
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [side, setSide] = useState<"figma" | "dom">("figma");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return unmatched
      .filter((node) => node.source === side)
      .filter((node) => !q || `${node.name} ${node.text ?? ""}`.toLowerCase().includes(q));
  }, [unmatched, side, query]);

  const figmaCount = unmatched.filter((n) => n.source === "figma").length;
  const domCount = unmatched.filter((n) => n.source === "dom").length;

  // Grouped so the fix is legible: twenty layers sharing one reason is one
  // problem to solve, not twenty.
  const grouped = useMemo(() => {
    const map = new Map<UnmatchedNode["reason"], UnmatchedNode[]>();
    for (const node of filtered) {
      const list = map.get(node.reason);
      if (list) list.push(node);
      else map.set(node.reason, [node]);
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [filtered]);

  if (!open) return null;

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto border-line bg-panel p-0 sm:max-w-[520px]"
      >
        <SheetHeader className="sticky top-0 z-10 border-b border-line bg-panel/95 p-5 text-left backdrop-blur">
          <SheetTitle className="font-display text-lg tracking-tight text-fg">
            Unpaired layers
          </SheetTitle>
          <SheetDescription className="text-[11px] leading-relaxed text-muted">
            These weren&apos;t compared against anything. Nothing here is a pass or a fail — it&apos;s
            the part of the scan with no result, which is why the matched count matters as much as
            the score.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 p-5">

        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setSide("figma")}
            className={`flex-1 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
              side === "figma" ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg"
            }`}
          >
            <span className="block font-medium">In Figma, not on the page</span>
            <span className="font-mono text-[11px] opacity-70">{figmaCount} layers</span>
          </button>

          <button
            type="button"
            onClick={() => setSide("dom")}
            className={`flex-1 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
              side === "dom" ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg"
            }`}
          >
            <span className="block font-medium">On the page, not in Figma</span>
            <span className="font-mono text-[11px] opacity-70">{domCount} elements</span>
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-muted">
          {side === "figma"
            ? "Design layers with no counterpart in the build. Either not implemented yet, or the matcher couldn't recognise the element that represents them."
            : "Page elements with no counterpart in the design. Often legitimate — cookie banners, chat widgets, and wrappers the design never specified."}
        </p>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by name or copy…"
            className="h-8 pl-8 text-xs"
          />
        </div>

        {grouped.length === 0 && (
          <p className="py-8 text-center text-xs text-muted">
            {query ? "Nothing matches that filter." : "Nothing unpaired on this side."}
          </p>
        )}

        {grouped.map(([reason, nodes]) => (
          <section key={reason}>
            <h3 className="text-[11px] font-medium uppercase tracking-[0.1em] text-muted">
              {REASON_LABEL[reason]} · {nodes.length}
            </h3>
            <p className="mt-1 text-[11px] leading-relaxed text-muted/80">{REASON_HINT[reason]}</p>
            <ul className="mt-2">
              {nodes.map((node) => (
                <LayerRow key={`${node.source}-${node.id}`} node={node} />
              ))}
            </ul>
          </section>
        ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
