const fs = require("fs");
const path = require("path");

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function generateHtmlReport({ stats, runStartedAt, deviceInfo = {}, tests = [] }, htmlPath) {
  fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
  const verdict = stats.failed === 0 && stats.total > 0 ? "PASSED" : "FAILED";
  const badgeColor = verdict === "PASSED" ? "#10b981" : "#ef4444";

  const catBars = stats.categories
    .map((c) => {
      const pct = c.total > 0 ? Math.round((c.passed / c.total) * 100) : 0;
      const color = c.failed === 0 ? "#10b981" : "#ef4444";
      return `<div class="bar-item">
        <div class="bar-top"><span>${escapeHtml(c.category)}</span><span>${c.passed}/${c.total} (${pct}%) &middot; avg ${c.avgMs}ms</span></div>
        <div class="track"><div class="fill" style="width:${pct}%;background:${color}"></div></div>
      </div>`;
    })
    .join("\n");

  const rowsHtml = tests
    .map(
      (t) => `<tr data-status="${escapeHtml(t.status)}">
      <td><code>${escapeHtml(t.id)}</code></td>
      <td>${escapeHtml(t.category)}</td>
      <td>${escapeHtml(t.name)}</td>
      <td><span class="pill pill-${t.status.toLowerCase()}">${escapeHtml(t.status)}</span></td>
      <td>${t.durationMs} ms</td>
      <td>${escapeHtml(t.expected)}</td>
      <td>${escapeHtml(t.actual)}</td>
    </tr>`
    )
    .join("\n");

  const failedBlocks = tests
    .filter((t) => t.status === "FAILED")
    .map(
      (f) => `<div class="fail-box">
      <strong>${escapeHtml(f.id)} &mdash; ${escapeHtml(f.category)}: ${escapeHtml(f.name)}</strong>
      <pre>${escapeHtml(f.stack || f.error)}</pre>
    </div>`
    )
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>FinMonitor Android Appium E2E Report</title>
<style>
  :root{--bg:#0b1220;--card:#111b2e;--border:#1e293b;--text:#e2e8f0;--muted:#94a3b8;--accent:#8b5cf6;--ok:#10b981;--err:#ef4444}
  *{box-sizing:border-box} body{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}
  .wrap{max-width:1280px;margin:0 auto}
  .hero{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:14px;margin-bottom:20px}
  h1{margin:0;font-size:1.5rem} .sub{color:var(--muted);margin-top:6px;font-size:.9rem}
  .verdict{padding:8px 16px;border-radius:999px;font-weight:700;color:#fff;background:${badgeColor}}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:20px}
  .kpi{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px}
  .kpi .lbl{color:var(--muted);font-size:.82rem} .kpi .val{font-size:1.5rem;font-weight:700;margin-top:4px}
  .panel{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;margin-bottom:20px}
  .panel h2{margin:0 0 14px;font-size:1.1rem}
  .bar-item{margin-bottom:12px} .bar-top{display:flex;justify-content:space-between;font-size:.9rem;margin-bottom:4px}
  .track{height:10px;background:#1e293b;border-radius:999px;overflow:hidden} .fill{height:100%}
  table{width:100%;border-collapse:collapse;font-size:.88rem}
  th,td{padding:10px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
  th{color:var(--muted);font-weight:600}
  .pill{padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700}
  .pill-passed{background:rgba(16,185,129,.15);color:#34d399}
  .pill-failed{background:rgba(239,68,68,.15);color:#f87171}
  .pill-skipped{background:rgba(245,158,11,.15);color:#fbbf24}
  .fail-box{background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.35);border-radius:8px;padding:12px;margin-bottom:10px}
  pre{white-space:pre-wrap;font-size:.8rem;color:#fca5a5;margin:8px 0 0}
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div>
      <h1>FinMonitor Android Appium End-to-End Report</h1>
      <div class="sub">${escapeHtml(deviceInfo.platformName || "Android")} (${escapeHtml(deviceInfo.deviceName || "Emulator")}) &middot; ${escapeHtml(runStartedAt)} &middot; <a href="./appium-report.xlsx" style="color:#a78bfa">Download Excel (6 sheets)</a></div>
    </div>
    <div class="verdict">${verdict} (${stats.passRate}%)</div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="lbl">Total Tests</div><div class="val">${stats.total}</div></div>
    <div class="kpi"><div class="lbl">Passed</div><div class="val" style="color:var(--ok)">${stats.passed}</div></div>
    <div class="kpi"><div class="lbl">Failed</div><div class="val" style="color:${stats.failed ? "var(--err)" : "var(--ok)"}">${stats.failed}</div></div>
    <div class="kpi"><div class="lbl">Skipped</div><div class="val">${stats.skipped}</div></div>
    <div class="kpi"><div class="lbl">Total Duration</div><div class="val">${(stats.totalDurationMs / 1000).toFixed(2)}s</div></div>
    <div class="kpi"><div class="lbl">Avg / p95 Test</div><div class="val">${stats.perf.avgMs} / ${stats.perf.p95Ms} ms</div></div>
  </div>
  <div class="panel"><h2>Mobile Category Analysis</h2>${catBars}</div>
  ${failedBlocks ? `<div class="panel"><h2>Failed Mobile Tests</h2>${failedBlocks}</div>` : ""}
  <div class="panel">
    <h2>Detailed Mobile Test Cases (${stats.total})</h2>
    <table>
      <thead><tr><th>ID</th><th>Category</th><th>Test Case</th><th>Status</th><th>Duration</th><th>Expected Result</th><th>Actual Result</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>
</div>
</body>
</html>`;
  fs.writeFileSync(htmlPath, html, "utf8");

  const reportsDir = path.dirname(htmlPath);
  const summaryJson = {
    suite: "Android Appium E2E",
    generatedAt: runStartedAt,
    device: deviceInfo,
    verdict,
    total: stats.total,
    passed: stats.passed,
    failed: stats.failed,
    skipped: stats.skipped,
    passRate: stats.passRate,
    durationMs: stats.totalDurationMs,
    perf: stats.perf,
    categories: stats.categories,
    excelFile: "appium-report.xlsx",
    htmlFile: "appium-report.html",
  };
  fs.writeFileSync(path.join(reportsDir, "appium-summary.json"), JSON.stringify(summaryJson, null, 2), "utf8");

  const mdLines = [
    "### Android Appium E2E Test Results",
    `- **Status:** ${verdict} (${stats.passRate}%)`,
    `- **Total:** ${stats.total} | **Passed:** ${stats.passed} | **Failed:** ${stats.failed} | **Skipped:** ${stats.skipped}`,
    `- **Duration:** ${(stats.totalDurationMs / 1000).toFixed(2)}s (avg ${stats.perf.avgMs} ms, p95 ${stats.perf.p95Ms} ms)`,
    "",
    "| Category | Total | Passed | Failed | Pass Rate | Avg Duration |",
    "|---|---:|---:|---:|---:|---:|",
    ...stats.categories.map(
      (c) => `| ${c.category} | ${c.total} | ${c.passed} | ${c.failed} | ${c.passRate}% | ${c.avgMs} ms |`
    ),
  ];
  fs.writeFileSync(path.join(reportsDir, "mobile_summary.md"), mdLines.join("\n"), "utf8");
}

module.exports = { generateHtmlReport };
