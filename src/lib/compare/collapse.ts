import type { SpecNode } from "../types";
import type { MatchPair } from "./match";

/**
 * Text-wrapper collapse.
 *
 * Figma and the DOM disagree about where a small labelled box lives, and the
 * disagreement is off by exactly one level:
 *
 *   Figma:  Pill (FRAME — fill, corner radius, padding, stroke)
 *             └─ "Section 1" (TEXT — the words)
 *
 *   DOM:    <span class="badge">Section 1</span>
 *             ^ fill, radius, padding, stroke AND the words, on ONE element
 *
 * The matcher pairs on text, so the span pairs with the TEXT layer — which is
 * the only Figma node carrying those words. Everything then compares against
 * the wrong box:
 *
 *   width   75.5px vs 56px    the span is the pill; the TEXT is just the words
 *   left    64px vs 74px      the 10px difference is the pill's left padding
 *   border  present vs none   the stroke is on the frame, not the text
 *
 * And the checks that should have run never appear at all, because a TEXT node
 * has no fill, no radius and no padding to compare. A report with no
 * background check on a coloured pill looks like a passing pill.
 *
 * The fix is to merge: keep the TEXT node's typography, take the wrapper's box
 * properties, and compare that against the single DOM element that renders
 * both. One pair, one row in the report, every check against the right value.
 *
 * The decision is measured rather than assumed — whichever of the two Figma
 * rects the DOM element actually resembles wins. A `<span>` that really is just
 * words keeps matching the TEXT node and is left alone.
 */

export function collapseTextWrappers(
  pairs: MatchPair[],
  figmaNodes: SpecNode[],
): { pairs: MatchPair[]; collapsed: number } {
  const byId = new Map(figmaNodes.map((n) => [n.id, n]));

  // Child counts, so a wrapper can be distinguished from a real container that
  // happens to hold one visible child among several hidden ones.
  const childCount = new Map<string, number>();
  for (const node of figmaNodes) {
    if (!node.parentId) continue;
    childCount.set(node.parentId, (childCount.get(node.parentId) ?? 0) + 1);
  }

  let collapsed = 0;

  const next = pairs.map((pair) => {
    if (pair.figma.role !== "text") return pair;
    if (!pair.figma.parentId) return pair;

    const wrapper = byId.get(pair.figma.parentId);
    if (!wrapper) return pair;

    // A wrapper holds exactly this one thing. A frame with siblings is a real
    // container and its children match on their own merits.
    if ((childCount.get(wrapper.id) ?? 0) !== 1) return pair;

    // The wrapper must actually be a box — a group that merely encloses the
    // text at the same size has nothing to contribute.
    const addsBox =
      wrapper.rect.width > pair.figma.rect.width + 1 ||
      wrapper.rect.height > pair.figma.rect.height + 1 ||
      wrapper.backgroundColor != null ||
      (wrapper.borderWidth ?? 0) > 0 ||
      wrapper.borderRadius != null;
    if (!addsBox) return pair;

    // Measured, not assumed: compare the DOM element's width against both
    // candidates and keep whichever it resembles. A span that is genuinely just
    // words stays paired with the TEXT node.
    const textFit = Math.abs(pair.dom.rect.width - pair.figma.rect.width);
    const wrapperFit = Math.abs(pair.dom.rect.width - wrapper.rect.width);
    if (wrapperFit >= textFit) return pair;

    collapsed++;

    // Typography and text come from the TEXT node; the box comes from the
    // wrapper. `id` stays the TEXT node's so accepted deviations keyed on it
    // survive the change.
    // Explicit rather than a field loop: the type checker then guarantees every
    // box property is carried over, and a new one added to SpecNode later
    // fails to compile here instead of being silently left behind.
    const merged: SpecNode = {
      ...pair.figma,
      name: wrapper.name || pair.figma.name,
      rect: wrapper.rect,
      backgroundColor: wrapper.backgroundColor,
      borderColor: wrapper.borderColor,
      borderWidth: wrapper.borderWidth,
      borderRadius: wrapper.borderRadius,
      border: wrapper.border,
      strokeAlign: wrapper.strokeAlign,
      shadows: wrapper.shadows,
      spacing: wrapper.spacing,
      layoutMode: wrapper.layoutMode,
    };

    return { ...pair, figma: merged };
  });

  return { pairs: next, collapsed };
}
