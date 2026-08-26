import { parseCssColor, toHex, isTransparent } from "../color";
import type { RawDomNode, RawDomSnapshot, RawTextRun } from "./extractor";
import type { LayoutMode, NodeRole, Shadow, SpecNode, TextRun } from "../types";

/**
 * RawDomNode → SpecNode. Runs in Node so it stays testable without a browser.
 * The interesting work is resolving *effective* background: an element with
 * `background: transparent` visually has whatever its nearest painting ancestor
 * has, and comparing `transparent` against Figma's `#FFFFFF` is a false positive
 * every time.
 */

export function normalizeDom(snapshot: RawDomSnapshot): SpecNode[] {
  const byId = new Map(snapshot.nodes.map((n) => [n.id, n]));
  return snapshot.nodes.map((n) => toSpecNode(n, byId));
}

function toSpecNode(node: RawDomNode, byId: Map<string, RawDomNode>): SpecNode {
  const s = node.styles;
  const ownBg = parseCssColor(s["background-color"]);
  const bg = isTransparent(ownBg) ? inheritedBackground(node, byId) : ownBg;

  const isText = node.role === "text" || node.role === "button";
  const borderWidth = px(s["border-top-width"]);

  return {
    id: node.id,
    source: "dom",
    name: describe(node),
    role: node.role as NodeRole,
    rect: node.rect,
    depth: node.depth,
    parentId: node.parentId,
    text: node.text,
    typography: isText || node.text
      ? {
          fontFamily: primaryFamily(s["font-family"]),
          fontSize: px(s["font-size"]),
          fontWeight: weight(s["font-weight"]),
          lineHeight: px(s["line-height"]),
          letterSpacing: s["letter-spacing"] === "normal" ? 0 : px(s["letter-spacing"]),
          textTransform: s["text-transform"] || null,
          textAlign: s["text-align"] || null,
        }
      : null,
    textRuns: node.textRuns ? node.textRuns.map(toTextRun) : null,
    isInlineRun: node.isInlineRun,
    color: node.text ? toHex(parseCssColor(s["color"])) : null,
    backgroundColor: toHex(bg),
    borderColor: borderWidth && borderWidth > 0 ? toHex(parseCssColor(s["border-top-color"])) : null,
    borderWidth,
    borderRadius: [
      px(s["border-top-left-radius"]) ?? 0,
      px(s["border-top-right-radius"]) ?? 0,
      px(s["border-bottom-right-radius"]) ?? 0,
      px(s["border-bottom-left-radius"]) ?? 0,
    ],
    border: {
      width: [
        px(s["border-top-width"]) ?? 0,
        px(s["border-right-width"]) ?? 0,
        px(s["border-bottom-width"]) ?? 0,
        px(s["border-left-width"]) ?? 0,
      ],
      color: [
        toHex(parseCssColor(s["border-top-color"])),
        toHex(parseCssColor(s["border-right-color"])),
        toHex(parseCssColor(s["border-bottom-color"])),
        toHex(parseCssColor(s["border-left-color"])),
      ],
      style: s["border-top-style"] || "none",
    },
    shadows: parseShadows(s["box-shadow"]),
    image: node.image,
    overflow: {
      ...node.overflow,
      overflowX: s["overflow-x"] || "visible",
      overflowY: s["overflow-y"] || "visible",
      textOverflow: s["text-overflow"] || "clip",
      whiteSpace: s["white-space"] || "normal",
    },
    interactive: node.interactive,
    accessibleName: node.accessibleName,
    objectFit: s["object-fit"] || null,
    position: s["position"] || null,
    spacing: {
      paddingTop: px(s["padding-top"]),
      paddingRight: px(s["padding-right"]),
      paddingBottom: px(s["padding-bottom"]),
      paddingLeft: px(s["padding-left"]),
      gap: resolveGap(s),
    },
    layoutMode: layoutOf(s),
    opacity: Number(s["opacity"] ?? 1),
    selector: node.selector,
  };
}

function toTextRun(run: RawTextRun): TextRun {
  return {
    text: run.text,
    fontFamily: primaryFamily(run.fontFamily),
    fontSize: px(run.fontSize),
    fontWeight: weight(run.fontWeight),
    lineHeight: px(run.lineHeight),
    letterSpacing: run.letterSpacing === "normal" ? 0 : px(run.letterSpacing),
    color: toHex(parseCssColor(run.color)),
  };
}

function inheritedBackground(node: RawDomNode, byId: Map<string, RawDomNode>) {
  let current = node.parentId ? byId.get(node.parentId) : undefined;
  let guard = 0;
  while (current && guard++ < 20) {
    const c = parseCssColor(current.styles["background-color"]);
    if (!isTransparent(c)) return c;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return parseCssColor("#FFFFFF");
}

/**
 * `gap` computes to `normal` on non-flex/grid elements. Prefer the axis that
 * matches the flex direction so a row's `column-gap` is what gets compared
 * against Figma's horizontal auto-layout `itemSpacing`.
 */
function resolveGap(s: Record<string, string>): number | null {
  const display = s["display"] ?? "";
  if (!/flex|grid/.test(display)) return null;
  const isRow = !(s["flex-direction"] ?? "row").startsWith("column");
  const axis = isRow ? s["column-gap"] : s["row-gap"];
  return px(axis) ?? px(s["gap"]);
}

function layoutOf(s: Record<string, string>): LayoutMode {
  const display = s["display"] ?? "";
  if (!/flex|grid/.test(display)) return "none";
  return (s["flex-direction"] ?? "row").startsWith("column") ? "column" : "row";
}

/** `-apple-system, "Segoe UI", sans-serif` → `-apple-system` */
function primaryFamily(value: string | undefined): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first ? first.replace(/^["']|["']$/g, "") : null;
}

function weight(value: string | undefined): number | null {
  if (!value) return null;
  if (value === "normal") return 400;
  if (value === "bold") return 700;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function px(value: string | undefined): number | null {
  if (!value || value === "normal" || value === "auto" || value === "none") return null;
  const n = parseFloat(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function describe(node: RawDomNode): string {
  if (node.text) return `${node.tag} · "${truncate(node.text, 28)}"`;
  if (node.classes.length) return `${node.tag}.${node.classes[0]}`;
  return node.tag;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}


/**
 * Splits a computed `box-shadow` into layers.
 *
 * Comparing the whole string is useless to a developer — "expected
 * `rgba(0,0,0,.08) 0 2px 8px 0`, found `rgba(0,0,0,.1) 0 1px 4px 0`" makes them
 * diff two strings by eye. Decomposed, the report says "blur is 4px, design
 * specifies 8px", which is one number to change.
 *
 * Splitting on commas has to respect the parens inside `rgba(...)`.
 */
export function parseShadows(value: string | undefined): Shadow[] | null {
  if (!value || value === "none") return null;

  const layers: string[] = [];
  let depth = 0;
  let buffer = "";
  for (const char of value) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) {
      layers.push(buffer);
      buffer = "";
    } else buffer += char;
  }
  if (buffer.trim()) layers.push(buffer);

  const parsed = layers
    .map((layer) => {
      const inset = /\binset\b/.test(layer);
      const colorMatch = layer.match(/(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8})/);
      const numbers = layer
        .replace(/(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8})/g, "")
        .replace(/\binset\b/g, "")
        .trim()
        .split(/\s+/)
        .map((token) => parseFloat(token))
        .filter((n) => Number.isFinite(n));

      // Fewer than two numbers isn't a shadow we can meaningfully compare.
      if (numbers.length < 2) return null;

      return {
        offsetX: numbers[0] ?? 0,
        offsetY: numbers[1] ?? 0,
        blur: numbers[2] ?? 0,
        spread: numbers[3] ?? 0,
        color: toHex(parseCssColor(colorMatch?.[1] ?? "")) ?? "#000000",
        inset,
      } satisfies Shadow;
    })
    .filter((layer): layer is Shadow => layer !== null);

  return parsed.length ? parsed : null;
}
