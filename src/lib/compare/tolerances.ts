import type { Category } from "../types";

/**
 * Every threshold in the product lives here. Teams argue about these numbers,
 * so they're data rather than scattered literals — a future settings panel
 * writes to this shape and nothing else changes.
 *
 * `close` = the top of the "worth knowing" band. `fix` = the top of the ruler;
 * anything beyond clips to the end.
 */
export interface Tolerances {
  typography: {
    fontSizePx: { close: number; fix: number };
    lineHeightPx: { close: number; fix: number };
    letterSpacingPx: { close: number; fix: number };
    /** Weight steps (100 = one step). */
    fontWeight: { close: number; fix: number };
  };
  color: {
    /** ΔE (CIE76). ~1 is invisible; ~3 is a trained eye. */
    text: { close: number; fix: number };
    surface: { close: number; fix: number };
    border: { close: number; fix: number };
  };
  spacing: {
    paddingPx: { close: number; fix: number };
    gapPx: { close: number; fix: number };
    radiusPx: { close: number; fix: number };
  };
  layout: {
    sizePx: { close: number; fix: number };
    positionPx: { close: number; fix: number };
  };
  /** Weight each category contributes to the overall score. */
  categoryWeights: Record<Category, number>;
  /** Pairs below this confidence are reported but excluded from the score. */
  scoreConfidenceFloor: number;
  /**
   * Partial credit a `close` earns toward a category score. A policy decision a
   * design lead will want to argue about, so it belongs here with the other
   * thresholds rather than inline in the score formula.
   */
  closeCredit: number;
}

export const DEFAULT_TOLERANCES: Tolerances = {
  typography: {
    fontSizePx: { close: 1, fix: 2 },
    lineHeightPx: { close: 2, fix: 4 },
    letterSpacingPx: { close: 0.3, fix: 0.75 },
    fontWeight: { close: 50, fix: 100 },
  },
  color: {
    text: { close: 2, fix: 5 },
    surface: { close: 2.5, fix: 6 },
    border: { close: 4, fix: 10 },
  },
  spacing: {
    // 2px is the practical floor: sub-pixel layout and Figma rounding routinely
    // produce 1px deltas that no human will ever see.
    paddingPx: { close: 2, fix: 4 },
    gapPx: { close: 2, fix: 4 },
    radiusPx: { close: 1, fix: 3 },
  },
  layout: {
    sizePx: { close: 4, fix: 12 },
    // Position drifts most; grading it tightly buries the real issues.
    positionPx: { close: 8, fix: 24 },
  },
  categoryWeights: {
    typography: 0.3,
    color: 0.3,
    spacing: 0.25,
    layout: 0.15,
  },
  scoreConfidenceFloor: 0.55,
  closeCredit: 0.66,
};

/** Font stacks that are the same face under different names. */
export const FONT_ALIASES: Record<string, string[]> = {
  "-apple-system": ["sf pro text", "sf pro display", "system-ui", "blinkmacsystemfont"],
  inter: ["inter tight", "inter var", "inter display"],
  helvetica: ["helvetica neue", "arial", "liberation sans"],
  roboto: ["roboto flex", "noto sans"],
};

export function fontsEquivalent(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const na = a.toLowerCase().trim();
  const nb = b.toLowerCase().trim();
  if (na === nb) return true;

  for (const [canonical, aliases] of Object.entries(FONT_ALIASES)) {
    const family = [canonical, ...aliases];
    if (family.includes(na) && family.includes(nb)) return true;
  }
  // "Inter" vs "Inter Display" — same family, different optical size.
  return na.startsWith(nb) || nb.startsWith(na);
}
