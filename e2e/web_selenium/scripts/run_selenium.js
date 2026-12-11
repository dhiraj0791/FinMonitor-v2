const path = require("path");
const { spawnSync } = require("child_process");
const { generateReports } = require("../utils/reportGenerator");

const ROOT_DIR = path.resolve(__dirname, "..");
const MOCHA_BIN = path.join(ROOT_DIR, "node_modules", "mocha", "bin", "mocha.js");
const REPORTER = path.join(ROOT_DIR, "utils", "mochaJsonReporter.js");

async function main() {
  const res = spawnSync(
    process.execPath,
    [MOCHA_BIN, "tests/**/*.test.js", "--require", "./utils/rootHooks.js", "--timeout", "90000", "--reporter", REPORTER],
    { cwd: ROOT_DIR, stdio: "inherit" }
  );

  const exitCode = typeof res.status === "number" ? res.status : 1;
  const summary = await generateReports();
  console.log(
    `\n[Selenium E2E] Verdict=${summary.verdict} Passed=${summary.passed}/${summary.total} Failed=${summary.failed} Report=${path.join(
      ROOT_DIR,
      "reports",
      summary.excelFile
    )}`
  );

  if (exitCode !== 0 || summary.failed > 0 || summary.total === 0) {
    process.exit(exitCode || 1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
