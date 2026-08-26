import { contrastRatio, parseCssColor, toHex } from "../color";
import type { Check, Grade, SpecNode } from "../types";
import type { MatchPair } from "./match";
import type { Tolerances } from "./tolerances";

/**
 * Checks that don't fit the "one Figma value versus one CSS value" shape.
 *
 * Two kinds live here.
 *
 * **Two-sided** — borders and shadows do compare against the design, but need
 * decomposing first. "Shadow wrong" is not actionable; "blur is 4px, design
 * specifies 8px" is one number to change.
 *
 * **One-sided** — assets, accessibility and structural invariants compare
 * against a *standard* rather than a spec, and mostly need no Figma
 * counterpart. These catch the case where every individual property is correct
 * and the component is still visibly broken: text clipped mid-word, two
 * siblings overlapping, content pushed past the viewport edge, an image that
 * failed to load but still occupies its box.
 *
 * That last family matters more than its size suggests. It is the coverage a
 * pixel diff used to provide, recovered from rectangles instead of images —
 * which is what makes "no screenshot comparison" a design decision rather than
 * a blind spot.
 */

const SIDES = ["top", "right", "bottom", "left"] as const;

function gradeFor(delta: number, band: { close: number; fix: number }): Grade {
  const magnitude = Math.abs(delta);
  if (magnitude <= band.close) return "pass";
  if (magnitude <= band.fix) return "close";
  return "fix";
}

function mk(partial: Omit<Check, "deltaUnit"> & { deltaUnit?: Check["deltaUnit"] }): Check {
  return { deltaUnit: null, ...partial } as Check;
}

/* ==================================================================== */
/* Borders                                                              */
/* ==================================================================== */

export function borderChecks({ dom, figma }: MatchPair, tol: Tolerances): Check[] {
  const domBorder = dom.border;
  const figmaBorder = figma.border;

  const domWidths = domBorder?.width ?? [0, 0, 0, 0];
  const figmaWidths = figmaBorder?.width ?? [0, 0, 0, 0];
  const domPaints = domWidths.some((w) => w > 0) && domBorder?.style !== "none";
  const figmaPaints = figmaWidths.some((w) => w > 0);

  // Neither side draws a border. The overwhelmingly common case, and emitting
  // four "0px vs 0px" rows per element would bury the report.
  if (!domPaints && !figmaPaints) return [];

  const checks: Check[] = [];

  // The build draws a border the design doesn't specify. Reported once, not
  // once per side: four rows saying the same thing about one `border: 1px`
  // reads as four defects. Graded `close` because an unspecified hairline is
  // usually deliberate polish rather than a mistake — and because the design
  // may simply predate it.
  if (domPaints && !figmaPaints) {
    const sides = SIDES.filter((_, i) => domWidths[i] > 0);
    return [
      mk({
        id: `${dom.id}:border-extra`,
        category: "layout",
        property: "border-width",
        label: sides.length === 4 ? "Border" : `Border ${sides.join(", ")}`,
        found: `${Math.max(...domWidths)}px on ${sides.length === 4 ? "all sides" : sides.join(", ")}`,
        expected: "no stroke in the design",
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "close",
        // No honest one-liner: removing it may be wrong, and the design may be
        // what needs updating. This is a conversation, not a paste.
        cssFix: null,
      }),
    ];
  }

  // An OUTSIDE or CENTER stroke sits partly outside the frame, so it changes
  // the rendered size in a way a CSS border never does. Reporting a width
  // mismatch here would be a defect the developer cannot legitimately fix, so
  // the check states the incompatibility instead of grading it.
  if (figma.strokeAlign && figma.strokeAlign !== "INSIDE" && figmaBorder) {
    return [
      mk({
        id: `${dom.id}:stroke-align`,
        category: "layout",
        property: "border-width",
        label: "Stroke alignment",
        found: `${domBorder?.width[0] ?? 0}px, inside the box`,
        expected: `${figmaBorder.width[0]}px, ${figma.strokeAlign.toLowerCase()} the frame`,
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "close",
        cssFix: null,
      }),
    ];
  }

  // Figma strokes are uniform, so when the build is uniform too there is one
  // decision to report, not four. Four identical rows for a single
  // `border: 1px` reads as four defects and is the fastest way to make the
  // family look noisy.
  const band = { close: 0.5, fix: 1 };
  const domUniform = domWidths.every((w) => w === domWidths[0]);
  const figmaUniform = figmaWidths.every((w) => w === figmaWidths[0]);

  if (domUniform && figmaUniform) {
    const found = domWidths[0];
    const expected = figmaWidths[0];
    const delta = found - expected;
    // A border the design asks for and the build omits entirely is a defect,
    // not a near-miss — grading it by the 1px band would call it "close".
    const missing = expected > 0 && found === 0;

    checks.push(
      mk({
        id: `${dom.id}:border-width`,
        category: "layout",
        property: "border-width",
        label: "Border",
        found: `${found}px`,
        expected: `${expected}px`,
        delta,
        deltaUnit: "px",
        closeBand: band.close,
        fixBand: band.fix,
        grade: missing ? "fix" : gradeFor(delta, band),
        cssFix:
          delta === 0
            ? null
            : `border: ${expected}px solid ${figmaBorder?.color[0] ?? "currentColor"};`,
      }),
    );

    if (found > 0 && expected > 0) {
      pushColorCheck(checks, dom.id, "border-color", "Border colour",
        domBorder?.color[0], figmaBorder?.color[0]);
    }
    return checks;
  }

  for (let i = 0; i < SIDES.length; i++) {
    const side = SIDES[i];
    const found = domWidths[i];
    const expected = figmaWidths[i];

    // Both zero on this side is not a finding.
    if (found === 0 && expected === 0) continue;

    const delta = found - expected;
    const missing = expected > 0 && found === 0;
    checks.push(
      mk({
        id: `${dom.id}:border-${side}-width`,
        category: "layout",
        property: `border-${side}-width`,
        label: `Border ${side}`,
        found: `${found}px`,
        expected: `${expected}px`,
        delta,
        deltaUnit: "px",
        closeBand: band.close,
        fixBand: band.fix,
        grade: missing ? "fix" : gradeFor(delta, band),
        cssFix:
          delta === 0
            ? null
            : `border-${side}: ${expected}px solid ${figmaBorder?.color[i] ?? "currentColor"};`,
      }),
    );

    // Colour only matters where a border actually renders on both sides.
    if (found > 0 && expected > 0) {
      pushColorCheck(checks, dom.id, `border-${side}-color`, `Border colour ${side}`,
        domBorder?.color[i], figmaBorder?.color[i]);
    }
  }

  return checks;
}

function pushColorCheck(
  checks: Check[],
  domId: string,
  property: string,
  label: string,
  found: string | null | undefined,
  expected: string | null | undefined,
): void {
  if (!found || !expected) return;
  if (found.toLowerCase() === expected.toLowerCase()) return;
  checks.push(
    mk({
      id: `${domId}:${property}`,
      category: "color",
      property,
      label,
      found,
      expected,
      delta: null,
      closeBand: null,
      fixBand: null,
      grade: "fix",
      cssFix: `${property}: ${expected};`,
    }),
  );
}

/* ==================================================================== */
/* Shadows                                                              */
/* ==================================================================== */

export function shadowChecks({ dom, figma }: MatchPair): Check[] {
  const domShadows = (dom.shadows ?? []).filter((s) => !s.inset);
  const figmaShadows = (figma.shadows ?? []).filter((s) => !s.inset);
  if (!domShadows.length && !figmaShadows.length) return [];

  if (figmaShadows.length && !domShadows.length) {
    const s = figmaShadows[0];
    return [
      mk({
        id: `${dom.id}:box-shadow`,
        category: "color",
        property: "box-shadow",
        label: "Elevation",
        found: "none",
        expected: `${s.offsetX} ${s.offsetY} ${s.blur} ${s.spread} ${s.color}`,
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "fix",
        cssFix: `box-shadow: ${s.offsetX}px ${s.offsetY}px ${s.blur}px ${s.spread}px ${s.color};`,
      }),
    ];
  }

  if (domShadows.length && !figmaShadows.length) {
    return [
      mk({
        id: `${dom.id}:box-shadow`,
        category: "color",
        property: "box-shadow",
        label: "Elevation",
        found: `${domShadows.length} layer${domShadows.length === 1 ? "" : "s"}`,
        expected: "none",
        delta: null,
        closeBand: null,
        fixBand: null,
        // Graded `close`, not `fix`: an unspecified shadow is usually
        // intentional polish rather than a mistake, and calling it a defect
        // teaches people to ignore the family.
        grade: "close",
        cssFix: null,
      }),
    ];
  }

  const checks: Check[] = [];
  const layers = Math.min(domShadows.length, figmaShadows.length);

  for (let i = 0; i < layers; i++) {
    const found = domShadows[i];
    const expected = figmaShadows[i];
    const suffix = layers > 1 ? ` (layer ${i + 1})` : "";
    const band = { close: 1, fix: 3 };

    const fields = [
      ["offset-x", found.offsetX, expected.offsetX],
      ["offset-y", found.offsetY, expected.offsetY],
      ["blur", found.blur, expected.blur],
      ["spread", found.spread, expected.spread],
    ] as const;

    for (const [field, f, e] of fields) {
      const delta = f - e;
      if (Math.abs(delta) <= 0.5) continue;
      checks.push(
        mk({
          id: `${dom.id}:shadow-${i}-${field}`,
          category: "color",
          property: `box-shadow ${field}`,
          label: `Shadow ${field}${suffix}`,
          found: `${f}px`,
          expected: `${e}px`,
          delta,
          deltaUnit: "px",
          closeBand: band.close,
          fixBand: band.fix,
          grade: gradeFor(delta, band),
          cssFix: `box-shadow: ${expected.offsetX}px ${expected.offsetY}px ${expected.blur}px ${expected.spread}px ${expected.color};`,
        }),
      );
    }

    if (found.color.toLowerCase() !== expected.color.toLowerCase()) {
      checks.push(
        mk({
          id: `${dom.id}:shadow-${i}-color`,
          category: "color",
          property: "box-shadow color",
          label: `Shadow colour${suffix}`,
          found: found.color,
          expected: expected.color,
          delta: null,
          closeBand: null,
          fixBand: null,
          grade: "close",
          cssFix: `box-shadow: ${expected.offsetX}px ${expected.offsetY}px ${expected.blur}px ${expected.spread}px ${expected.color};`,
        }),
      );
    }
  }

  return checks;
}

/* ==================================================================== */
/* Assets                                                               */
/* ==================================================================== */

export function assetChecks({ dom }: MatchPair): Check[] {
  const image = dom.image;
  if (!image) return [];

  // Cheapest, highest-value check in the tool. Nothing else about a broken
  // image is measurable, so it short-circuits.
  if (!image.complete || image.naturalWidth === 0) {
    return [
      mk({
        id: `${dom.id}:image-broken`,
        category: "layout",
        property: "src",
        label: "Image loads",
        found: "failed to load",
        expected: "loaded",
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "fix",
        cssFix: null,
      }),
    ];
  }

  const checks: Check[] = [];

  // Distortion is a distinct defect from wrong size: an asset can be exactly
  // the specified dimensions and still visibly squashed.
  const naturalRatio = image.naturalWidth / Math.max(1, image.naturalHeight);
  const renderedRatio = dom.rect.width / Math.max(1, dom.rect.height);
  const fit = dom.objectFit ?? "fill";
  if (fit === "fill" && Math.abs(renderedRatio - naturalRatio) / naturalRatio > 0.02) {
    checks.push(
      mk({
        id: `${dom.id}:aspect-ratio`,
        category: "layout",
        property: "aspect-ratio",
        label: "Aspect ratio",
        found: renderedRatio.toFixed(3),
        expected: naturalRatio.toFixed(3),
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "fix",
        cssFix: "object-fit: cover;",
      }),
    );
  }

  // Retina density. Below ~1.5x the softness is visible on any modern display.
  const density = image.naturalWidth / Math.max(1, dom.rect.width);
  if (density < 1.5 && dom.rect.width > 32) {
    checks.push(
      mk({
        id: `${dom.id}:image-density`,
        category: "layout",
        property: "resolution",
        label: "Image resolution",
        found: `${image.naturalWidth}px (${density.toFixed(1)}x)`,
        expected: `${Math.round(dom.rect.width * 2)}px (2x)`,
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: density < 1.1 ? "fix" : "close",
        cssFix: null,
      }),
    );
  }

  return checks;
}

/* ==================================================================== */
/* Accessibility                                                        */
/* ==================================================================== */

export function accessibilityChecks(
  { dom, figma }: MatchPair,
  tol: Tolerances,
  level: "AA" | "AAA" = "AA",
): Check[] {
  const checks: Check[] = [];

  // ---- Contrast -----------------------------------------------------
  if (dom.text && dom.color && dom.backgroundColor) {
    const fg = parseCssColor(dom.color);
    const bg = parseCssColor(dom.backgroundColor);

    if (fg && bg) {
      const size = dom.typography?.fontSize ?? 16;
      const weight = dom.typography?.fontWeight ?? 400;
      const isLarge = size >= 24 || (size >= 18.66 && weight >= 700);
      const threshold = level === "AAA" ? (isLarge ? 4.5 : 7) : isLarge ? 3 : 4.5;
      const ratio = contrastRatio(fg, bg);

      // Attribution is the point of this check, more than the check itself.
      // If the build renders the design's colour and that colour fails, there
      // is nothing engineering can do without a design decision — and sending
      // them an unfixable ticket is how a tool loses their trust.
      const faithful =
        figma.color != null && dom.color.toLowerCase() === figma.color.toLowerCase();

      checks.push(
        mk({
          id: `${dom.id}:contrast`,
          category: "color",
          property: "contrast-ratio",
          label: ratio < threshold && faithful ? "Contrast (design issue)" : "Contrast",
          found: `${ratio.toFixed(2)}:1`,
          expected: `${threshold}:1 minimum`,
          delta: Math.round((ratio - threshold) * 100) / 100,
          closeBand: null,
          fixBand: null,
          grade: ratio >= threshold ? "pass" : faithful ? "close" : "fix",
          cssFix: ratio >= threshold || faithful ? null : `color: ${figma.color ?? ""};`,
        }),
      );
    }
  }

  // ---- Tap targets --------------------------------------------------
  if (dom.interactive && dom.rect.width > 0 && dom.rect.height > 0) {
    const MIN = 44;
    const smallest = Math.min(dom.rect.width, dom.rect.height);
    checks.push(
      mk({
        id: `${dom.id}:tap-target`,
        category: "layout",
        property: "tap-target",
        label: "Tap target",
        found: `${Math.round(dom.rect.width)}x${Math.round(dom.rect.height)}px`,
        expected: `${MIN}x${MIN}px minimum`,
        delta: Math.round(smallest - MIN),
        deltaUnit: "px",
        closeBand: null,
        fixBand: null,
        grade: smallest >= MIN ? "pass" : smallest >= 32 ? "close" : "fix",
        cssFix: smallest >= MIN ? null : `min-height: ${MIN}px; min-width: ${MIN}px;`,
      }),
    );
  }

  // ---- Accessible names ---------------------------------------------
  if (dom.image && dom.image.alt === null) {
    checks.push(
      mk({
        id: `${dom.id}:img-alt`,
        category: "layout",
        property: "alt",
        label: "Image alt text",
        // A decorative image still needs alt="". Omitting the attribute makes
        // screen readers announce the filename instead of skipping it.
        found: "attribute missing",
        expected: 'present (alt="" if decorative)',
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "fix",
        cssFix: null,
      }),
    );
  }

  if (dom.interactive && !dom.accessibleName) {
    checks.push(
      mk({
        id: `${dom.id}:accessible-name`,
        category: "layout",
        property: "accessible-name",
        label: "Accessible name",
        found: "none",
        expected: "a label, aria-label, or text content",
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "fix",
        cssFix: null,
      }),
    );
  }

  return checks;
}

/* ==================================================================== */
/* Structural invariants — no Figma counterpart required                */
/* ==================================================================== */

export interface InvariantContext {
  viewportWidth: number;
}

/**
 * Defects where every individual CSS property is correct and the component is
 * still visibly broken. Computed from rectangles and scroll metrics, so they
 * need no design counterpart and run on every element — matched or not.
 */
export function invariantChecks(node: SpecNode, ctx: InvariantContext): Check[] {
  const checks: Check[] = [];
  const overflow = node.overflow;

  // ---- Clipped text -------------------------------------------------
  if (node.text && overflow) {
    const clipsX = overflow.overflowX === "hidden" || overflow.overflowX === "clip";
    const hasEllipsis = overflow.textOverflow === "ellipsis";
    const clipped = overflow.scrollWidth - overflow.clientWidth;

    if (clipsX && !hasEllipsis && clipped > 1) {
      checks.push(
        mk({
          id: `${node.id}:text-clipped`,
          category: "layout",
          property: "overflow-x",
          label: "Text clipped",
          found: `${overflow.scrollWidth}px of content in ${overflow.clientWidth}px`,
          expected: "content fits, or an ellipsis",
          delta: clipped,
          deltaUnit: "px",
          closeBand: null,
          fixBand: null,
          grade: "fix",
          cssFix: "text-overflow: ellipsis;",
        }),
      );
    }
  }

  // ---- Viewport overflow --------------------------------------------
  const rightEdge = node.rect.x + node.rect.width;
  const overhang = Math.round(rightEdge - ctx.viewportWidth);
  // The width guard excludes deliberately oversized scroll containers, which
  // legitimately extend past the fold and are not a layout defect.
  if (overhang > 1 && node.rect.width > 0 && node.rect.width < ctx.viewportWidth * 2) {
    checks.push(
      mk({
        id: `${node.id}:viewport-overflow`,
        category: "layout",
        property: "bounds",
        label: "Extends past viewport",
        found: `right edge at ${Math.round(rightEdge)}px`,
        expected: `${ctx.viewportWidth}px or less`,
        delta: overhang,
        deltaUnit: "px",
        closeBand: null,
        fixBand: null,
        grade: overhang > 4 ? "fix" : "close",
        cssFix: null,
      }),
    );
  }

  // ---- Collapsed container ------------------------------------------
  if (node.rect.height === 0 && node.text) {
    checks.push(
      mk({
        id: `${node.id}:collapsed`,
        category: "layout",
        property: "height",
        label: "Collapsed container",
        found: "0px",
        expected: "greater than 0",
        delta: null,
        closeBand: null,
        fixBand: null,
        grade: "fix",
        cssFix: null,
      }),
    );
  }

  return checks;
}

/**
 * Overlap between in-flow siblings. Runs once over the tree rather than per
 * element, and returns findings keyed by the node they belong to.
 *
 * SVG internals are excluded deliberately: overlapping `<g>` and `<path>`
 * elements are how icons are drawn, and including them produced six false
 * positives out of eleven findings in earlier testing — enough noise to
 * discredit the whole family.
 */
const SVG_INTERNAL = new Set([
  "g", "path", "line", "circle", "rect", "polygon", "polyline", "use", "defs", "svg",
]);

export function overlapChecks(nodes: SpecNode[]): Array<{ nodeId: string; check: Check }> {
  const out: Array<{ nodeId: string; check: Check }> = [];
  const byParent = new Map<string, SpecNode[]>();

  for (const node of nodes) {
    if (!node.parentId) continue;
    if (node.isInlineRun) continue;
    if (node.rect.width < 4 || node.rect.height < 4) continue;
    // Positioned elements are *meant* to overlap — badges, tooltips, overlays.
    if (node.position === "absolute" || node.position === "fixed" || node.position === "sticky") {
      continue;
    }
    const tag = (node.name ?? "").split(/[.\s#[]/)[0]?.toLowerCase() ?? "";
    if (SVG_INTERNAL.has(tag)) continue;

    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentId, [node]);
  }

  for (const siblings of byParent.values()) {
    for (let i = 0; i < siblings.length; i++) {
      for (let j = i + 1; j < siblings.length; j++) {
        const a = siblings[i].rect;
        const b = siblings[j].rect;
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (overlapX <= 2 || overlapY <= 2) continue;

        const area = overlapX * overlapY;
        const smaller = Math.min(a.width * a.height, b.width * b.height);
        const proportion = area / smaller;
        // A slight kiss between neighbours is rounding; a quarter of the
        // smaller element is content being covered.
        if (proportion < 0.25) continue;

        out.push({
          nodeId: siblings[i].id,
          check: mk({
            id: `${siblings[i].id}:overlap-${siblings[j].id}`,
            category: "layout",
            property: "bounds",
            label: "Elements overlap",
            found: `${Math.round(overlapX)}x${Math.round(overlapY)}px covered`,
            expected: "no overlap",
            delta: Math.round(proportion * 100),
            closeBand: null,
            fixBand: null,
            grade: "fix",
            cssFix: null,
          }),
        });
      }
    }
  }

  return out;
}
