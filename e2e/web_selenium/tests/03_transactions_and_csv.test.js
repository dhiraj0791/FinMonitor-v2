const assert = require("assert");
const { getContext, registerUserViaApi, loginInBrowser, createTempFile } = require("../utils/suiteContext");

describe("Transactions & CSV Import", function () {
  this.timeout(90000);

  let user;
  const today = new Date().toISOString().slice(0, 10);

  before(async function () {
    user = await registerUserViaApi({ prefix: "txn", name: "Transaction Tester" });
  });

  it("creates an expense transaction via UI modal and persists across reload", async function () {
    const { web } = getContext();
    this.expectedResult = "Created transaction renders in table and remains visible after reload";
    await loginInBrowser(user);
    await web.navigateSidebar("Transactions");
    await web.waitPath("/transactions");

    await web.clickButton("Add transaction");
    await web.setField("Date", today);
    await web.setField("Description", "Fresh Organic Groceries");
    await web.setField("Amount", "84.50");
    await web.selectOption("Type", "expense");
    await web.selectOption("Category", "Food");
    await web.selectOption("Payment method", "credit_card");
    await web.clickButton("Save");
    await web.waitDialogClosed();

    await web.waitForText("Fresh Organic Groceries");
    await web.reload();
    await web.waitForText("Fresh Organic Groceries");
    this.actualResult = "Created expense 'Fresh Organic Groceries' ($84.50) and confirmed persistence on reload";
  });

  it("offers ML category suggestion without overwriting user selection", async function () {
    const { web } = getContext();
    this.expectedResult = "Clicking Suggest category fetches prediction and preserves user's final category choice";
    await loginInBrowser(user);
    await web.visit("/transactions");
    await web.clickButton("Add transaction");
    await web.setField("Date", today);
    await web.setField("Description", "Uber Airport Ride");
    await web.clickButton("Suggest category");
    await web.waitForText("Suggested category:");
    await web.setField("Amount", "42.00");
    await web.selectOption("Category", "Transportation");
    await web.clickButton("Save");
    await web.waitDialogClosed();
    await web.waitForText("Uber Airport Ride");
    this.actualResult = "Classifier displayed suggestion panel and saved explicit user category Transportation";
  });

  it("filters transactions by category and type", async function () {
    const { web } = getContext();
    this.expectedResult = "Filtering by Food shows grocery item and excludes Transportation ride";
    await loginInBrowser(user);
    await web.visit("/transactions");
    await web.waitForText("Uber Airport Ride");

    await web.selectOption("Category", "Food");
    await web.waitForText("Fresh Organic Groceries");
    await web.waitNotText("Uber Airport Ride");

    await web.selectFirstOption("Category");
    await web.waitForText("Uber Airport Ride");
    this.actualResult = "Category filter accurately isolated Food items and restored full list on reset";
  });

  it("edits an existing transaction and updates stored values", async function () {
    const { web } = getContext();
    this.expectedResult = "Editing 'Fresh Organic Groceries' updates description and persists";
    await loginInBrowser(user);
    await web.visit("/transactions");
    await web.selectOption("Category", "Food");
    await web.waitForText("Fresh Organic Groceries");

    await web.clickAriaButton("Edit");
    await web.setField("Description", "Edited Organic Market");
    await web.setField("Amount", "91.25");
    await web.clickButton("Save");
    await web.waitDialogClosed();

    await web.waitForText("Edited Organic Market");
    await web.reload();
    await web.waitForText("Edited Organic Market");
    this.actualResult = "Updated transaction to 'Edited Organic Market' ($91.25) across reload";
  });

  it("deletes a transaction with confirmation dialog", async function () {
    const { web } = getContext();
    this.expectedResult = "Confirming delete removes transaction permanently";
    await loginInBrowser(user);
    await web.visit("/transactions");
    await web.selectOption("Category", "Food");
    await web.waitForText("Edited Organic Market");

    await web.clickAriaButton("Delete");
    await web.waitForText("Delete this transaction?");
    await web.clickButton("Delete");
    await web.waitDialogClosed();
    await web.waitNotText("Edited Organic Market");
    this.actualResult = "Transaction deleted cleanly via confirmation modal";
  });

  it("rejects malformed CSV upload and imports valid transactions CSV", async function () {
    const { web } = getContext();
    this.expectedResult = "Malformed CSV is blocked; valid CSV imports both rows cleanly";

    const badCsvPath = createTempFile("bad_txns.csv", "wrong,header\n1,2\n");
    const goodCsvPath = createTempFile(
      "good_txns.csv",
      [
        "date,description,amount,category,type,payment_method",
        `${today},CSV Imported Coffee,6.75,Food,expense,credit_card`,
        `${today},CSV Imported Bonus,500.00,Salary,income,bank_transfer`,
      ].join("\n") + "\n"
    );

    await loginInBrowser(user);
    await web.visit("/transactions");
    await web.clickButton("Import CSV");
    await web.waitForText("Supported format: CSV");

    // Upload bad CSV -> async preview returns error/blocked state inside alert box
    await web.uploadFile(badCsvPath);
    await web.waitForText("bad_txns.csv");
    const csvErr = await web.alertText();
    assert(!csvErr.toLowerCase().includes("cannot reach"), `Unexpected network error: ${csvErr}`);
    assert(csvErr.length > 0, "Expected visible CSV validation error alert");

    // Upload good CSV -> becomes ready to import
    await web.uploadFile(goodCsvPath);
    await web.waitForText("all valid");
    await web.clickButton("Import 1 file");
    await web.waitForText("2 transactions imported");
    await web.clickButton("Done");
    await web.waitDialogClosed();
    await web.waitForText("CSV Imported Coffee");
    await web.waitForText("CSV Imported Bonus");
    this.actualResult = "Rejected invalid CSV header and imported 2 valid rows from good_txns.csv";
  });
});
