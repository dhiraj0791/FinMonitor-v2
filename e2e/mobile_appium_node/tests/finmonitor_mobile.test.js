const assert = require("assert");
const fs = require("fs");

const API_URL = (process.env.E2E_API_URL || "http://127.0.0.1:8771").replace(/\/+$/, "");
const API_LOG = process.env.E2E_API_LOG || "";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function byTestId(id) {
  return `//*[@resource-id="${id}" or contains(@resource-id, ":id/${id}") or @content-desc="${id}"]`;
}

function byAcc(label) {
  return `~${label}`;
}

function byText(text) {
  return `android=new UiSelector().text("${text}")`;
}

function byTextContains(text) {
  return `android=new UiSelector().textContains("${text}")`;
}

async function hideKeyboardSafe() {
  try {
    await driver.hideKeyboard();
  } catch (_) {}
}

async function waitDisplayed(selector, timeout = 20000) {
  const el = await $(selector);
  await el.waitForDisplayed({ timeout });
  return el;
}

async function scrollToText(text) {
  try {
    const sel = `android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().textContains("${text}"))`;
    await $(sel).waitForExist({ timeout: 5000 });
  } catch (_) {}
}

async function scrollToResource(id) {
  try {
    const sel = `android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().resourceIdMatches(".*${id}.*"))`;
    await $(sel).waitForExist({ timeout: 5000 });
  } catch (_) {}
}

async function tapSelector(selector, timeout = 20000) {
  const el = await waitDisplayed(selector, timeout);
  await el.click();
  return el;
}

async function fillAcc(label, value) {
  const el = await waitDisplayed(byAcc(label), 20000);
  await el.click();
  await el.clearValue();
  await el.setValue(String(value));
  await hideKeyboardSafe();
  return el;
}

function apiLogSize() {
  if (!API_LOG || !fs.existsSync(API_LOG)) return 0;
  return fs.statSync(API_LOG).size;
}

async function readOtp(email, afterOffset = 0, timeoutMs = 20000) {
  if (!API_LOG) throw new Error("E2E_API_LOG is not set; cannot read OTP from throwaway backend log.");
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`verification code for ${escaped} is (\\d{6})`, "g");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(API_LOG)) {
      const slice = fs.readFileSync(API_LOG, "utf8").slice(afterOffset);
      let m;
      let latest = null;
      while ((m = re.exec(slice)) !== null) latest = m[1];
      if (latest) return latest;
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for OTP code for ${email}`);
}

async function apiJson(method, endpoint, body = null, token = null) {
  const headers = {};
  if (body !== null) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_URL}${endpoint}`, {
    method,
    headers,
    body: body === null ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {}
  return { status: res.status, json, text };
}

describe("FinMonitor Android App E2E Suite", function () {
  this.timeout(180000);

  const unique = Date.now();
  const userEmail = `mob_${unique}@example.com`;
  const userUsername = `mob${String(unique).slice(-8)}`;
  const userPassword = "MobilePass123!";
  let userToken = null;

  describe("App Launch & Compatibility", function () {
    it("launches FinMonitor APK in NATIVE_APP context with portrait layout and Login UI", async function () {
      this.expectedResult = "APK launches cleanly on Android Emulator with FinMonitor Sign in screen";
      const contexts = await driver.getContexts();
      assert(contexts.includes("NATIVE_APP"), `Expected NATIVE_APP context, got ${contexts.join(",")}`);
      const orientation = await driver.getOrientation();
      assert.strictEqual(orientation, "PORTRAIT");
      await waitDisplayed(byAcc("Email or username"), 25000);
      await waitDisplayed(byAcc("Password"), 15000);
      await waitDisplayed(byTextContains("FinMonitor"), 10000);
      this.actualResult = `Launched APK in ${contexts.join(",")} (${orientation}) and verified Login screen`;
    });
  });

  describe("Mobile Authentication & Signup", function () {
    it("rejects invalid login credentials and keeps user on Login screen", async function () {
      this.expectedResult = "Wrong password shows 'Invalid email or password' from live backend and stays on Login";
      await fillAcc("Email or username", "unknown_mobile_user@example.com");
      await fillAcc("Password", "WrongPass999!");
      await tapSelector(byText("Sign in"));
      await waitDisplayed(byTextContains("Invalid email or password"), 15000);
      await waitDisplayed(byAcc("Email or username"), 10000);
      this.actualResult = "Live backend rejected invalid credentials with 'Invalid email or password'";
    });

    it("navigates to Forgot password screen and returns via Android Back button", async function () {
      this.expectedResult = "Tapping Forgot password opens step 1 of 3; Back returns to Login";
      await scrollToResource("forgot-password");
      await tapSelector(byTestId("forgot-password"));
      await waitDisplayed(byTextContains("Step 1 of 3"), 15000);
      await waitDisplayed(byTestId("send-reset-code"), 10000);
      await driver.back();
      await waitDisplayed(byAcc("Email or username"), 15000);
      this.actualResult = "Opened Forgot password flow and returned via hardware Back button";
    });

    it("completes 2-step OTP Registration and navigates into authenticated Home tab", async function () {
      this.expectedResult = "Signup sends OTP, verifies code, creates account, and navigates to Home";
      await scrollToText("Create");
      await tapSelector(byTextContains("Create"));

      await waitDisplayed(byAcc("First name"), 15000);
      await fillAcc("First name", "Mobile");
      await fillAcc("Last name", "Tester");
      await fillAcc("Email", userEmail);

      const offset = apiLogSize();
      await scrollToResource("send-code");
      await tapSelector(byTestId("send-code"));
      await waitDisplayed(byAcc("Verification code"), 20000);

      const otp = await readOtp(userEmail, offset);
      await fillAcc("Verification code", otp);
      await tapSelector(byTestId("verify-code"));

      await waitDisplayed(byAcc("Username"), 15000);
      await fillAcc("Username", userUsername);
      await fillAcc("Password", userPassword);
      await fillAcc("Confirm password", userPassword);
      await scrollToResource("create-account");
      await tapSelector(byTestId("create-account"));

      await waitDisplayed(byText("Budgets"), 30000);
      const loginRes = await apiJson("POST", "/api/auth/login", { email: userUsername, password: userPassword });
      assert.strictEqual(loginRes.status, 200, `Expected API login check 200, got ${loginRes.status}`);
      userToken = loginRes.json.access_token;
      this.actualResult = `Registered user ${userUsername} via live OTP and landed on authenticated Home tabs`;
    });
  });

  describe("Home & Tab Navigation", function () {
    it("switches cleanly between Home, Budgets, Transactions, and More tabs", async function () {
      this.expectedResult = "All 4 bottom navigation tabs switch screens without crash";
      await tapSelector(byText("Budgets"));
      await waitDisplayed(byTestId("add-budget"), 15000);

      await tapSelector(byText("Transactions"));
      await waitDisplayed(byTestId("add"), 15000);

      await tapSelector(byText("More"));
      await waitDisplayed(byTestId("open-profile"), 15000);

      await tapSelector(byText("Home"));
      await waitDisplayed(byTextContains("Budgets"), 15000);
      this.actualResult = "Switched cleanly across Home, Budgets, Transactions, and More tabs";
    });
  });

  describe("Transactions Module", function () {
    it("validates required inputs when submitting an empty transaction form", async function () {
      this.expectedResult = "Submitting empty form keeps user on Add transaction screen with validation message";
      await tapSelector(byText("Transactions"));
      await tapSelector(byTestId("add"));
      await waitDisplayed(byAcc("Description"), 15000);
      await scrollToResource("save");
      await tapSelector(byTestId("save"));
      await waitDisplayed(byTextContains("Enter a description"), 10000);
      this.actualResult = "Displayed validation message when saving empty transaction form";
    });

    it("creates an expense transaction and deletes it cleanly via confirmation modal", async function () {
      this.expectedResult = "Saved Food transaction renders in Transactions list and deletes permanently";
      const desc = "Android Lunch Bowl";
      await fillAcc("Description", desc);
      await fillAcc("Amount", "24.50");
      await scrollToText("Food");
      await tapSelector(byAcc("Category: Food"));
      await scrollToResource("save");
      await tapSelector(byTestId("save"));

      await waitDisplayed(byTextContains(desc), 20000);
      await tapSelector(byTextContains(desc));
      await tapSelector('//*[@resource-id="delete" or contains(@resource-id, ":id/delete") or contains(@text, "Delete")]', 15000);
      await waitDisplayed(byTestId("confirm-action"), 10000);
      await tapSelector(byTestId("confirm-action"));

      await waitDisplayed(byTestId("add"), 15000);
      const txList = await apiJson("GET", "/api/transactions", null, userToken);
      const stillPresent = (txList.json?.items || []).some((x) => x.description === desc);
      assert.strictEqual(stillPresent, false, "Expected deleted mobile transaction to be removed from backend");
      this.actualResult = "Created 'Android Lunch Bowl' ($24.50) via UI, deleted it, and verified DB removal";
    });
  });

  describe("Budgets & Notifications", function () {
    it("creates a monthly Food budget and detects exceeded spending notification", async function () {
      this.expectedResult = "Food budget of 100 saves cleanly and overspending shows Notification alert";
      await tapSelector(byText("Budgets"));
      await tapSelector(byTestId("add-budget"));

      await waitDisplayed(byAcc("Budget amount"), 15000);
      await tapSelector(byAcc("Category: Food"));
      await fillAcc("Budget amount", "100");
      await tapSelector(byTestId("save-budget"));
      await waitDisplayed(byTextContains("Food"), 20000);

      // Seed overspend via API so Notifications bell reports exceeded Food budget
      const today = new Date().toISOString().slice(0, 10);
      const txRes = await apiJson(
        "POST",
        "/api/transactions",
        {
          date: today,
          description: "Mobile Exceeded Dinner",
          amount: 145,
          transaction_type: "expense",
          category: "Food",
          payment_method: "credit_card",
        },
        userToken
      );
      assert.strictEqual(txRes.status, 201, `Expected 201 creating overspend transaction, got ${txRes.status}: ${txRes.text}`);

      await tapSelector(byText("Home"));
      await waitDisplayed(byTestId("open-notifications"), 15000);
      await tapSelector(byTestId("open-notifications"));
      await waitDisplayed(byTextContains("Food budget exceeded"), 15000);
      await driver.back();
      await waitDisplayed(byText("Home"), 15000);
      this.actualResult = "Created Food budget (100), triggered 145 spend alert, and viewed notification";
    });
  });

  describe("More Modules, Back Button & Sign Out", function () {
    it("opens Analytics and Predictions screens and navigates back cleanly", async function () {
      this.expectedResult = "Analytics & Predictions load from More tab and Back returns reliably";
      await tapSelector(byText("More"));
      await tapSelector(byTestId("open-analytics"));
      await waitDisplayed(byTextContains("Analytics"), 15000);
      await driver.back();
      await waitDisplayed(byTestId("open-predictions"), 15000);

      await tapSelector(byTestId("open-predictions"));
      await waitDisplayed(byTestId("generate"), 15000);
      await driver.back();
      await waitDisplayed(byTestId("open-profile"), 15000);
      this.actualResult = "Navigated Analytics & Predictions and returned cleanly via Android Back";
    });

    it("opens Profile, checks user details, signs out, and logs back in cleanly", async function () {
      this.expectedResult = "Profile shows current user email; Sign out returns to Login; re-login enters Home";
      await tapSelector(byTestId("open-profile"));
      await waitDisplayed(byTextContains(userEmail), 15000);
      await driver.back();
      await waitDisplayed(byTextContains("Sign out"), 15000);

      await scrollToText("Sign out");
      await tapSelector(byText("Sign out"));
      await waitDisplayed(byTestId("confirm-action"), 10000);
      await tapSelector(byTestId("confirm-action"));

      await waitDisplayed(byAcc("Email or username"), 20000);
      await fillAcc("Email or username", userUsername);
      await fillAcc("Password", userPassword);
      await tapSelector(byText("Sign in"));
      await waitDisplayed(byText("Home"), 25000);
      this.actualResult = "Verified Profile email, signed out via confirmation modal, and signed back in";
    });
  });
});
