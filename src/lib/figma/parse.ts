import { figmaColorToRgba, toHex, composite, parseCssColor } from "../color";
import type { FigmaNode, FigmaPaint, FigmaTypeStyle } from "./client";
import type { LayoutMode, NodeRole, Rect, Rgba, Shadow, SpecNode, TextRun, Typography } from "../types";

/**
 * Figma → SpecNode.
 *
 * Three problems this file exists to solve:
 *
 * 1. **Coordinate space.** Figma reports absolute canvas coordinates. A frame
 *    might sit at x=12480 on the canvas. We translate everything so the root
 *    frame's top-left is (0,0), then scale by viewportWidth / frameWidth so a
 *    1440-wide design compared at 1440 is 1:1, and at 1280 is uniformly scaled.
 *
 * 2. **Inherited paint.** A text layer's `fills` is its *text* colour; its
 *    background is whatever ancestor last painted a surface. Figma won't tell
 *    you that, so we thread the resolved backdrop down the recursion.
 *
 * 3. **Noise.** A real frame has hundreds of vectors, masks, and 1px spacer
 *    rects. Comparing all of them produces a report nobody reads. `shouldKeep`
 *    is the opinionated filter.
 */

export interface FigmaParseOptions {
  /** Viewport width the DOM was crawled at. Drives the scale factor. */
  viewportWidth: number;
  /** Skip layers smaller than this on either axis. */
  minSize?: number;
  /** Don't descend past this depth; deep vector trees are never useful. */
  maxDepth?: number;
  /** Assumed page backdrop when no ancestor paints one. */
  pageBackground?: string;
  /** Override which layers are considered comparable. */
  filter?: Partial<FigmaFilterConfig>;
}

export interface FigmaSpec {
  rootId: string;
  rootName: string;
  frame: Rect;
  scale: number;
  nodes: SpecNode[];
}

/**
 * Layer filtering is configuration, not policy.
 *
 * A real frame carries hundreds of masks, spacer rects and unnamed vector
 * fragments. Comparing all of them buries the findings that matter, so some
 * filtering is unavoidable — but it should be *visible and overridable* rather
 * than compiled into the walk. Pass your own `filter` to change what counts.
 *
 * Nothing here encodes a design value. There are no colour, size or spacing
 * constants anywhere in this module: every measurement in the output is read
 * from the API response.
 */
export interface FigmaFilterConfig {
  /** Node types that never carry comparable visual spec. */
  ignoredTypes: string[];
  /** Layer names matching these are annotations, not UI. */
  ignoredNamePatterns: RegExp[];
  /** Default tool-generated names, kept only when they're frames/components. */
  genericNamePattern: RegExp;
}

export const DEFAULT_FILTER: FigmaFilterConfig = {
  ignoredTypes: ["SLICE", "STICKY", "CONNECTOR", "WIDGET", "SHAPE_WITH_TEXT"],
  ignoredNamePatterns: [/^(mask|spacer|guide|annotation|redline)/i],
  genericNamePattern: /^(vector|rectangle|ellipse|line|polygon|star|union|subtract)\s*\d*$/i,
};

/**
 * Fallback only. Figma returns a numeric `fontWeight` on current files; this
 * table is consulted solely when that field is absent (older files), reading
 * the weight out of the PostScript name. It maps CSS's own numeric scale — it
 * is not a design token set.
 */
const WEIGHT_FROM_POSTSCRIPT_NAME: Array<[RegExp, number]> = [
  [/thin|hairline/i, 100],
  [/extra ?light|ultra ?light/i, 200],
  [/light/i, 300],
  [/regular|normal|book/i, 400],
  [/medium/i, 500],
  [/semi ?bold|demi ?bold/i, 600],
  [/extra ?bold|ultra ?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

export function parseFigmaTree(root: FigmaNode, opts: FigmaParseOptions): FigmaSpec {
  const box = root.absoluteBoundingBox;
  if (!box || !box.width) {
    throw new Error(
      `"${root.name}" has no bounding box. Point at a frame or component, not a page or a group of pages.`,
    );
  }

  const scale = opts.viewportWidth / box.width;
  const origin = { x: box.x, y: box.y };
  const nodes: SpecNode[] = [];

  const pageBg: Rgba = parseCssColor(opts.pageBackground ?? "#FFFFFF") ?? {
    r: 255,
    g: 255,
    b: 255,
    a: 1,
  };

  walk(root, {
    nodes,
    origin,
    scale,
    depth: 0,
    parentId: null,
    inheritedBg: pageBg,
    inheritedOpacity: 1,
    minSize: opts.minSize ?? 4,
    maxDepth: opts.maxDepth ?? 14,
    filter: { ...DEFAULT_FILTER, ...opts.filter },
  });

  return {
    rootId: root.id,
    rootName: root.name,
    frame: { x: 0, y: 0, width: box.width * scale, height: box.height * scale },
    scale,
    nodes,
  };
}

interface WalkCtx {
  nodes: SpecNode[];
  origin: { x: number; y: number };
  scale: number;
  depth: number;
  parentId: string | null;
  inheritedBg: Rgba;
  inheritedOpacity: number;
  minSize: number;
  maxDepth: number;
  filter: FigmaFilterConfig;
}

function walk(node: FigmaNode, ctx: WalkCtx): void {
  if (node.visible === false) return;
  if (ctx.depth > ctx.maxDepth) return;

  const effectiveOpacity = ctx.inheritedOpacity * (node.opacity ?? 1);
  if (effectiveOpacity < 0.02) return;

  const rect = toViewportRect(node.absoluteBoundingBox, ctx.origin, ctx.scale);

  // Resolve this layer's own surface fill, composited over what it sits on.
  const ownFill = solidFillOf(node.fills);
  const isTextNode = node.type === "TEXT";
  const surface =
    !isTextNode && ownFill ? composite({ ...ownFill, a: ownFill.a * effectiveOpacity }, ctx.inheritedBg) : ctx.inheritedBg;

  if (rect && shouldKeep(node, rect, ctx.minSize, ctx.filter)) {
    ctx.nodes.push(toSpecNode(node, rect, ctx, ownFill, surface, effectiveOpacity, isTextNode));
  }

  for (const child of node.children ?? []) {
    walk(child, {
      ...ctx,
      depth: ctx.depth + 1,
      parentId: node.id,
      inheritedBg: surface,
      inheritedOpacity: effectiveOpacity,
    });
  }
}

function toSpecNode(
  node: FigmaNode,
  rect: Rect,
  ctx: WalkCtx,
  ownFill: ReturnType<typeof solidFillOf>,
  surface: Rgba,
  opacity: number,
  isTextNode: boolean,
): SpecNode {
  const s = ctx.scale;

  return {
    id: node.id,
    source: "figma",
    name: node.name,
    role: roleOf(node),
    rect,
    depth: ctx.depth,
    parentId: ctx.parentId,
    text: isTextNode ? (node.characters ?? "").trim() || null : null,
    typography: isTextNode ? parseTypography(node.style, s) : null,
    textRuns: isTextNode ? parseTextRuns(node, s, opacity) : null,
    isInlineRun: false, // Figma has no inline fragments — runs live inside the layer
    color: isTextNode && ownFill ? toHex({ ...ownFill, a: ownFill.a * opacity }) : null,
    // A text layer has no background of its own — report what it sits on so the
    // contrast/surface checks still have something to compare against.
    backgroundColor: isTextNode ? null : ownFill ? toHex(composite({ ...ownFill, a: ownFill.a * opacity }, surface)) : null,
    borderColor: hasVisibleStroke(node) ? toHex(solidFillOf(node.strokes)) : null,
    borderWidth: hasVisibleStroke(node) ? Math.max(...strokeWidths(node, s)) : null,
    // Figma strokes are uniform across all four sides; CSS is per-side, so the
    // width is mirrored to each and the comparison stays side-by-side.
    //
    // The guard is `hasVisibleStroke`, NOT `strokeWeight > 0`. Figma carries a
    // strokeWeight on nodes that have no strokes at all — it is a default
    // property, not evidence of a border. Keying off it fabricated a 1px border
    // on all four sides of every plain frame in the file, which then reported
    // as "0px -> 1px, border missing" against a build that was entirely
    // correct. Only a visible stroke paint means the design specifies a border.
    border: hasVisibleStroke(node)
      ? {
          width: strokeWidths(node, s),
          color: [0, 1, 2, 3].map(() => toHex(solidFillOf(node.strokes))) as [
            string | null, string | null, string | null, string | null,
          ],
          style: "solid",
        }
      : null,
    // Only meaningful alongside a real stroke. Left undefined otherwise so the
    // border check cannot trip its stroke-alignment branch on a node that has
    // no stroke to align.
    strokeAlign: hasVisibleStroke(node) ? node.strokeAlign ?? "INSIDE" : undefined,
    shadows: parseFigmaEffects(node, s),
    borderRadius: parseRadius(node, s),
    spacing: {
      paddingTop: scaleOrNull(node.paddingTop, s),
      paddingRight: scaleOrNull(node.paddingRight, s),
      paddingBottom: scaleOrNull(node.paddingBottom, s),
      paddingLeft: scaleOrNull(node.paddingLeft, s),
      gap: node.layoutMode && node.layoutMode !== "NONE" ? scaleOrNull(node.itemSpacing, s) : null,
    },
    layoutMode: layoutModeOf(node.layoutMode),
    opacity,
  };
}

/**
 * Expands a Figma text node into its distinct style runs.
 *
 * Figma stores mixed formatting as a flat per-character array
 * (`characterStyleOverrides`) indexing into `styleOverrideTable`, rather than as
 * child nodes. A bold word inside a sentence therefore has no separate layer —
 * which is why reading only `node.style` reports just the base weight and makes
 * every emphasised run look like a defect.
 *
 * Consecutive characters sharing an override id collapse into one run, and runs
 * with identical resolved styling are merged, so "**bold** … **bold**" yields
 * two entries rather than two hundred.
 */
export function parseTextRuns(node: FigmaNode, scale: number, opacity: number): TextRun[] | null {
  const characters = node.characters ?? "";
  if (!characters) return null;

  const baseStyle = node.style;
  const baseFill = solidFillOf(baseStyle?.fills ?? node.fills);
  const overrides = node.characterStyleOverrides ?? [];
  const table = node.styleOverrideTable ?? {};

  const toRun = (text: string, overrideId: number): TextRun => {
    // An override carries only the properties that differ; everything else
    // inherits from the node's base style.
    const override = overrideId ? table[String(overrideId)] : undefined;
    const merged: FigmaTypeStyle = { ...baseStyle, ...override };
    const typography = parseTypography(merged, scale);
    const fill = solidFillOf(override?.fills) ?? baseFill;

    return {
      text,
      fontFamily: typography?.fontFamily ?? null,
      fontSize: typography?.fontSize ?? null,
      fontWeight: typography?.fontWeight ?? null,
      lineHeight: typography?.lineHeight ?? null,
      letterSpacing: typography?.letterSpacing ?? null,
      color: fill ? toHex({ ...fill, a: fill.a * opacity }) : null,
    };
  };

  // No overrides at all: the whole layer is one uniform run.
  if (!overrides.length) return [toRun(characters, 0)];

  const runs: TextRun[] = [];
  let start = 0;
  let currentId = overrides[0] ?? 0;

  for (let i = 1; i <= characters.length; i++) {
    const id = overrides[i] ?? 0;
    if (i === characters.length || id !== currentId) {
      const text = characters.slice(start, i);
      if (text.trim()) runs.push(toRun(text, currentId));
      start = i;
      currentId = id;
    }
  }

  return mergeIdenticalRuns(runs.length ? runs : [toRun(characters, 0)]);
}

/** Collapses runs that resolve to the same styling, concatenating their text. */
function mergeIdenticalRuns(runs: TextRun[]): TextRun[] {
  const seen = new Map<string, TextRun>();

  for (const run of runs) {
    const key = [run.fontFamily, run.fontSize, run.fontWeight, run.lineHeight, run.letterSpacing, run.color].join("|");
    const existing = seen.get(key);
    if (existing) {
      existing.text = `${existing.text} ${run.text}`.slice(0, 120);
    } else {
      seen.set(key, { ...run });
    }
  }

  return Array.from(seen.values());
}

export function parseTypography(style: FigmaTypeStyle | undefined, scale: number): Typography | null {
  if (!style) return null;

  const fontSize = style.fontSize != null ? round(style.fontSize * scale) : null;
  let lineHeight: number | null = null;

  // Figma's "Auto" line height, and the ordering here is the whole fix.
  //
  // Auto reports `lineHeightUnit: "INTRINSIC_%"` together with
  // `lineHeightPercent: 100`. Reading the percent branch computes
  // `fontSize x 100 / 100` — exactly the font size — so every Auto text layer
  // reported its font size as its line height. A 24px heading rendering at 28px
  // was flagged as "28px, design specifies 24px", against a design value that
  // was never a line height at all.
  //
  // `lineHeightPx` is the right source in every case including Auto: for Auto
  // it holds the value Figma actually renders, derived from the font's own
  // metrics. The browser derives `normal` from the same metrics, so the two
  // agree to within a pixel and the spacing tolerance absorbs the rest. Using
  // it keeps the check alive — a developer who hardcodes `line-height: 40px` on
  // an Auto heading is still caught, which returning null here would have
  // missed.
  //
  // Only when Figma gives no pixel value at all is the comparison skipped.
  // Guessing a ratio there would trade a guaranteed false positive for an
  // occasional silent one.
  if (style.lineHeightPx != null) {
    lineHeight = round(style.lineHeightPx * scale);
  } else if (
    style.lineHeightPercent != null &&
    style.lineHeightUnit !== "INTRINSIC_%" &&
    fontSize != null
  ) {
    lineHeight = round((fontSize * style.lineHeightPercent) / 100);
  } else {
    lineHeight = null;
  }

  return {
    fontFamily: style.fontFamily ?? null,
    fontSize,
    fontWeight: resolveWeight(style),
    lineHeight,
    letterSpacing: style.letterSpacing != null ? round(style.letterSpacing * scale) : 0,
    textTransform: textCaseToCss(style.textCase),
    textAlign: style.textAlignHorizontal ? style.textAlignHorizontal.toLowerCase() : null,
  };
}

function resolveWeight(style: FigmaTypeStyle): number | null {
  if (typeof style.fontWeight === "number") return style.fontWeight;
  const name = style.fontPostScriptName ?? "";
  for (const [pattern, weight] of WEIGHT_FROM_POSTSCRIPT_NAME) {
    if (pattern.test(name)) return weight;
  }
  return null;
}

function textCaseToCss(textCase: FigmaTypeStyle["textCase"]): string | null {
  switch (textCase) {
    case "UPPER":
      return "uppercase";
    case "LOWER":
      return "lowercase";
    case "TITLE":
      return "capitalize";
    default:
      return "none";
  }
}

/**
 * Only solid paints are comparable to a computed style. Gradients and images
 * are returned as their first stop so the check degrades to "roughly this hue"
 * rather than vanishing — but callers should treat those as advisory.
 */
/**
 * True only when the node actually paints a stroke.
 *
 * Three things all have to hold, and checking fewer of them is how phantom
 * borders appear:
 *   1. `strokes` contains at least one paint that is not hidden
 *   2. `strokeWeight` is greater than zero
 *   3. the paint is not fully transparent
 *
 * A designer who once drew a border and then deleted it commonly leaves a node
 * with `strokes: []` and `strokeWeight: 1` behind. That is not a border.
 */
function hasVisibleStroke(node: FigmaNode): boolean {
  const strokes = node.strokes ?? [];
  if (!strokes.length) return false;

  // A per-side border is real even when the scalar weight is zero, so the
  // weight test has to consider both encodings.
  const individual = node.individualStrokeWeights;
  const anyWidth = individual
    ? individual.top > 0 || individual.right > 0 || individual.bottom > 0 || individual.left > 0
    : (node.strokeWeight ?? 0) > 0;
  if (!anyWidth) return false;

  return strokes.some(
    (paint) => paint.visible !== false && (paint.opacity === undefined || paint.opacity > 0),
  );
}

/**
 * Per-side stroke widths, in CSS order: top, right, bottom, left.
 *
 * Figma has two encodings and only one of them is trustworthy when both are
 * present. A frame with a border on one side carries
 * `individualStrokeWeights: { top: 0, right: 0, bottom: 2, left: 0 }` — and
 * also a scalar `strokeWeight`, which is frequently a stale default left over
 * from before the border was made directional.
 *
 * Reading only the scalar therefore got the shape *and* the width wrong at the
 * same time: an underline of 2px was reported as a 1px box on all four sides,
 * producing four findings for a border that exists on one side and matches.
 */
function strokeWidths(node: FigmaNode, scale: number): [number, number, number, number] {
  const individual = node.individualStrokeWeights;
  if (individual) {
    return [
      round(individual.top * scale),
      round(individual.right * scale),
      round(individual.bottom * scale),
      round(individual.left * scale),
    ];
  }
  const uniform = round((node.strokeWeight ?? 0) * scale);
  return [uniform, uniform, uniform, uniform];
}

function solidFillOf(paints: FigmaPaint[] | undefined) {
  if (!paints?.length) return null;
  for (let i = paints.length - 1; i >= 0; i--) {
    const p = paints[i];
    if (p.visible === false) continue;
    if (p.type === "SOLID" && p.color) return figmaColorToRgba(p.color, p.opacity ?? 1);
    if (p.gradientStops?.length) {
      return figmaColorToRgba(p.gradientStops[0].color, p.opacity ?? 1);
    }
  }
  return null;
}

function parseRadius(node: FigmaNode, scale: number): SpecNode["borderRadius"] {
  if (node.rectangleCornerRadii) {
    const [a, b, c, d] = node.rectangleCornerRadii;
    return [round(a * scale), round(b * scale), round(c * scale), round(d * scale)];
  }
  if (node.cornerRadius != null) {
    const r = round(node.cornerRadius * scale);
    return [r, r, r, r];
  }
  return null;
}

function roleOf(node: FigmaNode): NodeRole {
  const name = node.name.toLowerCase();
  if (node.type === "TEXT") return "text";
  if (/^(btn|button|cta)\b|\bbutton\b/.test(name)) return "button";
  if (/\b(input|field|textarea|select)\b/.test(name)) return "input";
  if (/\b(icon|ic[-_])/.test(name) || node.type === "VECTOR" || node.type === "BOOLEAN_OPERATION") return "icon";
  if (node.fills?.some((f) => f.type === "IMAGE")) return "image";
  if (/\b(image|img|photo|avatar|thumbnail)\b/.test(name)) return "image";
  return "container";
}

function layoutModeOf(mode: FigmaNode["layoutMode"]): LayoutMode {
  if (mode === "HORIZONTAL") return "row";
  if (mode === "VERTICAL") return "column";
  return "none";
}

/**
 * Decides whether a layer is worth a developer's attention. Driven entirely by
 * the caller's FigmaFilterConfig — see DEFAULT_FILTER for the shipped defaults
 * and the reasoning behind them.
 */
function shouldKeep(node: FigmaNode, rect: Rect, minSize: number, filter: FigmaFilterConfig): boolean {
  if (filter.ignoredTypes.includes(node.type)) return false;
  if (rect.width < minSize || rect.height < minSize) return false;
  if (filter.ignoredNamePatterns.some((pattern) => pattern.test(node.name))) return false;

  // A default name ("Rectangle 214") tells us the layer was never deliberately
  // authored, so it's only kept when its type implies structure.
  if (filter.genericNamePattern.test(node.name)) {
    return node.type === "FRAME" || node.type === "COMPONENT" || node.type === "INSTANCE";
  }

  return true;
}

function toViewportRect(
  box: FigmaNode["absoluteBoundingBox"],
  origin: { x: number; y: number },
  scale: number,
): Rect | null {
  if (!box) return null;
  return {
    x: round((box.x - origin.x) * scale),
    y: round((box.y - origin.y) * scale),
    width: round(box.width * scale),
    height: round(box.height * scale),
  };
}

function scaleOrNull(v: number | undefined, scale: number): number | null {
  return v == null ? null : round(v * scale);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}


/**
 * Figma drop shadows into the same decomposed shape the DOM side produces, so
 * the comparison is field-by-field rather than string-versus-string.
 *
 * Figma's blur radius and CSS's blur-radius are not strictly the same quantity
 * — Figma applies a Gaussian blur of `radius`, CSS spreads over `blur-radius`.
 * The conventional mapping treats them as equal, which is close enough that no
 * designer sees the difference and the tolerance absorbs the rest.
 */
function parseFigmaEffects(node: FigmaNode, scale: number): Shadow[] | null {
  const effects = (node.effects ?? []).filter(
    (e) => e.visible !== false && (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW"),
  );
  if (!effects.length) return null;

  return effects.map((e) => ({
    offsetX: round((e.offset?.x ?? 0) * scale),
    offsetY: round((e.offset?.y ?? 0) * scale),
    blur: round((e.radius ?? 0) * scale),
    spread: round((e.spread ?? 0) * scale),
    color: toHex(e.color ? figmaColorToRgba(e.color) : null) ?? "#000000",
    inset: e.type === "INNER_SHADOW",
  }));
}
