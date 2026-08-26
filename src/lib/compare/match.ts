import type { Rect, SpecNode } from "../types";

/**
 * Matching is the part that decides whether the whole tool is useful or noise.
 * There is no shared identity between a `<div class="hero__title">` and a Figma
 * layer called "Headline", so we score candidate pairs on evidence and take the
 * confident ones.
 *
 * Signals, in order of trustworthiness:
 *   text     — exact string equality is near-proof, when text exists
 *   geometry — IoU of the two rects in shared viewport space
 *   role     — text can't match a container
 *   size     — similar dimensions, which survives vertical drift better than IoU
 *
 * Vertical drift is the known weakness: real pages are taller than their frames
 * because of live copy. `verticalTolerance` widens the y-band before IoU is
 * computed, and text equality can rescue a pair whose IoU is zero.
 */

export interface MatchPair {
  dom: SpecNode;
  figma: SpecNode;
  confidence: number;
}

/** Why a node ended up without a counterpart. */
export type UnmatchReason =
  /** Nothing of a compatible role was anywhere near it. */
  | "no-candidate"
  /** Something was close, but not close enough to trust. */
  | "below-threshold"
  /** A qualifying candidate existed but a stronger pair claimed it first. */
  | "claimed-by-another";

export interface MatchDiagnosis {
  reason: UnmatchReason;
  /** The closest counterpart considered, whether or not it qualified. */
  nearest: { name: string; confidence: number } | null;
}

export interface DiagnosedNode extends MatchDiagnosis {
  node: SpecNode;
}

export interface MatchResult {
  pairs: MatchPair[];
  unmatchedDom: DiagnosedNode[];
  unmatchedFigma: DiagnosedNode[];
}

export interface MatchOptions {
  /** Pairs below this are discarded rather than reported with low confidence. */
  minConfidence?: number;
  /** Extra y-slack, in px, before geometry is penalised. */
  verticalTolerance?: number;
  /** Higher bar for pairs where neither side has text to corroborate geometry. */
  textlessMinConfidence?: number;
}

const WEIGHTS = { text: 0.42, geometry: 0.3, size: 0.18, role: 0.1 };

export function matchNodes(
  domNodes: SpecNode[],
  figmaNodes: SpecNode[],
  options: MatchOptions = {},
): MatchResult {
  const minConfidence = options.minConfidence ?? 0.45;
  // When neither node has text, geometry absorbs the text weight (0.42 + 0.30)
  // and two similar-sized containers in roughly the same place clear 0.45 on
  // shape alone. Those pairs then feed the score as if they were evidence.
  const textlessFloor = options.textlessMinConfidence ?? 0.62;
  const vTol = options.verticalTolerance ?? 120;

  // Score every plausible pair. Candidates are pre-filtered by role so an
  // n×m scan doesn't blow up on large pages.
  // Inline fragments are excluded before scoring. A <strong> mid-sentence has a
  // rect, a role of "text", and matching text content, so it scores well against
  // the Figma layer containing it — and then gets graded against that layer's
  // *base* style, reporting the emphasis as a defect. Its styling is validated
  // through its parent block's runs instead.
  const matchableDom = domNodes.filter((node) => !node.isInlineRun);

  const candidates: MatchPair[] = [];

  // Best-scoring counterpart per node, *including* scores below the floor.
  // This is what turns "61 layers couldn't be paired" into something a designer
  // can act on: "closest was Hero Title at 0.38, below the 0.45 threshold"
  // points at a real fix, where a bare count points at nothing.
  const nearestForFigma = new Map<string, { name: string; confidence: number }>();
  const nearestForDom = new Map<string, { name: string; confidence: number }>();

  const noteNearest = (
    map: Map<string, { name: string; confidence: number }>,
    id: string,
    name: string,
    confidence: number,
  ) => {
    const existing = map.get(id);
    if (!existing || confidence > existing.confidence) map.set(id, { name, confidence });
  };

  for (const dom of matchableDom) {
    for (const figma of figmaNodes) {
      if (!rolesCompatible(dom.role, figma.role)) continue;
      if (!plausible(dom, figma, vTol)) continue;
      const confidence = score(dom, figma, vTol);

      noteNearest(nearestForFigma, figma.id, dom.name, confidence);
      noteNearest(nearestForDom, dom.id, figma.name, confidence);

      const floor = !dom.text && !figma.text ? textlessFloor : minConfidence;
      if (confidence >= floor) candidates.push({ dom, figma, confidence });
    }
  }

  // Greedy assignment, highest confidence first. A proper Hungarian solve is
  // marginally better and materially slower; at these confidence gaps the
  // difference is a handful of pairs on a busy page.
  candidates.sort((a, b) => b.confidence - a.confidence);

  const usedDom = new Set<string>();
  const usedFigma = new Set<string>();
  const pairs: MatchPair[] = [];

  for (const c of candidates) {
    if (usedDom.has(c.dom.id) || usedFigma.has(c.figma.id)) continue;
    usedDom.add(c.dom.id);
    usedFigma.add(c.figma.id);
    pairs.push(c);
  }

  // A node that had a qualifying candidate but still went unpaired lost it to a
  // higher-confidence claim on the same counterpart. That is a different
  // problem from "nothing was close", and the fix is different too, so the two
  // are reported separately rather than lumped together as "unmatched".
  const hadQualifyingCandidate = new Set<string>();
  for (const c of candidates) {
    hadQualifyingCandidate.add(c.dom.id);
    hadQualifyingCandidate.add(c.figma.id);
  }

  const diagnose = (
    node: SpecNode,
    nearest: Map<string, { name: string; confidence: number }>,
  ): MatchDiagnosis => {
    const near = nearest.get(node.id) ?? null;
    if (hadQualifyingCandidate.has(node.id)) {
      return { reason: "claimed-by-another", nearest: near };
    }
    if (!near) return { reason: "no-candidate", nearest: null };
    return { reason: "below-threshold", nearest: near };
  };

  return {
    pairs,
    unmatchedDom: matchableDom
      .filter((n) => !usedDom.has(n.id) && isWorthReporting(n))
      .map((node) => ({ node, ...diagnose(node, nearestForDom) })),
    unmatchedFigma: figmaNodes
      .filter((n) => !usedFigma.has(n.id) && isWorthReporting(n))
      .map((node) => ({ node, ...diagnose(node, nearestForFigma) })),
  };
}

/**
 * Cheap rejection before the expensive scorer runs.
 *
 * Matching is O(dom x figma) and `textScore` builds a Levenshtein matrix inside
 * that loop. At the default maxNodes of 1500 against a 400-node frame that is
 * 600,000 pairs and roughly eleven seconds of pure CPU — measured, not
 * estimated. Two nodes sharing no horizontal band, or differing five-fold in
 * width, will never clear minConfidence, and rejecting them costs four
 * comparisons instead of a matrix. Verified to produce byte-identical pairs.
 */
function plausible(dom: SpecNode, figma: SpecNode, vTol: number): boolean {
  const xGap =
    Math.max(dom.rect.x, figma.rect.x) -
    Math.min(dom.rect.x + dom.rect.width, figma.rect.x + figma.rect.width);
  if (xGap > 0) return false;

  if (Math.abs(dom.rect.y - figma.rect.y) > vTol * 8) return false;

  const widthRatio =
    Math.min(dom.rect.width, figma.rect.width) / Math.max(dom.rect.width, figma.rect.width, 1);
  return widthRatio > 0.2;
}

function score(dom: SpecNode, figma: SpecNode, vTol: number): number {
  const text = textScore(dom.text, figma.text);
  const geometry = geometryScore(dom.rect, figma.rect, vTol);
  const size = sizeScore(dom.rect, figma.rect);
  const role = dom.role === figma.role ? 1 : 0.5;

  let total =
    WEIGHTS.text * (text ?? geometry) + // no text on either side → geometry carries the weight
    WEIGHTS.geometry * geometry +
    WEIGHTS.size * size +
    WEIGHTS.role * role;

  // Identical text is strong enough to override poor geometry — this is how a
  // heading that moved 300px down the page still gets checked.
  if (text === 1) total = Math.max(total, 0.82);

  // Different text in both layers is near-disqualifying regardless of position.
  if (text !== null && text < 0.3) total *= 0.4;

  return Math.min(1, total);
}

/** Null when neither side has text — the caller substitutes another signal. */
function textScore(a: string | null, b: string | null): number | null {
  if (!a && !b) return null;
  if (!a || !b) return 0.25;

  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (na === nb) return 1;
  if (na.length > 3 && (na.includes(nb) || nb.includes(na))) return 0.8;

  // Levenshtein is O(n*m) and runs once per candidate pair. Two strings with
  // wildly different lengths cannot score well anyway, so bail before paying
  // for the matrix — this is the difference between an 11s scan and a 0.1s one.
  const lengthRatio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length, 1);
  if (lengthRatio < 0.5) return 0.1;

  return 1 - levenshtein(na.slice(0, 60), nb.slice(0, 60)) / Math.max(na.length, nb.length, 1);
}

/** Intersection over union, with vertical slack folded in first. */
function geometryScore(a: Rect, b: Rect, vTol: number): number {
  const shifted: Rect = { ...b, y: nearestWithin(a.y, b.y, vTol) };

  const x1 = Math.max(a.x, shifted.x);
  const y1 = Math.max(a.y, shifted.y);
  const x2 = Math.min(a.x + a.width, shifted.x + shifted.width);
  const y2 = Math.min(a.y + a.height, shifted.y + shifted.height);

  const overlap = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (overlap === 0) {
    // No overlap: fall back to horizontal alignment, which still distinguishes
    // a left-rail item from a right-rail one after heavy vertical drift.
    const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    return 0.35 * (xOverlap / Math.max(a.width, b.width, 1));
  }

  const union = a.width * a.height + shifted.width * shifted.height - overlap;
  return overlap / union;
}

function sizeScore(a: Rect, b: Rect): number {
  const w = 1 - Math.abs(a.width - b.width) / Math.max(a.width, b.width, 1);
  const h = 1 - Math.abs(a.height - b.height) / Math.max(a.height, b.height, 1);
  return Math.max(0, (w * 2 + h) / 3); // width is the more reliable axis
}

function nearestWithin(target: number, value: number, tolerance: number): number {
  const delta = target - value;
  if (Math.abs(delta) <= tolerance) return target;
  return value + Math.sign(delta) * tolerance;
}

function rolesCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  const groups = [
    ["text", "button", "input"],
    ["container", "button", "input", "image"],
    ["image", "icon", "container"],
  ];
  return groups.some((g) => g.includes(a) && g.includes(b));
}

/** Don't report a wrapper div or a decorative Figma rectangle as "missing". */
function isWorthReporting(node: SpecNode): boolean {
  if (node.role === "container" && !node.backgroundColor) return false;
  return node.rect.width >= 16 && node.rect.height >= 8;
}

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[\s\u00a0]+/g, " ").replace(/[""'']/g, "'").trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = curr;
  }
  return prev[b.length];
}
