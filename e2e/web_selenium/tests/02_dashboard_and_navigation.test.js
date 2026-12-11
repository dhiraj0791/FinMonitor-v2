const assert = require("assert");
const { getContext, registerUserViaApi, apiCreateTransaction, loginInBrowser } = require("../utils/suiteContext");

describe("Dashboard & Navigation", function () {
  this.timeout(90000);

  let user;

  before(async function () {
    user = await registerUserViaApi({ prefix: "nav", name: "Nav Tester" });
    const today = new Date().toISOString().slice(0, 10);
    await apiCreateTransaction(user.token, {
      date: today,
      description: "Dashboard Salary Seed",
      amount: 4200,
      transaction_type: "income",
      category: "Salary",
      payment_method: "bank_transfer",
    });
    await apiCreateTransaction(user.token, {
      date: today,
      description: "Dashboard Grocery Seed",
      amount: 325.5,
      transaction_type: "expense",
      category: "Food",
      payment_method: "credit_card",
    });
  });

  it("renders seeded dashboard metrics matching backend API data", async function () {
    const { web } = getContext();
    this.expectedResult = "Dashboard loads without error and renders Financial Overview cards and seeded activity";
    await loginInBrowser(user);
    await web.waitForText("Dashboard");
    await web.waitForText("4,200");
    await web.waitForText("Budget alerts");
    await web.waitForText("Unusual spending");
    this.actualResult = "Dashboard displayed seeded income (4,200), Budget alerts, and Unusual spending cards";
  });

  it("navigates across all primary sidebar routes", async function () {
    const { web } = getContext();
    this.expectedResult = "Clicking Dashboard, Budgets, Transactions, Analytics, Predictions loads each page";
    await loginInBrowser(user);

    const routes = [
      ["Budgets", "/budgets", "Budgets"],
      ["Transactions", "/transactions", "Transactions"],
      ["Analytics", "/analytics", "Analytics"],
      ["Predictions", "/predictions", "Budget Predictions"],
      ["Dashboard", "/dashboard", "Dashboard"],
    ];

    for (const [link, expectedPath, expectedHeading] of routes) {
      await web.navigateSidebar(link);
      await web.waitPath(expectedPath);
      await web.waitForText(expectedHeading);
    }
    this.actualResult = "All 5 primary sidebar links navigated and rendered headings cleanly";
  });

  it("maintains responsive layout with zero horizontal overflow on desktop and mobile", async function () {
    const { web } = getContext();
    this.expectedResult = "Desktop (1440x900) and Mobile (390x844) render without horizontal overflow";
    await loginInBrowser(user);

    await web.setViewport(1440, 900);
    await web.visit("/dashboard");
    await web.waitForText("Dashboard");
    assert.strictEqual(await web.hasHorizontalOverflow(), false, "Unexpected desktop horizontal overflow");

    await web.setViewport(390, 844);
    for (const route of ["/dashboard", "/transactions", "/budgets"]) {
      await web.visit(route);
      await web.waitPath(route);
      assert.strictEqual(await web.hasHorizontalOverflow(), false, `Horizontal overflow detected on mobile ${route}`);
    }

    await web.setViewport(1440, 900);
    this.actualResult = "Zero horizontal overflow across desktop 1440x900 and mobile 390x844 viewports";
  });

  it("produces zero SEVERE browser console errors across authenticated views", async function () {
    const { web } = getContext();
    this.expectedResult = "No uncaught SEVERE console errors emitted while browsing primary modules";
    await loginInBrowser(user);
    await web.getSevereConsoleErrors(); // flush prior
    for (const route of ["/dashboard", "/budgets", "/transactions", "/analytics", "/predictions", "/profile"]) {
      await web.visit(route);
      await web.waitPath(route);
    }
    const errors = await web.getSevereConsoleErrors();
    assert.strictEqual(errors.length, 0, `Unexpected SEVERE console errors: ${errors.join("; ")}`);
    this.actualResult = "0 SEVERE console errors across all 6 authenticated pages";
  });

  it("blocks standard non-reviewer users from reviewer feedback console", async function () {
    const { web } = getContext();
    this.expectedResult = "Visiting /review/classification-feedback shows role restriction message";
    await loginInBrowser(user);
    await web.visit("/review/classification-feedback");
    const alert = await web.alertText();
    assert(alert.toLowerCase().includes("reviewer"), `Unexpected alert text: ${alert}`);
    this.actualResult = `Role guard rendered: "${alert}"`;
  });
});
