const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");

const REPORTS_DIR = path.resolve(__dirname, "../reports");
const RAW_RESULTS_PATH = path.join(REPORTS_DIR, ".selenium-results.json");
const XLSX_PATH = path.join(REPORTS_DIR, "selenium-report.xlsx");
const HTML_PATH = path.join(REPORTS_DIR, "selenium-report.html");
const SUMMARY_JSON_PATH = path.join(REPORTS_DIR, "selenium-summary.json");
const SUMMARY_MD_PATH = path.join(REPORTS_DIR, "web_summary.md");

const PALETTE = {
  navy: "FF0F172A",
  header: "FF1E293B",
  accent: "FF2563EB",
  greenBg: "FFD1FAE5",
  greenFg: "FF065F46",
  redBg: "FFFEE2E2",
  redFg: "FF991B1B",
  amberBg: "FFFEF3C7",
  amberFg: "FF92400E",
  zebra: "FFF8FAFC",
  border: "FFCBD5E1",
};

function styleHeaderRow(row) {
  row.height = 24;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.header } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: PALETTE.border } },
      bottom: { style: "thin", color: { argb: PALETTE.border } },
      left: { style: "thin", color: { argb: PALETTE.border } },
      right: { style: "thin", color: { argb: PALETTE.border } },
    };
  });
}

function addTitleBanner(sheet, title, subtitle, colCount) {
  const lastCol = String.fromCharCode(64 + Math.max(2, colCount));
  sheet.mergeCells(`A1:${lastCol}1`);
  const t = sheet.getCell("A1");
  t.value = title;
  t.font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
  t.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.navy } };
  t.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  sheet.getRow(1).height = 30;

  sheet.mergeCells(`A2:${lastCol}2`);
  const s = sheet.getCell("A2");
  s.value = subtitle;
  s.font = { italic: true, size: 10, color: { argb: "FF334155" } };
  s.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  s.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  sheet.getRow(2).height = 20;
}

function autoFitColumns(sheet, minW = 12, maxW = 52) {
  sheet.columns.forEach((col) => {
    let maxLen = minW;
    col.eachCell({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? "").length + 3;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(maxW, maxLen);
  });
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1));
  return sortedNums[idx];
}

function barString(ratio, width = 20) {
  const filled = Math.round(Math.max(0, Math.min(1, ratio)) * width);
  return `${"\u2588".repeat(filled)}${"\u2591".repeat(width - filled)}`;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function computeStats(data) {
  const tests = data.tests || [];
  const total = tests.length;
  const passed = tests.filter((t) => t.status === "PASSED").length;
  const failed = tests.filter((t) => t.status === "FAILED").length;
  const skipped = tests.filter((t) => t.status === "SKIPPED").length;
  const totalDurationMs = tests.reduce((sum, t) => sum + (t.durationMs || 0), 0);
  const passRate = total > 0 ? Number(((passed / total) * 100).toFixed(2)) : 0;

  const byCatMap = new Map();
  for (const t of tests) {
    const key = t.category || "General";
    if (!byCatMap.has(key)) {
      byCatMap.set(key, {
        category: key,
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        totalMs: 0,
        maxMs: 0,
      });
    }
    const entry = byCatMap.get(key);
    entry.total += 1;
    if (t.status === "PASSED") entry.passed += 1;
    else if (t.status === "FAILED") entry.failed += 1;
    else entry.skipped += 1;
    const dur = t.durationMs || 0;
    entry.totalMs += dur;
    if (dur > entry.maxMs) entry.maxMs = dur;
  }

  const categories = Array.from(byCatMap.values()).map((c) => ({
    ...c,
    passRate: c.total > 0 ? Number(((c.passed / c.total) * 100).toFixed(2)) : 0,
    avgMs: c.total > 0 ? Math.round(c.totalMs / c.total) : 0,
  }));

  const durations = tests.map((t) => t.durationMs || 0).sort((a, b) => a - b);
  const perf = {
    minMs: durations[0] || 0,
    avgMs: total ? Math.round(totalDurationMs / total) : 0,
    medianMs: percentile(durations, 50),
    p90Ms: percentile(durations, 90),
    p95Ms: percentile(durations, 95),
    maxMs: durations[durations.length - 1] || 0,
    buckets: {
      under500ms: tests.filter((t) => t.durationMs < 500).length,
      ms500to2000: tests.filter((t) => t.durationMs >= 500 && t.durationMs < 2000).length,
      ms2000to5000: tests.filter((t) => t.durationMs >= 2000 && t.durationMs < 5000).length,
      over5000ms: tests.filter((t) => t.durationMs >= 5000).length,
    },
  };

  return { total, passed, failed, skipped, passRate, totalDurationMs, categories, perf };
}

async function generateWorkbook(data, stats) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "FinMonitor CI Selenium Pipeline";
  wb.created = new Date();

  const subtitle = `Generated: ${data.generatedAt} | Browser: ${data.browser} | Target: ${data.targetUrl}`;

  // 1. Executive Summary
  const s1 = wb.addWorksheet("Executive Summary");
  addTitleBanner(s1, "FinMonitor Web Selenium E2E — Executive Summary", subtitle, 4);
  s1.addRow([]);
  const metaHdr = s1.addRow(["Metric / Attribute", "Value", "Benchmark / Threshold", "Status"]);
  styleHeaderRow(metaHdr);

  const summaryRows = [
    ["Total Executed Tests", stats.total, "> 0 executed", stats.total > 0 ? "PASS" : "FAIL"],
    ["Passed Tests", stats.passed, "100% expected", stats.passed === stats.total && stats.total > 0 ? "PASS" : "CHECK"],
    ["Failed Tests", stats.failed, "0 failures", stats.failed === 0 ? "PASS" : "FAIL"],
    ["Skipped Tests", stats.skipped, "0 skipped", stats.skipped === 0 ? "PASS" : "WARN"],
    ["Pass Percentage", `${stats.passRate}%`, "100%", stats.failed === 0 && stats.total > 0 ? "PASS" : "FAIL"],
    ["Total Execution Duration", `${(stats.totalDurationMs / 1000).toFixed(2)}s (${stats.totalDurationMs} ms)`, "Real Chrome Headless", "RECORDED"],
    ["Average Test Latency", `${stats.perf.avgMs} ms`, "< 5000 ms", stats.perf.avgMs < 5000 ? "FAST" : "SLOW"],
    ["Browser Engine", data.browser, "Chromium / Selenium 4", "ACTIVE"],
    ["Overall Suite Verdict", stats.failed === 0 && stats.total > 0 ? "ALL PASSED" : "FAILED", "Zero failures required", stats.failed === 0 && stats.total > 0 ? "PASSED" : "FAILED"],
  ];

  for (const r of summaryRows) {
    const row = s1.addRow(r);
    const st = String(r[3]);
    const stCell = row.getCell(4);
    if (st === "PASS" || st === "PASSED" || st === "FAST") {
      stCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.greenBg } };
      stCell.font = { bold: true, color: { argb: PALETTE.greenFg } };
    } else if (st === "FAIL" || st === "FAILED") {
      stCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.redBg } };
      stCell.font = { bold: true, color: { argb: PALETTE.redFg } };
    } else {
      stCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.amberBg } };
      stCell.font = { bold: true, color: { argb: PALETTE.amberFg } };
    }
  }

  s1.addRow([]);
  const catPreviewHdr = s1.addRow(["Module / Category", "Total", "Passed", "Failed", "Pass Rate %"]);
  styleHeaderRow(catPreviewHdr);
  for (const c of stats.categories) {
    s1.addRow([c.category, c.total, c.passed, c.failed, `${c.passRate}%`]);
  }
  autoFitColumns(s1);

  // 2. Detailed Test Cases
  const s2 = wb.addWorksheet("Detailed Test Cases");
  addTitleBanner(s2, "FinMonitor Web Selenium — Detailed Test Cases", subtitle, 8);
  s2.addRow([]);
  const s2Hdr = s2.addRow([
    "Test ID",
    "Category",
    "Test Case Name",
    "Status",
    "Duration (ms)",
    "Expected Result",
    "Actual Result",
    "Error Details",
  ]);
  styleHeaderRow(s2Hdr);
  s2.views = [{ state: "frozen", ySplit: 4 }];

  data.tests.forEach((t, idx) => {
    const row = s2.addRow([
      t.id,
      t.category,
      t.name,
      t.status,
      t.durationMs,
      t.expected,
      t.actual,
      t.errorMessage || "None",
    ]);
    if (idx % 2 === 1) {
      row.eachCell((cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.zebra } };
      });
    }
    const statusCell = row.getCell(4);
    statusCell.alignment = { horizontal: "center", vertical: "middle" };
    if (t.status === "PASSED") {
      statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.greenBg } };
      statusCell.font = { bold: true, color: { argb: PALETTE.greenFg } };
    } else if (t.status === "FAILED") {
      statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.redBg } };
      statusCell.font = { bold: true, color: { argb: PALETTE.redFg } };
    } else {
      statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.amberBg } };
      statusCell.font = { bold: true, color: { argb: PALETTE.amberFg } };
    }
  });
  autoFitColumns(s2);

  // 3. Category Analysis
  const s3 = wb.addWorksheet("Category Analysis");
  addTitleBanner(s3, "FinMonitor Web Selenium — Category Analysis", subtitle, 8);
  s3.addRow([]);
  const s3Hdr = s3.addRow([
    "Category",
    "Total Tests",
    "Passed",
    "Failed",
    "Skipped",
    "Pass Rate (%)",
    "Avg Duration (ms)",
    "Total Duration (ms)",
  ]);
  styleHeaderRow(s3Hdr);
  for (const c of stats.categories) {
    const row = s3.addRow([c.category, c.total, c.passed, c.failed, c.skipped, `${c.passRate}%`, c.avgMs, c.totalMs]);
    const prCell = row.getCell(6);
    if (c.failed === 0 && c.total > 0) {
      prCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.greenBg } };
      prCell.font = { bold: true, color: { argb: PALETTE.greenFg } };
    } else if (c.failed > 0) {
      prCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.redBg } };
      prCell.font = { bold: true, color: { argb: PALETTE.redFg } };
    }
  }
  autoFitColumns(s3);

  // 4. Failed Test Analysis
  const s4 = wb.addWorksheet("Failed Test Analysis");
  addTitleBanner(s4, "FinMonitor Web Selenium — Failed Test Analysis", subtitle, 6);
  s4.addRow([]);
  const s4Hdr = s4.addRow(["Test ID", "Category", "Test Name", "Expected Result", "Error Message", "Stack Trace"]);
  styleHeaderRow(s4Hdr);
  const failedTests = data.tests.filter((t) => t.status === "FAILED");
  if (!failedTests.length) {
    const okRow = s4.addRow(["N/A", "All Modules", "0 Failed Tests", "Zero failures", "All executed tests passed", "—"]);
    okRow.getCell(5).fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.greenBg } };
    okRow.getCell(5).font = { bold: true, color: { argb: PALETTE.greenFg } };
  } else {
    for (const f of failedTests) {
      const row = s4.addRow([f.id, f.category, f.name, f.expected, f.errorMessage, f.stackTrace]);
      row.getCell(5).fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALETTE.redBg } };
    }
  }
  autoFitColumns(s4);

  // 5. Performance Analysis
  const s5 = wb.addWorksheet("Performance Analysis");
  addTitleBanner(s5, "FinMonitor Web Selenium — Execution Performance Analysis", subtitle, 5);
  s5.addRow([]);
  const s5SumHdr = s5.addRow(["Latency Metric", "Value (ms)", "Threshold / Note", "", ""]);
  styleHeaderRow(s5SumHdr);
  s5.addRow(["Minimum Test Duration", stats.perf.minMs, "Fastest Selenium check", "", ""]);
  s5.addRow(["Average Test Duration", stats.perf.avgMs, "Mean response & render latency", "", ""]);
  s5.addRow(["Median (p50) Duration", stats.perf.medianMs, "50th percentile", "", ""]);
  s5.addRow(["p90 Duration", stats.perf.p90Ms, "90th percentile", "", ""]);
  s5.addRow(["p95 Duration", stats.perf.p95Ms, "95th percentile", "", ""]);
  s5.addRow(["Maximum Test Duration", stats.perf.maxMs, "Slowest end-to-end flow", "", ""]);

  s5.addRow([]);
  const s5TopHdr = s5.addRow(["Rank", "Test ID", "Category", "Test Case Name", "Duration (ms)"]);
  styleHeaderRow(s5TopHdr);
  const slowest = [...data.tests].sort((a, b) => b.durationMs - a.durationMs).slice(0, 15);
  slowest.forEach((t, i) => {
    s5.addRow([i + 1, t.id, t.category, t.name, t.durationMs]);
  });
  autoFitColumns(s5);

  // 6. Charts and Visualization
  const s6 = wb.addWorksheet("Charts and Visualization");
  addTitleBanner(s6, "FinMonitor Web Selenium — Charts & Visual Distribution", subtitle, 6);
  s6.addRow([]);
  const s6CatHdr = s6.addRow(["Category", "Passed", "Failed", "Pass %", "Visual Pass Progress Bar", "Avg Time (ms)"]);
  styleHeaderRow(s6CatHdr);
  for (const c of stats.categories) {
    const ratio = c.total > 0 ? c.passed / c.total : 0;
    const row = s6.addRow([c.category, c.passed, c.failed, `${c.passRate}%`, barString(ratio, 22), c.avgMs]);
    row.getCell(5).font = {
      name: "Consolas",
      bold: true,
      color: { argb: c.failed === 0 ? PALETTE.greenFg : PALETTE.redFg },
    };
  }

  s6.addRow([]);
  const s6DistHdr = s6.addRow(["Duration Bucket", "Test Count", "Share (%)", "Visual Volume Bar", "", ""]);
  styleHeaderRow(s6DistHdr);
  const bucketRows = [
    ["< 500 ms (Fast UI / Guard)", stats.perf.buckets.under500ms],
    ["500 ms - 2000 ms (Standard Flow)", stats.perf.buckets.ms500to2000],
    ["2000 ms - 5000 ms (Multi-Step Form)", stats.perf.buckets.ms2000to5000],
    ["> 5000 ms (Full E2E Workflow)", stats.perf.buckets.over5000ms],
  ];
  for (const [label, count] of bucketRows) {
    const share = stats.total > 0 ? Number(((count / stats.total) * 100).toFixed(1)) : 0;
    const row = s6.addRow([label, count, `${share}%`, barString(share / 100, 22), "", ""]);
    row.getCell(4).font = { name: "Consolas", color: { argb: PALETTE.accent } };
  }
  autoFitColumns(s6);

  await wb.xlsx.writeFile(XLSX_PATH);
}

function generateHtml(data, stats) {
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

  const rowsHtml = data.tests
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

  const failedBlocks = data.tests
    .filter((t) => t.status === "FAILED")
    .map(
      (f) => `<div class="fail-box">
      <strong>${escapeHtml(f.id)} &mdash; ${escapeHtml(f.category)}: ${escapeHtml(f.name)}</strong>
      <pre>${escapeHtml(f.stackTrace || f.errorMessage)}</pre>
    </div>`
    )
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>FinMonitor Web Selenium E2E Report</title>
<style>
  :root{--bg:#0b1220;--card:#111b2e;--border:#1e293b;--text:#e2e8f0;--muted:#94a3b8;--accent:#3b82f6;--ok:#10b981;--err:#ef4444;--warn:#f59e0b}
  *{box-sizing:border-box} body{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}
  .wrap{max-width:1280px;margin:0 auto}
  .hero{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:14px;margin-bottom:20px}
  h1{margin:0;font-size:1.5rem} .sub{color:var(--muted);margin-top:6px;font-size:.9rem}
  .verdict{padding:8px 16px;border-radius:999px;font-weight:700;color:#fff;background:${badgeColor}}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:20px}
  .kpi{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px}
  .kpi .lbl{color:var(--muted);font-size:.82rem} .kpi .val{font-size:1.6rem;font-weight:700;margin-top:4px}
  .panel{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;margin-bottom:20px}
  .panel h2{margin:0 0 14px;font-size:1.1rem}
  .bar-item{margin-bottom:12px} .bar-top{display:flex;justify-content:space-between;font-size:.9rem;margin-bottom:4px}
  .track{height:10px;background:#1e293b;border-radius:999px;overflow:hidden} .fill{height:100%}
  .controls{display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap}
  .btn{background:#1e293b;color:var(--text);border:1px solid #334155;border-radius:8px;padding:6px 12px;cursor:pointer}
  .btn.active{background:var(--accent);border-color:var(--accent)}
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
      <h1>FinMonitor Web Selenium End-to-End Report</h1>
      <div class="sub">${escapeHtml(data.browser)} &middot; ${escapeHtml(data.generatedAt)} &middot; <a href="./selenium-report.xlsx" style="color:#60a5fa">Download Excel (6 sheets)</a></div>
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
  <div class="panel">
    <h2>Category Breakdown</h2>
    ${catBars}
  </div>
  ${failedBlocks ? `<div class="panel"><h2>Failed Test Stack Traces</h2>${failedBlocks}</div>` : ""}
  <div class="panel">
    <h2>Detailed Test Cases (${stats.total})</h2>
    <div class="controls">
      <button class="btn active" onclick="filterRows('ALL', this)">All (${stats.total})</button>
      <button class="btn" onclick="filterRows('PASSED', this)">Passed (${stats.passed})</button>
      <button class="btn" onclick="filterRows('FAILED', this)">Failed (${stats.failed})</button>
    </div>
    <table>
      <thead><tr><th>ID</th><th>Category</th><th>Test Case</th><th>Status</th><th>Duration</th><th>Expected Result</th><th>Actual Result</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>
</div>
<script>
function filterRows(status, btn){
  document.querySelectorAll('.controls .btn').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('tbody tr').forEach(tr=>{
    tr.style.display = (status==='ALL' || tr.dataset.status===status) ? '' : 'none';
  });
}
</script>
</body>
</html>`;
  fs.writeFileSync(HTML_PATH, html, "utf8");
}

async function generateReports() {
  if (!fs.existsSync(RAW_RESULTS_PATH)) {
    throw new Error(`Missing Selenium raw results at ${RAW_RESULTS_PATH}`);
  }
  const data = JSON.parse(fs.readFileSync(RAW_RESULTS_PATH, "utf8"));
  const stats = computeStats(data);
  await generateWorkbook(data, stats);
  generateHtml(data, stats);

  const summaryPayload = {
    suite: "Web Selenium E2E",
    generatedAt: data.generatedAt,
    browser: data.browser,
    verdict: stats.failed === 0 && stats.total > 0 ? "PASSED" : "FAILED",
    total: stats.total,
    passed: stats.passed,
    failed: stats.failed,
    skipped: stats.skipped,
    passRate: stats.passRate,
    durationMs: stats.totalDurationMs,
    perf: stats.perf,
    categories: stats.categories,
    excelFile: "selenium-report.xlsx",
    htmlFile: "selenium-report.html",
  };
  fs.writeFileSync(SUMMARY_JSON_PATH, JSON.stringify(summaryPayload, null, 2), "utf8");

  const mdLines = [
    "### Web Selenium E2E Test Results",
    `- **Status:** ${summaryPayload.verdict} (${stats.passRate}%)`,
    `- **Total:** ${stats.total} | **Passed:** ${stats.passed} | **Failed:** ${stats.failed} | **Skipped:** ${stats.skipped}`,
    `- **Duration:** ${(stats.totalDurationMs / 1000).toFixed(2)}s (avg ${stats.perf.avgMs} ms, p95 ${stats.perf.p95Ms} ms)`,
    "",
    "| Category | Total | Passed | Failed | Pass Rate | Avg Duration |",
    "|---|---:|---:|---:|---:|---:|",
    ...stats.categories.map(
      (c) => `| ${c.category} | ${c.total} | ${c.passed} | ${c.failed} | ${c.passRate}% | ${c.avgMs} ms |`
    ),
  ];
  fs.writeFileSync(SUMMARY_MD_PATH, mdLines.join("\n"), "utf8");
  return summaryPayload;
}

if (require.main === module) {
  generateReports()
    .then((s) => {
      console.log(
        `Selenium reports written: ${XLSX_PATH}, ${HTML_PATH} (${s.passed}/${s.total} passed, ${s.failed} failed)`
      );
      if (s.failed > 0 || s.total === 0) process.exit(1);
    })
    .catch((err) => {
      console.error("Failed to generate Selenium reports:", err);
      process.exit(1);
    });
}

module.exports = { generateReports, XLSX_PATH, HTML_PATH, SUMMARY_JSON_PATH, SUMMARY_MD_PATH };
