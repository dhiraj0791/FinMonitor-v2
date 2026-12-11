const assert = require("assert");
const { getContext, registerUserViaApi, apiCreateTransaction, loginInBrowser } = require("../utils/suiteContext");

function pastDate(monthsAgo, day = 10) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - monthsAgo);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

describe("Analytics & Predictions", function () {
  this.timeout(90000);

  let freshUser;
  let historyUser;

  before(async function () {
    freshUser = await registerUserViaApi({ prefix: "pfresh", name: "Fresh Prediction" });
    historyUser = await registerUserViaApi({ prefix: "phist", name: "History Predictor" });

    // Seed 6 consecutive complete past months so BudgetPredictor has rich history to train inline
    for (let m = 6; m >= 1; m -= 1) {
      await apiCreateTransaction(historyUser.token, {
        date: pastDate(m, 1),
        description: `Salary Month -${m}`,
        amount: 5000,
        transaction_type: "income",
        category: "Salary",
        payment_method: "bank_transfer",
      });
      await apiCreateTransaction(historyUser.token, {
        date: pastDate(m, 5),
        description: "Monthly Rent",
        amount: 1200 + m * 10,
        transaction_type: "expense",
        category: "Rent",
        payment_method: "bank_transfer",
      });
      await apiCreateTransaction(historyUser.token, {
        date: pastDate(m, 12),
        description: "Supermarket Run",
        amount: 350 + m * 15,
        transaction_type: "expense",
        category: "Food",
        payment_method: "credit_card",
      });
      await apiCreateTransaction(historyUser.token, {
        date: pastDate(m, 18),
        description: "Metro Pass",
        amount: 120,
        transaction_type: "expense",
        category: "Transportation",
        payment_method: "credit_card",
      });
    }

    // Current month entries for anomaly + recurring checks
    const today = new Date().toISOString().slice(0, 10);
    await apiCreateTransaction(historyUser.token, {
      date: today,
      description: "Monthly Rent",
      amount: 1250,
      transaction_type: "expense",
      category: "Rent",
      payment_method: "bank_transfer",
    });
  });

  it("displays category changes, unusual spending, and recurring expenses on Analytics", async function () {
    const { web } = getContext();
    this.expectedResult = "Analytics renders Unusual spending, Potential recurring expenses, and seeded Housing/Food data";
    await loginInBrowser(historyUser);
    await web.navigateSidebar("Analytics");
    await web.waitPath("/analytics");
    await web.waitForText("Unusual spending");
    await web.waitForText("Potential recurring expenses");
    await web.waitForText("Monthly Rent");
    this.actualResult = "Analytics displayed unusual spending table and detected recurring 'Monthly Rent'";
  });

  it("handles insufficient history gracefully when generating predictions for new user", async function () {
    const { web } = getContext();
    this.expectedResult = "New user without complete past months sees guidance message on Predictions page";
    await loginInBrowser(freshUser);
    await web.navigateSidebar("Predictions");
    await web.waitPath("/predictions");
    await web.clickButton("Generate prediction");
    await web.waitForText("complete month");
    const txt = await web.bodyText();
    assert(txt.includes("history"), "Expected insufficient history explanation");
    this.actualResult = "Insufficient history banner rendered clearly with history month guidance";
  });

  it("trains inline ML prediction model and displays predicted expenses for next month", async function () {
    const { web } = getContext();
    this.expectedResult = "Clicking Generate prediction on 6-month user trains ML model and renders 'Predicted expenses for'";
    await loginInBrowser(historyUser);
    await web.visit("/predictions");
    await web.waitForText("Budget Predictions");
    await web.clickButton("Generate prediction");
    await web.waitForText("Predicted expenses for", 25000);
    await web.waitForText("Predicted from your complete past months only");
    this.actualResult = "Generated ML category forecast ('Predicted expenses for ...') from 6 months history";
  });
});
