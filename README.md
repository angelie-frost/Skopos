# Skopos

Measures a build against the design it was made from. Crawls the rendered DOM with
Playwright, pulls the spec from the Figma REST API, pairs elements between the two, and
reports where they disagree — with the CSS to close the gap.

## Folder structure

```
skopos/
├── package.json
├── tailwind.config.ts
├── next.config.mjs
├── components.json                  # shadcn/ui config
└── src/
    ├── app/
    │   ├── layout.tsx               # fonts, root shell
    │   ├── globals.css              # design tokens live here
    │   ├── page.tsx                 # ▸ deliverable 5 — scan form + report UI
    │   └── api/
    │       └── dqa/route.ts         # orchestrator (runtime = "nodejs")
    │
    ├── components/
    │   ├── ui/                      # shadcn primitives (included)
    │   │   ├── button.tsx
    │   │   ├── input.tsx
    │   │   ├── sheet.tsx
    │   │   └── slider.tsx
    │   └── dqa/
    │       ├── score-dial.tsx       # segmented gauge + category cards
    │       ├── spec-sheet.tsx       # every measurement, passing included
    │       ├── tolerance-ruler.tsx  # signature component
    │       ├── issue-drawer.tsx     # slide-out detail + copy fix CSS
    │       └── visual-compare.tsx   # split / overlay / wipe
    │
    └── lib/
        ├── types.ts                 # SpecNode + the typed error contract
        ├── hooks.ts                 # useCountUp, useDragPercent, useLocalStorage
        ├── color.ts                 # parsing, compositing, ΔE
        ├── figma/
        │   ├── url.ts               # fileKey + node-id extraction
        │   ├── client.ts            # typed REST wrapper
        │   └── parse.ts             # ▸ deliverable 2 — Figma JSON → SpecNode
        ├── crawler/
        │   ├── extractor.ts         # ▸ deliverable 3 — runs inside the page
        │   ├── crawl.ts             # Playwright driver
        │   └── normalize.ts         # RawDomNode → SpecNode
        ├── compare/
        │   ├── tolerances.ts        # every threshold, in one place
        │   ├── match.ts             # DOM ↔ Figma pairing
        │   └── engine.ts            # ▸ deliverable 4 — checks, grades, scores
        └── report/
            ├── export.ts            # Markdown + self-contained HTML
            └── sample.ts            # synthetic report for the demo link
```

## The one idea worth knowing

`SpecNode` in `lib/types.ts` is the hinge. The Figma parser and the DOM normaliser both
compile into it, and **nothing downstream branches on which side a node came from**. Add a
third source — a Storybook story, a competitor's page — and the comparison engine needs no
changes.

Two conversions make that possible:

- **Coordinates.** Figma reports absolute canvas position. `parseFigmaTree` translates the
  root frame to (0,0) and scales by `viewportWidth / frameWidth`, so a 1440 design compared
  at 375 is uniformly scaled rather than reported as 1000px of drift.
- **Colour.** Both sides resolve to composited sRGB hex, then compare in CIE Lab. `#1A1A1A`
  vs `#1B1A1A` is ΔE 0.4 — correctly a pass, where string equality would flag it.

## Setup

```bash
npm install     # also fetches Chromium the first time
npm run dev
```

That's it — two commands. A `postinstall` hook installs the Playwright browser
on first run and skips silently afterwards.

If it can't reach the download CDN (offline, corporate proxy) the install still
**succeeds** — you get a warning and can run `npm run browser` later. A
postinstall that exits non-zero fails `npm install` outright, which would leave
you with no `node_modules` at all: a much worse problem than a missing browser.

`SKOPOS_SKIP_BROWSER=1` opts out, for CI images that bake the browser in.

<details>
<summary>Original setup instructions</summary>


Unzip, open the folder in VS Code, then:

```bash
npm install                    # ~30s
npx playwright install chromium   # ~150MB, one time
npm run dev                    # http://localhost:3000
```

Two things worth knowing before the first run:

- **`npx playwright install chromium` is not optional.** `npm install` won't fetch a browser,
  and skipping it produces a runtime error on your first scan rather than at install time.
- **The first `npm run dev` needs internet** — `next/font` fetches Inter, Space Grotesk and
  JetBrains Mono from Google Fonts at build time and caches them locally.

### Trying it without a Figma token

The empty state has a **Load a sample report** link. It loads synthetic data covering every
grade and category, so you can exercise the report view, the drawer, the tolerance rulers and
the three compare modes before wiring up real credentials. Nothing is fetched.

### Figma token

Figma → Settings → Security → Personal access tokens. It needs `file_content:read` scope. The
token is held in `localStorage`, posted per-scan, and forwarded straight to Figma — it's never
persisted server-side.

### Serverless

Vercel's Node runtime has no Chromium, and the Lambda layer limit makes bundling one
impractical. Point at a remote browser instead:

```bash
BROWSER_WS_ENDPOINT=wss://chrome.browserless.io?token=...
```

`launch()` in `crawl.ts` picks this up automatically and falls back to a local Chromium when
it's absent. Locally, leave it unset.

### Verified

`npm run typecheck` and `next build` both pass clean on Next 15.5 / React 19, with no ESLint
warnings. What has *not* been run end-to-end is a live scan against a real site and a real
Figma file — that needs credentials I don't have. Expect the matcher's tolerances to want
tuning against your pages; start in `lib/compare/tolerances.ts`.

### Colour tokens

Tokens in `globals.css` are stored as space-separated RGB channels (`--accent: 124 107 255`),
not hex. That's what makes `bg-accent/15` compile to `rgb(var(--accent) / .15)`. With a hex
value Tailwind silently drops the opacity modifier and you get an opaque fill — which is what
the previous version did throughout. Components use `bg-panel` / `text-muted` / `border-line`,
never `bg-[var(--panel)]`.

### Passing checks

`report.elements` holds every matched element, passing and failing alike, each with all of its
checks. Fully-passing elements used to be discarded into a `passingCount` integer, which made
"what is this element measuring right now?" unanswerable — the exact question a spec audit
asks. An absent element was ambiguous between "correct" and "never compared".

Three places surface this:

- **Spec sheet tab** — every check as a live-site vs Figma table, filterable by category and
  searchable by selector or layer name. Colour rows carry swatches on both sides.
- **Scan report → Show passing** — includes clean elements in the issue list.
- **Drawer → Show all N checks** — passing checks render with both values and their tolerance
  ruler, rather than being collapsed away.

Both exporters gained an "All measurements" appendix carrying the same data.

Fixing this also corrected a scoring bug. `scoreByCategory` previously added `passingCount`
back in as a proxy for the discarded checks, counting a whole clean element as a *single* pass.
Categories that run many checks per element were therefore scored against an undercounted
denominator. It now counts real checks.

### Mixed-formatting text

A paragraph is rarely uniform: `Read our <strong>terms</strong> or <a>contact us</a>` carries
two weights and two colours in one block. Three mechanisms handle this:

- **Figma side** — `parseTextRuns()` reads `characterStyleOverrides` + `styleOverrideTable`.
  Figma stores mixed formatting as a per-character array rather than child nodes, so reading
  only `node.style` returns the base weight and makes every emphasised run look broken.
- **DOM side** — `collectTextRuns()` walks inline descendants and records each distinct style.
- **Matching** — nodes flagged `isInlineRun` are excluded from pairing. A `<strong>`
  mid-sentence otherwise scores well against the whole Figma text layer, then gets graded
  against that layer's *base* style.

Comparison then uses set membership (`runSet` / `colorSet`): each rendered value is graded
against its nearest specified value. A value the design specifies but the build never renders
grades "close" rather than "fix" — missing emphasis is real but milder than rendering a weight
nobody asked for.

### line-height: normal

`normalize.ts` reads the computed `line-height` property, never a bounding box. But `normal`
has no numeric computed value, so `resolveLineHeight()` measures a probe element. The probe
must be **block**, not inline: an inline element's rect height is the font's ascent + descent,
about 4% short of the line box — enough to sit on a 2px tolerance and flag a page of body copy.

### Error contract

`POST /api/dqa` returns either a `DqaReport` or a `DqaError` and never throws past its own
boundary. `DqaError.code` is a union (`browser_unavailable`, `figma_unauthorized`,
`crawl_failed`, …) so the UI branches on the kind of failure rather than matching message
strings. Missing Chromium renders the install command in monospace instead of a stack trace.

## Known limits

- **Vertical drift.** Real pages are taller than their frames because live copy is longer
  than lorem. The matcher applies ±120px of slack and lets exact text equality rescue a
  pair, but a page that has diverged structurally will produce weak matches. Anything under
  70% confidence is badged in the UI and excluded from the score.
- **Gradients and images.** Reported as their first gradient stop. Treat those checks as
  advisory.
- **Component variants.** The Figma URL points at one frame. A page rendering a hover or
  error state won't match a frame showing the default one.

## Where to take it next

1. **Figma Variables API** (`/v1/files/:key/variables/local`) — compare against token names
   rather than resolved values, so the fix reads `var(--color-text-primary)` instead of
   `#1A1A1A`. This is the highest-value addition by a distance.
2. **Persisted scans** — the score only means something as a trend line across commits.
3. **CI mode** — a `--fail-under 85` CLI wrapping the same `compare()` call.

---

## Unpaired layers

The report used to state a count and stop — "61 layers couldn't be paired" —
which is the least actionable sentence it produced, and also the trustworthiness
signal for everything else on screen.

**View layers** opens a sheet listing every unpaired node, split by side:

- *In Figma, not on the page* — design layers with no counterpart in the build
- *On the page, not in Figma* — often legitimate (cookie banners, chat widgets)

Each entry carries **why** it went unpaired, because the three reasons have
different fixes:

| Reason | Means | Usual fix |
|---|---|---|
| `no-candidate` | Nothing of a compatible role was near it | Wrong frame or breakpoint, or the section isn't built |
| `below-threshold` | Something was close but not close enough | If the near-miss looks right, the threshold is too strict here |
| `claimed-by-another` | A stronger pair took the counterpart first | Repeated components — one instance wins, siblings orphan |

The near-miss name and score are shown for the latter two, which is usually
enough to tell whether the matcher was wrong or the design and build genuinely
diverge. Entries are grouped by reason: twenty layers sharing one cause is one
problem to solve, not twenty.

## Theming

Light and dark, plus **Match system** — the default, because a designer running
this beside Figma has already told their OS which they want, and it's the only
option that follows a mid-session switch.

Both themes define the same eleven semantic tokens (`--ink`, `--panel`,
`--line`, `--muted`, `--fg`, the three signal colours, `--accent`, and two
surface treatments), so every component is written once and nothing branches on
theme.

**The signal colours are not shared between themes.** `#2ED3A7` reads clearly on
graphite and drops to roughly 1.8:1 on white — invisible. A light theme that
reuses dark signal colours looks fine in a screenshot and fails the moment
someone tries to read an 11px "close" label. Each theme carries its own set,
measured rather than eyeballed:

| Token | Light | On white | On page |
|---|---|---|---|
| fg | `#111620` | 18.11 | 17.19 |
| muted | `#5F697C` | 5.53 | 5.25 |
| pass | `#047857` | 5.48 | 5.21 |
| close | `#A16207` | 4.92 | 4.67 |
| fix | `#CE2A3A` | 5.23 | 4.96 |
| accent | `#5847D6` | 6.39 | 6.06 |

All clear WCAG AA at any text size, which matters because signal colours are
used on small monospace labels, not just on chart fills.

Surfaces don't simply invert. Dark mode separates panels from the page by value
alone; on white that isn't enough contrast to read as raised, so light mode uses
pure white on an off-white page plus a hairline and a soft shadow, applied
through the shared `.surface` utility rather than per-component conditionals.

### No flash

A blocking inline script in `<head>` reads the stored preference and sets
`data-theme` before first paint. Setting it in a React effect would show the
default theme for a frame or two — most obvious to exactly the people who chose
light mode. `<html>` carries `suppressHydrationWarning` because that script
legitimately mutates the attribute before React hydrates.

---

## Check families

| Family | Needs a Figma match | Checks |
|---|---|---|
| Typography | yes | family (alias-aware), size, weight, line-height, letter-spacing, text-transform; mixed runs compared as sets |
| Colour | yes | text, background and border fills, as perceptual Delta-E |
| Spacing | yes | padding on four sides, gap, corner radius |
| Layout | yes | width, height, horizontal offset, stack direction |
| **Borders** | yes | per-side width and colour; flags OUTSIDE strokes as not comparable |
| **Shadows** | yes | decomposed into offset-x, offset-y, blur, spread, colour |
| **Assets** | no | broken images, aspect distortion, retina density |
| **Accessibility** | partial | WCAG contrast with design-vs-developer attribution, 44px tap targets, alt text, accessible names |
| **Invariants** | **no** | clipped text, viewport overflow, collapsed containers, sibling overlap |

### Directional borders

Figma has two encodings for stroke width and only one is trustworthy when both
are present. A frame with a border on one side carries
`individualStrokeWeights: { top: 0, right: 0, bottom: 2, left: 0 }` — **and**
a scalar `strokeWeight`, frequently a stale default from before the border was
made directional.

Reading only the scalar got the shape and the width wrong at once: a 2px
underline was reported as a 1px box on all four sides, producing four findings
for a border that exists on one side and matches. `individualStrokeWeights` is
authoritative whenever present.

### Text-driven height

Height is skipped for any element whose height is decided by its own text, not
only for `role === "text"`. An `<a>` is `interactive`, so a single-line footer
link escaped the old rule — and its height *is* its line height, so it produced
two findings for one root cause: "line-height 19.6 vs 14" and "height 19.6 vs
14", where fixing the first fixes the second.

### Auto line height

Figma encodes "Auto" as `lineHeightUnit: "INTRINSIC_%"` **together with**
`lineHeightPercent: 100`. Falling through to the percent branch computes
`fontSize x 100 / 100` — exactly the font size. Every Auto text layer therefore
reported its *font size* as its line height, and a 24px heading rendering at
28px was flagged as "28px, design specifies 24px" against a number the design
never specified.

`lineHeightPx` is the correct source in every case including Auto: it holds the
value Figma actually renders, derived from the font's own metrics. The browser
derives `normal` from the same metrics, so the two agree within a pixel and the
tolerance absorbs the rest. The check stays alive — a hardcoded
`line-height: 40px` on an Auto heading is still caught.

### Text wrappers and their boxes

A pill in Figma is a frame wrapping a text layer. The DOM renders both as one
element:

    Figma:  Pill (FRAME — fill, radius, padding, stroke)
              └─ "Section 1" (TEXT)

    DOM:    <span class="badge">Section 1</span>

The matcher pairs on text, so the span paired with the TEXT layer — the only
node carrying those words. Everything then compared against the wrong box:
width 75.5px against the text's 56px, `left` off by exactly the pill's 10px
padding, and a border reported as absent because the stroke lives on the frame.

Worse were the checks that never appeared: a TEXT node has no fill, radius or
padding, so a coloured pill produced a report with no background check at all —
which reads as a passing pill.

`compare/collapse.ts` merges the two: typography from the text layer, box from
the wrapper, compared against the single element that renders both. The decision
is measured rather than assumed — whichever Figma rect the DOM element actually
resembles wins, so a span that really is just words is left alone. Wrappers with
more than one child are real containers and never collapse.

### Phantom borders

Figma carries a `strokeWeight` on nodes that have **no strokes at all** — it is
a default property, not evidence of a border. A designer who once drew a border
and deleted it leaves `strokes: []` with `strokeWeight: 1` behind.

Keying the border spec off `strokeWeight > 0` therefore fabricated a 1px border
on all four sides of every plain frame in a file, which reported as
"0px → 1px, border missing" against builds that were entirely correct.

A border is now only read from Figma when three things hold: at least one
non-hidden stroke paint exists, `strokeWeight` is above zero, and the paint is
not fully transparent. `strokeAlign` is left undefined without a real stroke, so
the stroke-alignment branch cannot fire on a node with nothing to align.

Related: uniform borders collapse to a single check rather than four identical
rows, and a border the design specifies but the build omits grades as **fix**
rather than being softened to "close" by the 1px tolerance band.

### Why invariants matter more than their size suggests

Every CSS property can be correct while the component is visibly broken: text
clipped mid-word, two siblings overlapping, content pushed past the viewport
edge, an image that failed to load but still occupies its box. Property
comparison is structurally blind to all of it.

These are computed from rectangles and scroll metrics, so they need no design
counterpart. This is the coverage a pixel diff used to provide, recovered
without images — which is what makes "no screenshot comparison" a design
decision rather than a blind spot.

Two exclusions worth knowing. Overlap skips SVG internals (`g`, `path`, `line`
and friends), because overlapping shapes are how icons are drawn — including
them produced six false positives out of eleven findings in earlier testing. It
also skips absolutely and fixed-positioned elements, which are meant to overlap.

### Accessibility attribution

When the build renders the design's colour and *that colour* fails WCAG, there
is nothing engineering can do without a design decision. Those findings are
relabelled "Contrast (design issue)" and downgraded, rather than sent to a
developer as an unfixable ticket.

## Scan history

Every scan is recorded to `.skopos/history/` and diffed against the previous
scan of the same target — dev URL plus Figma node plus breakpoint, since
comparing a desktop run to a mobile one would be meaningless.

The banner splits changes four ways because they carry different instructions:

| Bucket | Meaning |
|---|---|
| **New** | Absent last time, present now — a regression, and the most urgent thing on the page even when the score improved |
| **Moved** | Still failing, but the value changed — someone is working on it |
| **Fixed** | Gone since last time |
| **Unchanged** | Untouched |

Findings are keyed on `figmaNodeId + property`. DOM ids are positional, so a
DOM-keyed diff would report everything below an inserted section as both fixed
and reintroduced.

Screenshots are stripped before writing — the history answers "did the numbers
move", which needs findings, not pictures. Capped at 60 runs, oldest evicted.
Accepted deviations are excluded from the comparison. `GET /api/history` lists
runs; `DELETE` clears them.

## Scope

The **Scope** field takes a CSS selector and limits the scan to one component.
This was supported end to end in the crawler and simply had no field.

Worth using: a whole-page scan produces a long report with a low match rate,
while a component scanned against its own Figma frame produces a short report
with a high one. It is usually the faster way to work through a fix cycle.
