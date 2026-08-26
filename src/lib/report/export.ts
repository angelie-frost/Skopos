import type { Check, DqaReport, Issue } from "../types";

/**
 * Two export shapes, two audiences.
 *
 * Markdown goes into a PR description or a ticket, so it leads with the CSS a
 * developer can paste and skips anything that needs a viewer.
 *
 * HTML is the artefact you send a stakeholder — self-contained, screenshots
 * inlined as data URLs, no build step, opens from a file:// path.
 */

const MARK: Record<string, string> = { pass: "✅", close: "⚠️", fix: "❌" };

export function toMarkdown(report: DqaReport): string {
  const { meta } = report;
  const lines: string[] = [];

  lines.push(`# Skopos DQA report — ${hostOf(meta.devUrl)}`);
  lines.push("");
  const failing = report.elements.filter((element) => element.grade !== "pass");
  lines.push(
    `**Score ${report.score}/100** · ${meta.breakpoint} (${meta.viewportWidth}px) · ${failing.length} elements need attention, ${report.passingCount} clean`,
  );
  lines.push("");
  lines.push(`- Dev build: ${meta.devUrl}`);
  lines.push(`- Figma frame: ${meta.figmaUrl}`);
  lines.push(`- Scanned: ${new Date(meta.scannedAt).toUTCString()}`);
  if (meta.scale !== 1) {
    lines.push(
      `- Design frame is ${meta.figmaFrameWidth}px, compared at ${meta.viewportWidth}px — specs scaled ×${meta.scale}.`,
    );
  }
  lines.push("");

  lines.push("## Category scores");
  lines.push("");
  lines.push("| Category | Score | Pass | Close | Fix |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  for (const c of report.categories) {
    lines.push(`| ${title(c.category)} | ${c.score} | ${c.pass} | ${c.close} | ${c.fix} |`);
  }
  lines.push("");

  const bySection = groupBySection(failing);

  for (const [section, issues] of bySection) {
    lines.push(`## ${section}`);
    lines.push("");

    for (const issue of issues) {
      const failing = issue.checks.filter((c) => c.grade !== "pass");
      lines.push(`### ${MARK[issue.grade]} ${issue.elementName}`);
      lines.push("");
      lines.push(`\`${issue.selector}\` ← Figma layer **${issue.figmaLayerName}**`);
      if (issue.matchConfidence < 0.7) {
        lines.push("");
        lines.push(`> Match confidence ${Math.round(issue.matchConfidence * 100)}% — worth confirming this is the right layer before acting.`);
      }
      lines.push("");
      lines.push("| Property | Found | Expected | Off by |");
      lines.push("| --- | --- | --- | --- |");
      for (const check of failing) {
        lines.push(
          `| \`${check.property}\` | ${check.found} | ${check.expected} | ${formatDelta(check)} |`,
        );
      }
      lines.push("");

      const fixes = failing.map((c) => c.cssFix).filter(Boolean);
      if (fixes.length) {
        lines.push("```css");
        lines.push(`${issue.selector} {`);
        for (const fix of fixes) {
          for (const line of fix!.split("\n")) lines.push(`  ${line}`);
        }
        lines.push("}");
        lines.push("```");
        lines.push("");
      }
    }
  }

  // Full measurement appendix. The sections above are the handoff; this is the
  // audit trail — every property compared, including the ones that agreed.
  lines.push("## All measurements");
  lines.push("");
  lines.push("Every property compared, passing included. `=` means within tolerance.");
  lines.push("");

  for (const element of report.elements) {
    lines.push(`<details><summary><code>${element.selector}</code> — ${element.elementName} (${element.score}/100)</summary>`);
    lines.push("");
    lines.push("| Property | Live site | Figma | Δ |");
    lines.push("| --- | --- | --- | --- |");
    for (const check of element.checks) {
      const delta = check.grade === "pass" ? "=" : formatDelta(check);
      lines.push(`| \`${check.property}\` | ${check.found} | ${check.expected} | ${delta} |`);
    }
    lines.push("");
    lines.push("</details>");
    lines.push("");
  }

  if (report.unmatched.length) {
    lines.push("## Unmatched");
    lines.push("");
    lines.push("Nothing was paired for these, so they went unchecked rather than being graded as failures.");
    lines.push("");
    for (const node of report.unmatched.slice(0, 30)) {
      lines.push(`- ${node.source === "figma" ? "In Figma only" : "On the page only"}: ${node.name}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function toHtml(report: DqaReport): string {
  const rows = report.elements
    .filter((element) => element.grade !== "pass")
    .map((issue) => {
      const checks = issue.checks
        .filter((c) => c.grade !== "pass")
        .map(
          (c) => `<tr>
            <td><code>${escape(c.property)}</code></td>
            <td class="found">${escape(c.found)}</td>
            <td class="expected">${escape(c.expected)}</td>
            <td class="delta">${escape(formatDelta(c))}</td>
          </tr>`,
        )
        .join("");

      const css = issue.checks
        .filter((c) => c.cssFix)
        .map((c) => `  ${c.cssFix}`)
        .join("\n");

      return `<article class="issue ${issue.grade}">
        <header>
          <span class="pill ${issue.grade}">${issue.grade === "fix" ? "Fix needed" : "Close"}</span>
          <h3>${escape(issue.elementName)}</h3>
          <p class="meta"><code>${escape(issue.selector)}</code> ← ${escape(issue.figmaLayerName)}</p>
        </header>
        <table><thead><tr><th>Property</th><th>Found</th><th>Expected</th><th>Off by</th></tr></thead><tbody>${checks}</tbody></table>
        ${css ? `<pre><code>${escape(issue.selector)} {\n${escape(css)}\n}</code></pre>` : ""}
      </article>`;
    })
    .join("");

  const categoryCards = report.categories
    .map(
      (c) => `<div class="card">
        <p class="label">${title(c.category)}</p>
        <p class="value">${c.score}</p>
        <p class="sub">${c.fix} to fix · ${c.close} close</p>
      </div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Skopos DQA report — ${escape(hostOf(report.meta.devUrl))}</title>
<style>
  :root{--ink:#0C0F16;--panel:#151A24;--line:#242B38;--muted:#8B93A5;--fg:#E7EAF0;
        --pass:#2ED3A7;--close:#F5B93B;--fix:#FF5C7A;--accent:#7C6BFF}
  *{box-sizing:border-box}
  body{margin:0;background:var(--ink);color:var(--fg);
       font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
  .wrap{max-width:1080px;margin:0 auto;padding:48px 24px 96px}
  h1{font-size:32px;letter-spacing:-.02em;margin:0 0 4px}
  .sub,.meta{color:var(--muted);font-size:13px}
  code,pre{font-family:ui-monospace,"JetBrains Mono",SFMono-Regular,monospace;font-size:12.5px}
  .score{display:flex;align-items:baseline;gap:12px;margin:28px 0}
  .score b{font-size:64px;line-height:1;letter-spacing:-.04em}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:24px 0 40px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px}
  .card .label{margin:0;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.08em}
  .card .value{margin:6px 0 2px;font-size:30px;font-weight:600;letter-spacing:-.02em}
  .issue{background:var(--panel);border:1px solid var(--line);border-left-width:3px;border-radius:10px;padding:20px;margin-bottom:14px}
  .issue.fix{border-left-color:var(--fix)} .issue.close{border-left-color:var(--close)}
  .issue h3{margin:8px 0 2px;font-size:16px}
  .pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;letter-spacing:.04em;text-transform:uppercase}
  .pill.fix{background:rgba(255,92,122,.14);color:var(--fix)}
  .pill.close{background:rgba(245,185,59,.14);color:var(--close)}
  table{width:100%;border-collapse:collapse;margin:14px 0 0}
  th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);padding:6px 8px;border-bottom:1px solid var(--line)}
  td{padding:7px 8px;border-bottom:1px solid var(--line);font-size:13px}
  td.found{color:var(--fix)} td.expected{color:var(--pass)} td.delta{color:var(--muted)}
  pre{background:#0A0D13;border:1px solid var(--line);border-radius:8px;padding:14px;overflow:auto;margin:14px 0 0}
  .shots{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:32px 0}
  .shots figure{margin:0} .shots img{width:100%;border:1px solid var(--line);border-radius:8px;display:block}
  figcaption{color:var(--muted);font-size:12px;margin-bottom:6px}
  h2{font-size:20px;margin:40px 0 4px;letter-spacing:-.01em}
  details.spec{background:var(--panel);border:1px solid var(--line);border-radius:10px;margin-bottom:8px;padding:12px 16px}
  details.spec summary{cursor:pointer;font-size:13px}
  details.spec tr.pass td{color:var(--muted)}
  details.spec tr.close td:nth-child(2){color:var(--close)}
  details.spec tr.fix td:nth-child(2){color:var(--fix)}
</style></head>
<body><div class="wrap">
  <h1>Skopos DQA report</h1>
  <p class="sub">${escape(report.meta.devUrl)} · ${report.meta.breakpoint} ${report.meta.viewportWidth}px · ${new Date(report.meta.scannedAt).toUTCString()}</p>
  <div class="score"><b>${report.score}</b><span class="sub">out of 100 · ${report.elements.length - report.passingCount} elements need attention · ${report.passingCount} clean</span></div>
  <div class="cards">${categoryCards}</div>
  <div class="shots">
    <figure><figcaption>Dev build</figcaption><img src="${report.screenshots.dev}" alt="Dev build screenshot"></figure>
    <figure><figcaption>Figma frame</figcaption><img src="${report.screenshots.figma}" alt="Figma frame render"></figure>
  </div>
  ${rows}
  <h2>All measurements</h2>
  <p class="sub">Every property compared, passing included.</p>
  ${specTables(report)}
</div></body></html>`;
}

export function downloadReport(report: DqaReport, format: "md" | "html"): void {
  const content = format === "md" ? toMarkdown(report) : toHtml(report);
  const blob = new Blob([content], {
    type: format === "md" ? "text/markdown" : "text/html",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `skopos-${hostOf(report.meta.devUrl)}-${report.meta.breakpoint}.${format}`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Full audit trail: one table per element, every check listed. */
function specTables(report: DqaReport): string {
  return report.elements
    .map(
      (element) => `<details class="spec">
        <summary><code>${escape(element.selector)}</code> — ${escape(element.elementName)} <span class="sub">${element.score}/100</span></summary>
        <table><thead><tr><th>Property</th><th>Live site</th><th>Figma</th><th>&Delta;</th></tr></thead><tbody>
        ${element.checks
          .map(
            (check) => `<tr class="${check.grade}">
              <td><code>${escape(check.property)}</code></td>
              <td>${escape(check.found)}</td>
              <td>${escape(check.expected)}</td>
              <td class="delta">${check.grade === "pass" ? "=" : escape(formatDelta(check))}</td>
            </tr>`,
          )
          .join("")}
        </tbody></table>
      </details>`,
    )
    .join("");
}

function groupBySection(issues: Issue[]): Map<string, Issue[]> {
  const map = new Map<string, Issue[]>();
  for (const issue of issues) {
    const list = map.get(issue.section) ?? [];
    list.push(issue);
    map.set(issue.section, list);
  }
  return map;
}

export function formatDelta(check: Check): string {
  if (check.delta === null) return "—";
  const sign = check.delta > 0 ? "+" : "";
  return `${sign}${check.delta}${check.deltaUnit === "px" ? "px" : check.deltaUnit === "ΔE" ? " ΔE" : ""}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "site";
  }
}

function title(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function escape(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
