/**
 * Skopos — shared type system.
 *
 * The whole app hinges on one idea: the DOM and Figma are two dialects of the
 * same language. Both get compiled into `SpecNode` before anything is compared.
 * Nothing downstream of the parsers should ever branch on "is this Figma or DOM".
 */

export type Breakpoint = "desktop" | "tablet" | "mobile";

export const BREAKPOINTS: Record<Breakpoint, { width: number; height: number; label: string }> = {
  desktop: { width: 1440, height: 900, label: "Desktop" },
  tablet: { width: 768, height: 1024, label: "Tablet" },
  mobile: { width: 375, height: 812, label: "Mobile" },
};

/**
 * How much of the design was actually compared.
 *
 * Reported beside the score, never behind it. "92 out of 100" means something
 * different when 51 of 51 layers matched than when 12 of 60 did, and only one
 * of those is a page worth signing off.
 */
/** Findings gained and lost since the previous scan of the same target. */
export interface RunDelta {
  previousAt: string;
  scoreDelta: number;
  coverageDelta: number;
  fixed: Array<{ key: string; label: string; element: string; found: string; expected: string }>;
  introduced: Array<{ key: string; label: string; element: string; found: string; expected: string }>;
  unchanged: number;
  changed: Array<{
    key: string;
    label: string;
    element: string;
    was: string;
    now: string;
    expected: string;
  }>;
}

export interface Coverage {
  matched: number;
  totalFigmaNodes: number;
  percent: number;
  /** Pairs confident enough to feed the score. */
  confidentMatches: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Always sRGB, channels 0–255, alpha 0–1. Hex is the canonical comparison form. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * One styled span of text inside a text block.
 *
 * A paragraph is rarely uniform: "Read our <strong>terms</strong> or <a>contact
 * us</a>" carries three weights and two colours in one element. Comparing only
 * the block's own computed style flags the emphasis as a bug, because the block
 * reports the *base* style and the child reports the emphasis with no way to
 * know they belong together. Runs record every distinct style in the block so
 * the comparison can ask "is 700 among the expected weights?" instead of "does
 * 700 equal 400?".
 */
export interface TextRun {
  text: string;
  fontFamily: string | null;
  fontSize: number | null;
  fontWeight: number | null;
  lineHeight: number | null;
  letterSpacing: number | null;
  /** Resolved hex. */
  color: string | null;
}

export interface Typography {
  fontFamily: string | null;
  /** px */
  fontSize: number | null;
  /** 100–900, numeric. Figma style names are mapped onto this scale. */
  fontWeight: number | null;
  /** px. `normal` is resolved to fontSize * 1.2 so both sides are commensurable. */
  lineHeight: number | null;
  /** px */
  letterSpacing: number | null;
  textTransform: string | null;
  textAlign: string | null;
}

export interface BoxSpacing {
  paddingTop: number | null;
  paddingRight: number | null;
  paddingBottom: number | null;
  paddingLeft: number | null;
  /** Auto-layout item spacing / flex gap */
  gap: number | null;
}

export type LayoutMode = "none" | "row" | "column";

export interface SpecNode {
  /** Stable within its own tree. DOM uses a selector path, Figma uses node id. */
  id: string;
  source: "dom" | "figma";
  /** Human label: Figma layer name, or tag + classes for DOM. */
  name: string;
  /** Coarse semantic bucket used to gate matching. */
  role: NodeRole;
  /** Absolute rect in *viewport space*. Figma nodes are transformed into this space. */
  rect: Rect;
  depth: number;
  parentId: string | null;

  text: string | null;
  typography: Typography | null;
  /**
   * Every distinct style run in this text block, base style included. Null for
   * non-text nodes. A single-run array means the block is uniform.
   */
  textRuns: TextRun[] | null;
  /**
   * True when this node is an inline fragment inside a larger text block (a
   * `<strong>` mid-sentence). Such nodes are excluded from matching: their
   * styling is already validated through the parent block's runs, and matching
   * them independently against a whole Figma text layer is the single largest
   * source of false typography failures.
   */
  isInlineRun: boolean;
  /** Resolved text colour (DOM `color`, Figma text fill). */
  color: string | null;
  /** Resolved surface colour, hex + alpha. Nulled out when fully transparent. */
  backgroundColor: string | null;
  borderColor: string | null;
  borderWidth: number | null;
  /** [topLeft, topRight, bottomRight, bottomLeft] */
  borderRadius: [number, number, number, number] | null;
  spacing: BoxSpacing;
  layoutMode: LayoutMode;
  opacity: number;
  /** Only meaningful for DOM nodes; used to build the fix snippet. */
  selector?: string;

  /* ---- Borders, effects, assets, accessibility ------------------------ */

  /** Per-side widths and colours. Figma strokes are uniform; CSS is not. */
  border?: {
    width: [number, number, number, number];
    color: [string | null, string | null, string | null, string | null];
    style: string;
  } | null;
  /**
   * Figma stroke position. CSS borders always render inside the box, so an
   * OUTSIDE stroke changes the element's effective size and the widths are not
   * directly comparable. Figma-side only.
   */
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER";
  /** Decomposed shadow layers. "Shadow wrong" is not an actionable finding. */
  shadows?: Shadow[] | null;
  image?: {
    naturalWidth: number;
    naturalHeight: number;
    complete: boolean;
    src: string;
    alt: string | null;
  } | null;
  overflow?: {
    scrollWidth: number;
    scrollHeight: number;
    clientWidth: number;
    clientHeight: number;
    overflowX: string;
    overflowY: string;
    textOverflow: string;
    whiteSpace: string;
  } | null;
  interactive?: boolean;
  accessibleName?: string | null;
  objectFit?: string | null;
  position?: string | null;
}

/** One box-shadow layer, decomposed so a finding names a single number. */
export interface Shadow {
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
  color: string;
  inset: boolean;
}

export type NodeRole =
  | "text"
  | "image"
  | "button"
  | "input"
  | "icon"
  | "container"
  | "root";

export type Category = "typography" | "color" | "spacing" | "layout";

export type Grade = "pass" | "close" | "fix";

export interface Check {
  id: string;
  category: Category;
  /** CSS-side property name, e.g. `padding-top`. Also used to build the fix. */
  property: string;
  label: string;
  found: string;
  expected: string;
  /** Signed numeric deviation where one exists (px, deltaE, weight steps). */
  delta: number | null;
  deltaUnit: "px" | "ΔE" | "wt" | null;
  /** Upper bound of the "close" band, for the tolerance ruler. */
  closeBand: number | null;
  /** Upper bound of the "fix" band — beyond this the ruler clips. */
  fixBand: number | null;
  grade: Grade;
  cssFix: string | null;
  /**
   * Set when a team member has accepted this deviation. `state` matters as much
   * as the field's presence: only "active" silences a check. A "stale"
   * acceptance — one whose design premise has since changed — still counts
   * against the score, because that decision was never actually made.
   */
  suppression?: {
    id: string;
    reason: string;
    author: string;
    createdAt: string;
    state: "active" | "stale" | "expired";
    /** What the design said when the acceptance was made. Stale only. */
    premiseWas?: string;
  };
}

export interface Issue {
  id: string;
  /** DOM selector the fix applies to. */
  selector: string;
  elementName: string;
  figmaLayerName: string;
  figmaNodeId: string;
  /** Confidence from the matcher, 0–1. Low confidence issues are demoted in the UI. */
  matchConfidence: number;
  rect: Rect;
  section: string;
  /** All checks run against this element, passing included. */
  checks: Check[];
  /** Worst grade across `checks` — "pass" when nothing failed. */
  grade: Grade;
  /** 0–100 for this element. */
  score: number;
  /** Accepted deviations on this element, for the filter chip. */
  suppressedCount: number;
}

export interface CategoryScore {
  category: Category;
  /** Null when nothing in this category was checked — not the same as 100. */
  score: number | null;
  pass: number;
  close: number;
  fix: number;
}

/**
 * The same checks as `Issue[]`, pivoted by category.
 *
 * Both shapes are in the report because the two questions people actually ask
 * need different indexes: "what's wrong with this button" wants issues grouped
 * by element, "is our spacing scale being honoured anywhere" wants them grouped
 * by category. Deriving one from the other in the client means every consumer
 * reimplements the same pivot.
 */
export interface CategoryGroup {
  category: Category;
  score: number | null;
  /** Every check in this category across all elements, passing included. */
  entries: Array<{
    issueId: string;
    selector: string;
    elementName: string;
    figmaLayerName: string;
    check: Check;
  }>;
}

export interface UnmatchedNode {
  id: string;
  name: string;
  source: "dom" | "figma";
  rect: Rect;
  role: NodeRole;
  /** Truncated copy, for recognising a layer named "Frame 427". */
  text: string | null;
  /**
   * Why this node has no counterpart. A bare count of unmatched layers tells a
   * designer nothing they can act on; the reason points at a fix.
   */
  reason: "no-candidate" | "below-threshold" | "claimed-by-another";
  /** Closest counterpart considered, whether or not it qualified. */
  nearest: { name: string; confidence: number } | null;
}

export interface DqaReport {
  meta: {
    devUrl: string;
    figmaUrl: string;
    fileKey: string;
    nodeId: string;
    breakpoint: Breakpoint;
    viewportWidth: number;
    figmaFrameWidth: number;
    /** Figma px → viewport px. Reported so the UI can explain scaling artefacts. */
    scale: number;
    scannedAt: string;
  /** Where each Figma payload came from, and what the scan cost in quota. */
  figmaCache?: {
    spec: "memory" | "disk" | "network";
    image: "memory" | "disk" | "network";
    requestsSpent: number;
  };
    durationMs: number;
  };
  score: number;
  categories: CategoryScore[];
  /** Every check, passing included, pivoted by category — see CategoryGroup. */
  byCategory: CategoryGroup[];
  /**
   * Every matched element, passing and failing alike, worst-graded first.
   *
   * Passing elements are retained deliberately: a spec audit needs to confirm
   * that font-size measures 16px against a 16px spec, not merely that it wasn't
   * flagged. An absent element is ambiguous between "correct" and "never
   * compared", and those are very different answers.
   */
  elements: Issue[];
  /** How many of `elements` have grade "pass" — a convenience count. */
  passingCount: number;
  coverage: Coverage;
  /** Checks silenced by a standing acceptance. Excluded from every score. */
  suppressedCount: number;
  /** Acceptances whose design premise has since changed — these need review. */
  staleSuppressionCount: number;
  unmatched: UnmatchedNode[];
  /**
   * Difference against the previous scan of the same target (dev URL + Figma
   * node + breakpoint). Null on a first scan — which is a different statement
   * from a delta of zero, and the UI says so.
   */
  delta?: RunDelta | null;
  screenshots: {
    /** data: URLs so the report is a single self-contained object. */
    dev: string;
    figma: string;
    devHeight: number;
    figmaHeight: number;
  };
}

export interface DqaRequest {
  devUrl: string;
  figmaUrl: string;
  figmaToken: string;
  breakpoint: Breakpoint;
  /** Optional CSS selector to scope the crawl, e.g. `main`. */
  scopeSelector?: string;
  /** Bypass the Figma cache for this scan. */
  refreshFigma?: boolean;
}


/**
 * Failure contract for POST /api/dqa.
 *
 * The route never throws past its own boundary, so the client can rely on
 * exactly two shapes coming back: a DqaReport, or this. `code` exists so the UI
 * can branch on the *kind* of failure — a missing Chromium binary needs an
 * install command, an expired token needs a different one — without matching on
 * message strings that will drift.
 */
export type DqaErrorCode =
  | "invalid_request"
  | "invalid_figma_url"
  | "browser_unavailable"
  | "crawl_failed"
  | "figma_unauthorized"
  | "figma_not_found"
  | "figma_rate_limited"
  | "figma_failed"
  | "internal";

export interface DqaError {
  error: true;
  code: DqaErrorCode;
  /** One sentence, safe to render directly. */
  message: string;
  /** Optional remedy — a command to run, a setting to check. */
  hint?: string;
}

export type DqaResponse = DqaReport | DqaError;

export function isDqaError(value: DqaResponse): value is DqaError {
  return (value as DqaError).error === true;
}
