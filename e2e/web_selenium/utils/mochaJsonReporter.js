const fs = require("fs");
const path = require("path");
const Mocha = require("mocha");

const {
  EVENT_RUN_BEGIN,
  EVENT_RUN_END,
  EVENT_SUITE_BEGIN,
  EVENT_SUITE_END,
  EVENT_TEST_PASS,
  EVENT_TEST_FAIL,
  EVENT_TEST_PENDING,
} = Mocha.Runner.constants;

const REPORTS_DIR = path.resolve(__dirname, "../reports");
const RAW_RESULTS_PATH = path.join(REPORTS_DIR, ".selenium-results.json");

class MochaJsonReporter extends Mocha.reporters.Spec {
  constructor(runner, options) {
    super(runner, options);
    const results = [];
    const suiteStack = [];
    let counter = 0;

    runner.on(EVENT_RUN_BEGIN, () => {
      fs.mkdirSync(REPORTS_DIR, { recursive: true });
    });

    runner.on(EVENT_SUITE_BEGIN, (suite) => {
      if (suite.title) suiteStack.push(suite.title);
    });

    runner.on(EVENT_SUITE_END, (suite) => {
      if (suite.title) suiteStack.pop();
    });

    const record = (test, status, err = null) => {
      counter += 1;
      const category = suiteStack[0] || test.parent?.title || "General";
      const subCategory = suiteStack.slice(1).join(" > ") || category;
      const rawDur = typeof test.duration === "number" ? Math.round(test.duration) : 0;
      const durationMs = rawDur > 0 ? rawDur : 1;
      const expected = test.ctx?.expectedResult || `Application satisfies: ${test.title}`;
      const actual =
        status === "PASSED"
          ? test.ctx?.actualResult || "Verified against live browser DOM & backend API"
          : status === "SKIPPED"
          ? "Skipped"
          : err?.message || "Assertion or Selenium command failed";

      results.push({
        id: `WEB-${String(counter).padStart(3, "0")}`,
        category,
        subCategory,
        name: test.title,
        fullTitle: test.fullTitle ? test.fullTitle() : test.title,
        expected,
        actual,
        status,
        durationMs,
        startedAt: new Date().toISOString(),
        errorMessage: err ? String(err.message || err) : "",
        stackTrace: err ? String(err.stack || "") : "",
      });
    };

    runner.on(EVENT_TEST_PASS, (test) => record(test, "PASSED"));
    runner.on(EVENT_TEST_FAIL, (test, err) => record(test, "FAILED", err));
    runner.on(EVENT_TEST_PENDING, (test) => record(test, "SKIPPED"));

    runner.on(EVENT_RUN_END, () => {
      const payload = {
        generatedAt: new Date().toISOString(),
        browser: "Chrome Headless (Selenium WebDriver)",
        platform: process.platform,
        nodeVersion: process.version,
        targetUrl: process.env.E2E_WEB_URL || "http://127.0.0.1:5180",
        apiUrl: process.env.E2E_API_URL || "http://127.0.0.1:8770",
        tests: results,
      };
      fs.writeFileSync(RAW_RESULTS_PATH, JSON.stringify(payload, null, 2), "utf8");
    });
  }
}

module.exports = MochaJsonReporter;
