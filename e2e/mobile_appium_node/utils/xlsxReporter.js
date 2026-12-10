const ExcelJS = require("exceljs");
const fs = require("fs");
const path = require("path");

const NAVY = "FF020617";
const GREEN = "FFC6EFCE";
const RED = "FFFFC7CE";

function styleHeader(ws) {
  ws.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  });
}

async function generateReport(rows, outputPath) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const wb = new ExcelJS.Workbook();

  const total = rows.length;
  const passed = rows.filter((r) => r.status === "PASSED").length;
  const failed = total - passed;
  const passRate = total ? ((passed / total) * 100).toFixed(1) + "%" : "0.0%";
  const totalMs = rows.reduce((acc, r) => acc + (r.durationMs || 0), 0);

  // Sheet 1: Summary
  const wsSummary = wb.addWorksheet("Summary");
  wsSummary.columns = [{ width: 28 }, { width: 32 }];
  wsSummary.addRow(["FinMonitor Mobile E2E (Node.js / Appium)", ""]);
  wsSummary.getCell("A1").font = { bold: true, size: 14, color: { argb: NAVY } };
  wsSummary.addRow([]);
  const summaryRows = [
    ["Generated", new Date().toISOString()],
    ["Total Tests", total],
    ["Passed", passed],
    ["Failed", failed],
    ["Pass Rate", passRate],
    ["Total Duration (ms)", totalMs],
    ["Verdict", failed === 0 && total > 0 ? "PASS" : "FAIL"],
  ];
  for (const [k, v] of summaryRows) {
    const row = wsSummary.addRow([k, v]);
    row.getCell(1).font = { bold: true };
    if (k === "Verdict") {
      row.getCell(2).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: v === "PASS" ? GREEN : RED },
      };
    }
  }

  // Sheet 2: By Category
  const wsCat = wb.addWorksheet("By Category");
  wsCat.columns = [
    { width: 28 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 14 },
    { width: 18 },
  ];
  wsCat.addRow(["Category", "Total", "Passed", "Failed", "Pass Rate", "Duration (ms)"]);
  styleHeader(wsCat);

  const byCat = new Map();
  for (const r of rows) {
    const cat = r.category || "Uncategorized";
    if (!byCat.has(cat)) byCat.set(cat, { total: 0, passed: 0, failed: 0, ms: 0 });
    const entry = byCat.get(cat);
    entry.total += 1;
    if (r.status === "PASSED") entry.passed += 1;
    else entry.failed += 1;
    entry.ms += r.durationMs || 0;
  }
  for (const [cat, stats] of byCat.entries()) {
    const rate = stats.total ? ((stats.passed / stats.total) * 100).toFixed(1) + "%" : "0.0%";
    wsCat.addRow([cat, stats.total, stats.passed, stats.failed, rate, stats.ms]);
  }

  // Sheet 3: Test Cases
  const wsCases = wb.addWorksheet("Test Cases");
  wsCases.columns = [
    { width: 12 },
    { width: 28 },
    { width: 48 },
    { width: 12 },
    { width: 16 },
    { width: 60 },
  ];
  wsCases.addRow(["ID", "Category", "Test Case", "Status", "Duration (ms)", "Error"]);
  styleHeader(wsCases);
  rows.forEach((r, idx) => {
    const row = wsCases.addRow([
      `TC-APP-${String(idx + 1).padStart(3, "0")}`,
      r.category,
      r.name,
      r.status,
      r.durationMs,
      r.error || "",
    ]);
    row.getCell(4).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: r.status === "PASSED" ? GREEN : RED },
    };
  });

  await wb.xlsx.writeFile(outputPath);

  // Also write Markdown summary for CI step summary
  const mdPath = path.join(path.dirname(outputPath), "mobile_node_summary.md");
  const md = [
    `## Mobile E2E (Node.js / Appium): ${failed === 0 && total > 0 ? "PASS" : "FAIL"}`,
    "",
    "| Total | Passed | Failed | Pass Rate | Duration (ms) |",
    "|---|---|---|---|---|",
    `| ${total} | ${passed} | ${failed} | ${passRate} | ${totalMs} |`,
    "",
  ].join("\n");
  fs.writeFileSync(mdPath, md, "utf8");
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n", "utf8");
  }
}

module.exports = { generateReport };
