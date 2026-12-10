const path = require("path");
const { generateReport } = require("./xlsxReporter");
const { generateHtmlReport } = require("./htmlReportGenerator");

(async () => {
  const reportsDir = path.join(__dirname, "..", "reports");
  const rows = [
    {
      category: "CI Runner",
      name: "Appium / WDIO execution",
      status: "FAILED",
      durationMs: 10,
      error: "WDIO exited early before completing tests. Check appium.log for details.",
    },
  ];
  await generateReport(rows, path.join(reportsDir, "mobile_e2e_node_latest.xlsx"));
  generateHtmlReport(rows, path.join(reportsDir, "execution-report.html"));
})();
