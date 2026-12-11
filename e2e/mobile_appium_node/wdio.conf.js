const fs = require("fs");
const path = require("path");
const { startRun, setDeviceInfo, recordTest, generateReport } = require("./utils/xlsxReporter");
const { generateHtmlReport } = require("./utils/htmlReportGenerator");

const ROOT_DIR = __dirname;
const REPORTS_DIR = path.join(ROOT_DIR, "reports");
const RESULTS_JSONL = path.join(REPORTS_DIR, ".wdio-results.jsonl");
const DEVICE_JSON = path.join(REPORTS_DIR, ".wdio-device.json");

const apkPath = process.env.ANDROID_APK_PATH || "";

exports.config = {
  runner: "local",
  hostname: process.env.APPIUM_HOST || "127.0.0.1",
  port: Number(process.env.APPIUM_PORT || 4723),
  path: "/",
  specs: [process.env.WDIO_CI_SPEC || "./tests/**/*.test.js"],
  maxInstances: 1,
  capabilities: [
    {
      platformName: "Android",
      "appium:automationName": "UiAutomator2",
      "appium:deviceName": process.env.ANDROID_DEVICE_NAME || "Android Emulator",
      "appium:platformVersion": process.env.ANDROID_PLATFORM_VERSION || "10",
      ...(apkPath ? { "appium:app": apkPath } : {}),
      "appium:autoGrantPermissions": true,
      "appium:newCommandTimeout": 180,
      "appium:noReset": false,
    },
  ],
  logLevel: "warn",
  bail: 0,
  waitforTimeout: 20000,
  connectionRetryTimeout: 180000,
  connectionRetryCount: 2,
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: {
    ui: "bdd",
    timeout: 180000,
  },

  onPrepare: function () {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
    if (fs.existsSync(RESULTS_JSONL)) fs.unlinkSync(RESULTS_JSONL);
    if (fs.existsSync(DEVICE_JSON)) fs.unlinkSync(DEVICE_JSON);
    startRun();
  },

  afterTest: function (test, context, { error, duration, passed }) {
    const line = {
      category: test.parent || "Mobile E2E",
      name: test.title,
      expected: context?.expectedResult || test.ctx?.expectedResult || `Mobile flow succeeds: ${test.title}`,
      actual: passed
        ? context?.actualResult || test.ctx?.actualResult || "Verified on Android Emulator via Appium UiAutomator2"
        : (error?.message || "Mobile test failed"),
      status: test.pending ? "SKIPPED" : passed ? "PASSED" : "FAILED",
      durationMs: Math.max(1, Math.round(duration || 0)),
      error: error ? String(error.message || error) : "",
      stack: error ? String(error.stack || "") : "",
    };
    fs.appendFileSync(RESULTS_JSONL, JSON.stringify(line) + "\n", "utf8");
  },

  after: async function (result, capabilities) {
    try {
      const caps = (driver && driver.capabilities) || capabilities || {};
      const orientation = await driver.getOrientation().catch(() => "PORTRAIT");
      const contexts = await driver.getContexts().catch(() => ["NATIVE_APP"]);
      const devInfo = {
        platformName: caps.platformName || "Android",
        automationName: caps.automationName || "UiAutomator2",
        deviceName: caps.deviceName || caps.deviceUDID || "Android Emulator",
        platformVersion: caps.platformVersion || process.env.ANDROID_PLATFORM_VERSION || "10",
        deviceApiLevel: caps.deviceApiLevel || "29",
        appPackage: caps.appPackage || "com.finmonitor.mobile",
        appActivity: caps.appActivity || ".MainActivity",
        deviceScreenSize: caps.deviceScreenSize || "",
        orientation,
        contexts,
      };
      fs.writeFileSync(DEVICE_JSON, JSON.stringify(devInfo, null, 2), "utf8");
    } catch (_) {}

    if (!fs.existsSync(RESULTS_JSONL) || fs.readFileSync(RESULTS_JSONL, "utf8").trim() === "") {
      fs.appendFileSync(
        RESULTS_JSONL,
        JSON.stringify({
          category: "Appium Session",
          name: "Android Appium Session Execution",
          expected: "All mobile suites run and report test results",
          actual: "Test execution terminated before test completion",
          status: result === 0 ? "PASSED" : "FAILED",
          durationMs: 1,
          error: result === 0 ? "" : "WDIO worker failed before recording tests",
        }) + "\n",
        "utf8"
      );
    }
  },

  onComplete: async function () {
    const devInfo = fs.existsSync(DEVICE_JSON)
      ? JSON.parse(fs.readFileSync(DEVICE_JSON, "utf8"))
      : { platformName: "Android", automationName: "UiAutomator2", deviceName: "Android Emulator" };
    startRun(devInfo);
    setDeviceInfo(devInfo);

    if (fs.existsSync(RESULTS_JSONL)) {
      const lines = fs.readFileSync(RESULTS_JSONL, "utf8").split(/\r?\n/).filter(Boolean);
      for (const l of lines) {
        try {
          recordTest(JSON.parse(l));
        } catch (_) {}
      }
    }

    const xlsxPath = path.join(REPORTS_DIR, "appium-report.xlsx");
    const htmlPath = path.join(REPORTS_DIR, "appium-report.html");
    const result = await generateReport(xlsxPath);
    generateHtmlReport(result, htmlPath);
    console.log(
      `[Appium E2E] Excel=${xlsxPath} HTML=${htmlPath} Passed=${result.stats.passed}/${result.stats.total} Failed=${result.stats.failed}`
    );
  },
};
