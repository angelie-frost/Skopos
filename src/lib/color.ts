import type { Rgba } from "./types";

/**
 * Colour is where naive DQA tools produce the most noise. `#1A1A1A` vs `#1B1A1A`
 * is not a bug worth a developer's afternoon, but string equality flags it.
 * Everything here funnels into ΔE (CIE76) so "how wrong is this colour" is
 * answered perceptually rather than lexically.
 */

const NAMED: Record<string, string> = {
  transparent: "#00000000",
  white: "#FFFFFF",
  black: "#000000",
  red: "#FF0000",
  currentcolor: "#000000",
};

export function parseCssColor(input: string | null | undefined): Rgba | null {
  if (!input) return null;
  const raw = input.trim().toLowerCase();
  if (NAMED[raw]) return parseCssColor(NAMED[raw]);

  const rgbMatch = raw.match(
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.%]+))?\s*\)$/,
  );
  if (rgbMatch) {
    const [, r, g, b, a] = rgbMatch;
    return {
      r: clamp255(Number(r)),
      g: clamp255(Number(g)),
      b: clamp255(Number(b)),
      a: a === undefined ? 1 : a.endsWith("%") ? Number(a.slice(0, -1)) / 100 : Number(a),
    };
  }

  const hex = raw.replace("#", "");
  if (/^[0-9a-f]{3,8}$/.test(hex)) {
    const expand = (s: string) => parseInt(s.length === 1 ? s + s : s, 16);
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: expand(hex[0]),
        g: expand(hex[1]),
        b: expand(hex[2]),
        a: hex.length === 4 ? expand(hex[3]) / 255 : 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: expand(hex.slice(0, 2)),
        g: expand(hex.slice(2, 4)),
        b: expand(hex.slice(4, 6)),
        a: hex.length === 8 ? expand(hex.slice(6, 8)) / 255 : 1,
      };
    }
  }
  return null;
}

/** Figma stores colour as 0–1 floats in linear-ish sRGB with a separate opacity. */
export function figmaColorToRgba(
  c: { r: number; g: number; b: number; a?: number },
  opacity = 1,
): Rgba {
  return {
    r: clamp255(Math.round(c.r * 255)),
    g: clamp255(Math.round(c.g * 255)),
    b: clamp255(Math.round(c.b * 255)),
    a: (c.a ?? 1) * opacity,
  };
}

export function toHex(c: Rgba | null): string | null {
  if (!c) return null;
  const h = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  const base = `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  return c.a >= 0.999 ? base : `${base}${h(Math.round(c.a * 255))}`;
}

export function isTransparent(c: Rgba | null): boolean {
  return !c || c.a < 0.01;
}

/**
 * Flatten a semi-transparent colour over its backdrop. Without this, a Figma
 * fill at 80% opacity over white will never match the DOM's rendered value.
 */
export function composite(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a + bg.a * (1 - fg.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (f: number, b: number) => Math.round((f * fg.a + b * bg.a * (1 - fg.a)) / a);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a };
}

function srgbToLinear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** sRGB → CIE L*a*b* under D65. */
export function toLab(c: Rgba): [number, number, number] {
  const r = srgbToLinear(c.r);
  const g = srgbToLinear(c.g);
  const b = srgbToLinear(c.b);

  let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  let y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  let z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x);
  y = f(y);
  z = f(z);

  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/**
 * CIE76 ΔE. Rough reading: <1 is invisible, ~2–3 is a trained eye squinting,
 * >5 is a different colour. Those thresholds drive the grading bands.
 */
export function deltaE(a: Rgba | null, b: Rgba | null): number | null {
  if (!a || !b) return null;
  if (isTransparent(a) && isTransparent(b)) return 0;
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const [l1, a1, b1] = toLab(a.a < 1 ? composite(a, white) : a);
  const [l2, a2, b2] = toLab(b.a < 1 ? composite(b, white) : b);
  return Math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
}

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/**
 * WCAG 2.1 relative luminance and contrast ratio.
 *
 * Both colours must already be opaque — a translucent foreground has no fixed
 * contrast, it depends entirely on what sits behind it. `normalize.ts` already
 * resolves effective backgrounds up the ancestor chain, so by the time a check
 * reaches here both sides are composited.
 */
function relativeLuminance(c: Rgba): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

export function contrastRatio(foreground: Rgba, background: Rgba): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const [lighter, darker] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (lighter + 0.05) / (darker + 0.05);
}
