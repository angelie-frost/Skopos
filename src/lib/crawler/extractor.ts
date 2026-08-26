/**
 * The function in this file runs *inside the page*, serialised across the CDP
 * bridge by `page.evaluate`. Two hard constraints follow from that:
 *
 *   1. It may not close over anything from the Node module scope. Every helper
 *      is declared inside the function body. This looks redundant; it is not.
 *   2. Its return value must be structured-clone-safe. No DOM nodes, no
 *      functions, no `undefined` inside arrays.
 *
 * It returns a *raw* snapshot. Normalisation into SpecNode happens back in Node
 * (see `normalize.ts`) so the expensive, testable logic stays out of the page.
 */

export interface RawDomNode {
  id: string;
  selector: string;
  tag: string;
  classes: string[];
  role: string;
  text: string | null;
  depth: number;
  parentId: string | null;
  rect: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
  /** True when the element paints nothing itself — a pure layout wrapper. */
  isTransparentWrapper: boolean;
  /** Distinct style runs inside this text block, base style first. */
  textRuns: RawTextRun[] | null;
  /** True when this element is an inline fragment inside a larger text block. */
  isInlineRun: boolean;
  /** Nearest ancestor section/landmark, used to group the report. */
  section: string;
  /** Populated for <img>. naturalWidth 0 means the source failed to load. */
  image: {
    naturalWidth: number;
    naturalHeight: number;
    complete: boolean;
    src: string;
    /** null = attribute absent (a defect). "" = explicitly decorative (fine). */
    alt: string | null;
  } | null;
  /**
   * Overflow probe. `scrollWidth > clientWidth` with hidden overflow and no
   * ellipsis means characters are invisible to the user — a defect where every
   * individual CSS property is still correct.
   */
  overflow: {
    scrollWidth: number;
    scrollHeight: number;
    clientWidth: number;
    clientHeight: number;
  };
  /** Anything a user can click, tap or focus. */
  interactive: boolean;
  accessibleName: string | null;
}

export interface RawTextRun {
  text: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  letterSpacing: string;
  color: string;
}

export interface RawDomSnapshot {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  documentHeight: number;
  nodes: RawDomNode[];
  /** Fonts the page actually loaded — catches silent fallback substitution. */
  loadedFonts: string[];
}

/** Properties pulled per element. Keep this list tight: it is O(nodes × props). */
export const TRACKED_PROPERTIES = [
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-transform",
  "text-align",
  "color",
  "background-color",
  "background-image",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-bottom",
  "gap",
  "row-gap",
  "column-gap",
  "display",
  "flex-direction",
  "align-items",
  "justify-content",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "border-top-width",
  "border-top-color",
  // Per-side borders: a lone `border-bottom` divider is a common pattern that
  // reading only the top edge misses entirely.
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-style",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "box-shadow",
  // Assets
  "object-fit",
  // Structural invariants — these need no Figma counterpart.
  "overflow-x",
  "overflow-y",
  "text-overflow",
  "white-space",
  "position",
  "z-index",
  "opacity",
  "position",
] as const;

/**
 * Serialised into the page by Playwright. Arguments come through as one
 * structured-clone-able object.
 */
export function extractComputedStyles(args: {
  properties: readonly string[];
  scopeSelector: string;
  minSize: number;
  maxNodes: number;
}): RawDomSnapshot {
  const { properties, scopeSelector, minSize, maxNodes } = args;

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "META", "LINK", "TITLE", "HEAD",
    "BR", "TEMPLATE", "SOURCE", "TRACK", "PATH", "DEFS", "CLIPPATH", "G",
  ]);

  const scope = document.querySelector(scopeSelector) ?? document.body;

  /**
   * Longhand -> shorthand fallback chains.
   *
   * `getComputedStyle` normally resolves longhands, but not always: inside
   * shadow roots, on detached nodes, and in some SVG contexts a longhand comes
   * back as the empty string while the shorthand is populated. Reading blind
   * yields `parseFloat("") === NaN`, which then propagates into the report as a
   * phantom "0px vs 16px" failure. Each longhand names the shorthands to fall
   * back to, and which slice of the shorthand applies.
   */
  const SHORTHAND_FALLBACK: Record<string, { shorthand: string; index: number }> = {
    "padding-top": { shorthand: "padding", index: 0 },
    "padding-right": { shorthand: "padding", index: 1 },
    "padding-bottom": { shorthand: "padding", index: 2 },
    "padding-left": { shorthand: "padding", index: 3 },
    "margin-top": { shorthand: "margin", index: 0 },
    "margin-bottom": { shorthand: "margin", index: 2 },
    "border-top-left-radius": { shorthand: "border-radius", index: 0 },
    "border-top-right-radius": { shorthand: "border-radius", index: 1 },
    "border-bottom-right-radius": { shorthand: "border-radius", index: 2 },
    "border-bottom-left-radius": { shorthand: "border-radius", index: 3 },
    "row-gap": { shorthand: "gap", index: 0 },
    "column-gap": { shorthand: "gap", index: 1 },
    "border-top-width": { shorthand: "border-width", index: 0 },
  };

  /** CSS box shorthands expand 1/2/3 values to 4 by the standard rules. */
  function expandBox(value: string): [string, string, string, string] | null {
    const parts = value.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return null;
    const [a, b = a, c = a, d = b] = parts;
    return [a, b, c, d];
  }

  function readProperty(style: CSSStyleDeclaration, property: string): string {
    const direct = style.getPropertyValue(property);
    if (direct && direct.trim()) return direct.trim();

    const fallback = SHORTHAND_FALLBACK[property];
    if (!fallback) return "";

    const shorthand = style.getPropertyValue(fallback.shorthand);
    if (!shorthand || !shorthand.trim()) return "";

    const expanded = expandBox(shorthand);
    return expanded ? expanded[fallback.index] : "";
  }

  /**
   * A rect is unusable if any component is non-finite. That happens on nodes
   * inside `content-visibility: hidden` subtrees and on elements a layout pass
   * hasn't reached yet — both report NaN rather than throwing.
   */
  function isUsableRect(rect: DOMRect): boolean {
    return (
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top)
    );
  }
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const nodes: RawDomNode[] = [];

  // ---- helpers (must live inside — this whole function is stringified) ----

  function isRenderable(el: Element, style: CSSStyleDeclaration, rect: DOMRect): boolean {
    if (SKIP_TAGS.has(el.tagName)) return false;
    if (!isUsableRect(rect)) return false;
    if (style.display === "none" || style.visibility === "hidden") return false;
    // `opacity` can come back empty on some nodes; treat that as fully opaque
    // rather than letting NaN < 0.05 quietly evaluate false.
    const opacity = parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity < 0.05) return false;
    if (rect.width < minSize || rect.height < minSize) return false;
    // Off-canvas: negative x beyond the viewport is the classic a11y-hidden trick.
    if (rect.right < 0 || rect.left > viewportWidth) return false;
    if (el.getAttribute("aria-hidden") === "true" && !el.querySelector("img")) return false;
    return true;
  }

  /** Tags that carry inline emphasis rather than structure. */
  const INLINE_RUN_TAGS = new Set([
    "SPAN", "STRONG", "B", "EM", "I", "A", "MARK", "CODE", "SMALL",
    "U", "S", "SUB", "SUP", "ABBR", "CITE", "Q", "TIME", "VAR", "KBD",
  ]);

  /**
   * True when this element is emphasis *inside* a sentence rather than a block
   * in its own right.
   *
   * The distinction that matters: `<p>Read the <strong>terms</strong></p>` has a
   * parent holding its own text, so the <strong> is a run. A `<nav><a>Home</a>`
   * has a parent with no text of its own, so that <a> is a standalone element
   * that may well have its own Figma layer. Getting this wrong in the permissive
   * direction merely loses a check; getting it wrong the other way produces the
   * false positives this exists to kill.
   */
  function isInlineTextRun(el: Element, style: CSSStyleDeclaration): boolean {
    if (!INLINE_RUN_TAGS.has(el.tagName)) return false;
    if (!style.display.startsWith("inline")) return false;

    const parent = el.parentElement;
    if (!parent) return false;

    // Does the parent hold text of its own, alongside this element?
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim()) return true;
    }

    // Or several inline siblings, i.e. a run of mixed formatting.
    const inlineSiblings = Array.from(parent.children).filter((c) => INLINE_RUN_TAGS.has(c.tagName));
    return inlineSiblings.length > 1;
  }

  /**
   * Walks a text block's descendants and records every distinct style run.
   * Returns null for elements holding no text.
   */
  function collectTextRuns(el: Element, blockStyle: CSSStyleDeclaration): RawTextRun[] | null {
    const runs: RawTextRun[] = [];
    const seen = new Set<string>();

    const record = (text: string, style: CSSStyleDeclaration) => {
      const trimmed = text.replace(/\s+/g, " ").trim();
      if (!trimmed) return;

      const run: RawTextRun = {
        text: trimmed.slice(0, 120),
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: resolveLineHeight(style),
        letterSpacing: style.letterSpacing,
        color: style.color,
      };

      // Deduplicate on styling, not on text — "**bold** ... **bold**" is one run.
      const key = [run.fontFamily, run.fontSize, run.fontWeight, run.lineHeight, run.letterSpacing, run.color].join("|");
      if (seen.has(key)) return;
      seen.add(key);
      runs.push(run);
    };

    const walk = (node: Node, inheritedStyle: CSSStyleDeclaration, depth: number) => {
      if (depth > 6 || runs.length >= 12) return;

      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          record(child.textContent ?? "", inheritedStyle);
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const element = child as Element;
          if (SKIP_TAGS.has(element.tagName)) continue;
          try {
            const childStyle = window.getComputedStyle(element);
            // Block-level descendants are their own text blocks and will be
            // visited by the main walk; don't absorb their runs into this one.
            if (!childStyle.display.startsWith("inline")) continue;
            walk(element, childStyle, depth + 1);
          } catch {
            /* torn-down node — skip */
          }
        }
      }
    };

    walk(el, blockStyle, 0);
    return runs.length ? runs : null;
  }

  /**
   * Resolves `line-height: normal` to the value the browser actually renders.
   *
   * The probe must be a *block* element. An inline probe's bounding rect is the
   * font's ascent + descent, which is roughly 4% short of the line box — enough
   * to sit right on a 2px tolerance and flag half a page of body copy. A block
   * containing a single line has a height equal to the line box exactly.
   */
  function resolveLineHeight(style: CSSStyleDeclaration): string {
    if (style.lineHeight !== "normal") return style.lineHeight;

    const probe = document.createElement("div");
    probe.textContent = "Mg";
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    probe.style.whiteSpace = "nowrap";
    probe.style.display = "block";
    probe.style.padding = "0";
    probe.style.border = "0";
    probe.style.lineHeight = "normal";
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontWeight = style.fontWeight;
    probe.style.fontStyle = style.fontStyle;

    document.body.appendChild(probe);
    const measured = probe.getBoundingClientRect().height;
    probe.remove();

    return measured > 0 ? `${Math.round(measured * 100) / 100}px` : style.lineHeight;
  }

  function ownText(el: Element): string | null {
    let out = "";
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) out += child.textContent ?? "";
    }
    const trimmed = out.replace(/\s+/g, " ").trim();
    return trimmed.length ? trimmed : null;
  }

  /**
   * Build a selector that survives a rebuild. Preference order:
   * id → data-testid → tag + stable classes + :nth-of-type. Hashed CSS-module
   * and utility classes are dropped, otherwise the selector rots every deploy.
   */
  function buildSelector(el: Element): string {
    if (el.id && !/^[0-9]/.test(el.id) && !/\d{4,}/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const testId = el.getAttribute("data-testid") ?? el.getAttribute("data-test");
    if (testId) return `[data-testid="${testId}"]`;

    const parts: string[] = [];
    let current: Element | null = el;
    let hops = 0;

    while (current && current !== document.body && hops < 4) {
      // Bind to a const so the closures below don't widen `current` to null.
      const el: Element = current;
      let part = el.tagName.toLowerCase();
      const stable = Array.from(el.classList).filter(
        (c) => c.length > 2 && !/^(css|sc|jsx|_|Mui.*-)/.test(c) && !/[a-z]{2,}_[a-zA-Z0-9]{5,}/.test(c) && !/\d{3,}/.test(c),
      );
      if (stable.length) part += "." + stable.slice(0, 2).map((c) => CSS.escape(c)).join(".");

      const parent: Element | null = el.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
        if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(el) + 1})`;
      }
      parts.unshift(part);
      if (el.id || stable.length) break;
      current = parent;
      hops++;
    }
    return parts.join(" > ");
  }

  function roleOf(el: Element, style: CSSStyleDeclaration, text: string | null): string {
    const tag = el.tagName.toLowerCase();
    const explicit = el.getAttribute("role");
    if (explicit === "button" || tag === "button") return "button";
    if (tag === "a" && text) return "button";
    if (["input", "select", "textarea"].includes(tag)) return "input";
    if (tag === "img" || tag === "picture" || tag === "video") return "image";
    if (tag === "svg") return "icon";
    if (style.backgroundImage && style.backgroundImage !== "none" && !text) return "image";
    if (text) return "text";
    return "container";
  }

  function imageInfo(el: Element) {
    if (el.tagName !== "IMG") return null;
    const img = el as HTMLImageElement;
    return {
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      complete: img.complete,
      src: (img.currentSrc || img.src || "").slice(0, 300),
      // `alt=""` is valid and means decorative. A *missing* attribute is the
      // defect, so null and "" must stay distinguishable.
      alt: img.hasAttribute("alt") ? img.alt : null,
    };
  }

  const INTERACTIVE_TAGS = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"]);
  const INTERACTIVE_ROLES = new Set([
    "button", "link", "checkbox", "radio", "switch", "tab", "menuitem",
  ]);

  function isInteractive(el: Element): boolean {
    if (INTERACTIVE_TAGS.has(el.tagName)) return true;
    const role = el.getAttribute("role");
    if (role && INTERACTIVE_ROLES.has(role)) return true;
    // A div with a tabindex is a hand-rolled control and still needs a target.
    return el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1";
  }

  /** Approximates the accname algorithm — enough for alt and label checks. */
  function accessibleNameOf(el: Element): string | null {
    const label = el.getAttribute("aria-label");
    if (label?.trim()) return label.trim();

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const target = document.getElementById(labelledBy);
      if (target?.textContent?.trim()) return target.textContent.trim();
    }

    if (el.tagName === "IMG") {
      const alt = (el as HTMLImageElement).getAttribute("alt");
      return alt === null ? null : alt.trim();
    }

    if (el.tagName === "INPUT") {
      if (el.id) {
        const bound = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (bound?.textContent?.trim()) return bound.textContent.trim();
      }
      const placeholder = (el as HTMLInputElement).placeholder;
      if (placeholder?.trim()) return placeholder.trim();
    }

    const text = el.textContent?.replace(/\s+/g, " ").trim();
    return text?.length ? text.slice(0, 120) : null;
  }

  function sectionOf(el: Element): string {
    let current: Element | null = el;
    while (current && current !== document.body) {
      const tag = current.tagName.toLowerCase();
      if (["header", "nav", "main", "footer", "aside", "section", "article"].includes(tag)) {
        const label =
          current.getAttribute("aria-label") ??
          current.getAttribute("id") ??
          current.querySelector("h1,h2,h3")?.textContent?.trim().slice(0, 40);
        return label ? `${tag} · ${label}` : tag;
      }
      current = current.parentElement;
    }
    return "document";
  }

  function paintsSomething(style: CSSStyleDeclaration): boolean {
    const bg = style.backgroundColor;
    const hasBg = bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
    const hasImage = style.backgroundImage !== "none";
    const hasBorder = parseFloat(style.borderTopWidth) > 0;
    const hasShadow = style.boxShadow !== "none";
    return hasBg || hasImage || hasBorder || hasShadow;
  }

  // ---- walk ----

  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
  const idByElement = new Map<Element, string>();
  let index = 0;
  let current: Element | null = scope as Element;

  while (current && nodes.length < maxNodes) {
    // getComputedStyle throws on a node whose document was torn down mid-walk,
    // which happens on pages that swap their own DOM during our scroll pass.
    let style: CSSStyleDeclaration;
    let rect: DOMRect;
    try {
      style = window.getComputedStyle(current);
      rect = current.getBoundingClientRect();
    } catch {
      current = walker.nextNode() as Element | null;
      continue;
    }

    if (isRenderable(current, style, rect)) {
      const id = `dom-${index++}`;
      idByElement.set(current, id);

      const styles: Record<string, string> = {};
      for (const prop of properties) {
        styles[prop] = readProperty(style, prop);
      }

      // Resolve `normal` via a block probe so Figma's "Auto" has a comparable
      // number. See resolveLineHeight for why the probe must not be inline.
      if (styles["line-height"] === "normal") {
        styles["line-height"] = resolveLineHeight(style);
        styles["line-height-source"] = "measured";
      }

      let depth = 0;
      let walkUp: Element | null = current.parentElement;
      let parentId: string | null = null;
      while (walkUp) {
        const found = idByElement.get(walkUp);
        if (found && parentId === null) parentId = found;
        depth++;
        walkUp = walkUp.parentElement;
      }

      const text = ownText(current);
      nodes.push({
        id,
        selector: buildSelector(current),
        tag: current.tagName.toLowerCase(),
        classes: Array.from(current.classList).slice(0, 6),
        role: roleOf(current, style, text),
        text,
        depth,
        parentId,
        rect: {
          x: Math.round((rect.left + window.scrollX) * 100) / 100,
          y: Math.round((rect.top + window.scrollY) * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        },
        styles,
        isTransparentWrapper: !paintsSomething(style) && !text,
        textRuns: collectTextRuns(current, style),
        isInlineRun: isInlineTextRun(current, style),
        section: sectionOf(current),
        image: imageInfo(current),
        overflow: {
          scrollWidth: (current as HTMLElement).scrollWidth,
          scrollHeight: (current as HTMLElement).scrollHeight,
          clientWidth: (current as HTMLElement).clientWidth,
          clientHeight: (current as HTMLElement).clientHeight,
        },
        interactive: isInteractive(current),
        accessibleName: accessibleNameOf(current),
      });
    }

    current = walker.nextNode() as Element | null;
  }

  const loadedFonts: string[] = [];
  try {
    document.fonts.forEach((f) => {
      if (f.status === "loaded" && !loadedFonts.includes(f.family)) loadedFonts.push(f.family);
    });
  } catch {
    /* Font Loading API unavailable — non-fatal, the family check just gets noisier. */
  }

  return {
    url: location.href,
    title: document.title,
    viewport: { width: viewportWidth, height: viewportHeight },
    documentHeight: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    nodes,
    loadedFonts,
  };
}
