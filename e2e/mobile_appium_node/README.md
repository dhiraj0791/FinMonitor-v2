# FinMonitor Mobile E2E (Node.js / WebdriverIO + Appium)

Separate Node.js Appium suite for the FinMonitor Android app using WebdriverIO (`@wdio/cli`), Mocha, and `exceljs` for Excel + HTML reporting.

## Setup & Run Locally

```bash
cd e2e/mobile_appium_node
npm install
# Start Appium on port 4723, then:
APP_PATH=../../mobile/android/app/build/outputs/apk/release/app-release.apk npm test
```

## Reports
- Excel: `reports/mobile_e2e_node_latest.xlsx` (`Summary`, `By Category`, `Test Cases`)
- HTML: `reports/execution-report.html`
- Markdown summary: `reports/mobile_node_summary.md`
