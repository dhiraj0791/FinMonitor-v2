const assert = require("assert");
const { getContext, registerUserViaApi, loginInBrowser, createTinyPng, nextId } = require("../utils/suiteContext");

describe("Profile, API & Regression", function () {
  this.timeout(90000);

  let user;

  before(async function () {
    user = await registerUserViaApi({ prefix: "prof", name: "Original Name" });
  });

  it("updates user display name and persists across reload", async function () {
    const { web } = getContext();
    this.expectedResult = "Updating name to 'Updated QA Name' updates sidebar and persists after refresh";
    await loginInBrowser(user);
    await web.openUserMenu("Profile");
    await web.waitPath("/profile");

    await web.setField("Name", "Updated QA Name");
    await web.clickButton("Save name");
    await web.waitForText("Updated QA Name");
    await web.reload();
    await web.waitForText("Updated QA Name");
    this.actualResult = "Profile name updated to 'Updated QA Name' and persisted across reload";
  });

  it("uploads and removes a valid profile avatar photo", async function () {
    const { web } = getContext();
    this.expectedResult = "Uploading 1x1 PNG reveals Remove button; clicking Remove deletes avatar";
    await loginInBrowser(user);
    await web.visit("/profile");
    const pngPath = createTinyPng("qa_avatar.png");
    await web.uploadFile(pngPath);
    await web.waitForText("Remove");
    await web.clickButton("Remove");
    await web.waitForText("Photo removed.");
    this.actualResult = "Uploaded valid PNG avatar and removed it via Profile UI";
  });

  it("changes account password and enforces new credentials on login", async function () {
    const { web } = getContext();
    const updatedPw = "UpdatedPass789!";
    this.expectedResult = "Changing password succeeds and allows login with new password";
    await loginInBrowser(user);
    await web.visit("/profile");

    await web.setField("Current password", user.password);
    await web.setField("New password", updatedPw);
    await web.setField("Confirm new password", updatedPw);
    await web.clickButton("Change password");
    await web.waitForText("Your password has been changed.");

    user.password = updatedPw;

    await web.openUserMenu("Log out");
    await web.waitPath("/login");
    await web.setField("Email or username", user.username);
    await web.setField("Password", updatedPw);
    await web.clickButton("Sign in");
    await web.waitPath("/dashboard");
    this.actualResult = "Changed password in Profile and verified login with new password";
  });

  it("completes two-step email change verification via OTP", async function () {
    const { server, web } = getContext();
    const newEmail = `${nextId("newmail")}@example.com`;
    this.expectedResult = "Entering new email, confirming password, and verifying OTP updates Current email";

    await loginInBrowser(user);
    await web.visit("/profile");
    await web.setField("New email", newEmail);
    await web.clickButton("Change email");

    await web.waitForText("Confirm your password");
    const offset = server.logSize();
    await web.setField("Password", user.password);
    await web.clickButton("Send code");

    await web.waitForText("Verify your new email");
    const otp = await server.readOtp(newEmail, offset);
    await web.setField("Verification code", otp);
    await web.clickButton("Confirm");
    await web.waitDialogClosed();
    await web.waitForText(newEmail);
    user.email = newEmail;
    this.actualResult = `Email changed to ${newEmail} after OTP confirmation`;
  });

  it("enforces backend health check, 401 unauthorized guard, and valid CSV export contract", async function () {
    const { server } = getContext();
    this.expectedResult = "/api/health=200, unauth /api/transactions=401, export CSVs match import headers";

    const health = await server.apiJson("GET", "/api/health");
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json?.status, "ok");

    const unauth = await server.apiJson("GET", "/api/transactions");
    assert.strictEqual(unauth.status, 401);

    const txnExport = await server.apiJson("GET", "/api/transactions/export", null, user.token);
    assert.strictEqual(txnExport.status, 200);
    assert(txnExport.text.includes("date,description,amount,category,type,payment_method"));

    const budgetExport = await server.apiJson("GET", "/api/budgets/export", null, user.token);
    assert.strictEqual(budgetExport.status, 200);
    assert(budgetExport.text.includes("year,month,category,amount"));
    this.actualResult = "Verified /api/health=200, unauth=401, and matching CSV export headers";
  });

  it("permanently deletes account and prevents subsequent sign-in", async function () {
    const { server, web } = getContext();
    this.expectedResult = "Confirming Delete my account logs user out and permanently revokes login";

    await loginInBrowser(user);
    await web.visit("/profile");
    await web.clickButton("Delete my account");
    await web.waitForText("Delete your account?");
    await web.setField("Password", user.password);
    await web.clickButton("Delete account");
    await web.waitPath("/login");

    const reLogin = await server.apiJson("POST", "/api/auth/login", {
      email: user.username,
      password: user.password,
    });
    assert.strictEqual(reLogin.status, 401);
    this.actualResult = "Deleted user account via UI and verified subsequent API login returns 401";
  });
});
