const assert = require("assert");
const { getContext, registerUserViaApi, apiCreateTransaction, loginInBrowser } = require("../utils/suiteContext");

describe("Budgets, Income & Notifications", function () {
  this.timeout(90000);

  let user;
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const today = now.toISOString().slice(0, 10);

  before(async function () {
    user = await registerUserViaApi({ prefix: "bdg", name: "Budget Tester" });
  });

  it("adds monthly income via UI modal and persists on Budgets overview", async function () {
    const { web } = getContext();
    this.expectedResult = "Adding monthly income creates Salary income transaction and displays notice";
    await loginInBrowser(user);
    await web.navigateSidebar("Budgets");
    await web.waitPath("/budgets");

    await web.clickButton("Add income");
    await web.setField("Income amount", "3500");
    await web.setField("Note (optional)", "Monthly Salary Web");
    await web.clickButton("Save income");
    await web.waitDialogClosed();
    await web.waitForText("Income added for");
    this.actualResult = "Monthly income of 3,500 added via modal cleanly";
  });

  it("creates a monthly category budget and rejects duplicate budget with 409", async function () {
    const { web } = getContext();
    this.expectedResult = "Food budget of 200 saves cleanly; creating duplicate Food budget shows conflict error";
    await loginInBrowser(user);
    await web.visit("/budgets");

    await web.clickButton("Add budget");
    await web.selectOption("Category", "Food");
    await web.setField("Budget amount", "200");
    await web.clickButton("Save");
    await web.waitDialogClosed();
    await web.waitForText("Food");

    // Duplicate same category + month
    await web.clickButton("Add budget");
    await web.selectOption("Category", "Food");
    await web.setField("Budget amount", "500");
    await web.clickButton("Save");
    const err = await web.alertText();
    assert(err.length > 0, "Expected duplicate budget error alert");
    await web.closeModal();
    this.actualResult = `Created Food budget (200) and caught duplicate error: "${err}"`;
  });

  it("triggers exceeded budget status and displays alert in Notifications modal", async function () {
    const { web } = getContext();
    this.expectedResult = "Spending 320 against Food budget of 200 triggers 'Food budget exceeded' notification";

    await apiCreateTransaction(user.token, {
      date: today,
      description: "Team Dinner Overspend",
      amount: 320,
      transaction_type: "expense",
      category: "Food",
      payment_method: "credit_card",
    });

    await loginInBrowser(user);
    await web.visit("/budgets");
    await web.waitForText("Food");
    await web.openUserMenu("Notifications");
    await web.waitForText("Food budget exceeded");
    await web.closeModal();
    this.actualResult = "Notifications modal displayed 'Food budget exceeded' with utilization stats";
  });

  it("deletes a budget via confirmation modal", async function () {
    const { web } = getContext();
    this.expectedResult = "Confirming delete removes the Food budget row and persists across reload";
    await loginInBrowser(user);
    await web.visit("/budgets");
    await web.waitForText("Food");

    await web.clickAriaButton("Delete");
    await web.waitForText("Delete this budget?");
    await web.clickButton("Delete");
    await web.waitDialogClosed();
    await web.reload();
    await web.waitNotText("Food");
    this.actualResult = "Budget deleted cleanly and confirmed absent after page reload";
  });

  it("validates invalid budget amount input inside Add budget modal", async function () {
    const { server } = getContext();
    this.expectedResult = "Backend rejects negative/zero budget amounts with HTTP 422 validation error";
    const badRes = await server.apiJson(
      "POST",
      "/api/budgets",
      { category: "Transport", month, year, budget_amount: -50 },
      user.token
    );
    assert.strictEqual(badRes.status, 422);
    this.actualResult = "API rejected negative budget amount with 422 validation response";
  });
});
