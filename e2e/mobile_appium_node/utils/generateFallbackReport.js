const path = require("path");
const { startRun, recordTest, generateReport } = require("./xlsxReporter");
const { generateHtmlReport } = require("./htmlReportGenerator");

async function main() {
  const reportsDir = path.resolve(__dirname, "../reports");
  const reason = process.env.FALLBACK_REASON || "WebdriverIO / Appium runner exited before completing tests";
  startRun({ platformName: "Android", automationName: "UiAutomator2", deviceName: "Android Emulator" });
  recordTest({
    id: "MOB-000",
    category: "Appium Runner Setup",
    name: "Android Appium Session Execution",
    expected: "Appium session launches APK cleanly and executes mobile specs",
    actual: reason,
    status: "FAILED",
    durationMs: 1,
    error: reason,
  });
  const result = await generateReport(path.join(reportsDir, "appium-report.xlsx"));
  generateHtmlReport(result, path.join(reportsDir, "appium-report.html"));
  console.log("Generated fallback mobile E2E failure report.");
}

main().catch((err) => {
  console.error("Failed to generate fallback mobile report:", err);
  process.exit(1);
});
