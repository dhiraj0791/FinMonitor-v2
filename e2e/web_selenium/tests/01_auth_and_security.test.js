const assert = require("assert");
const { getContext, registerUserViaApi, nextId } = require("../utils/suiteContext");

describe("Authentication & Authorization", function () {
  this.timeout(90000);

  it("redirects unauthenticated visitors from protected routes to /login", async function () {
    const { web } = getContext();
    this.expectedResult = "Protected routes redirect unauthenticated browsers to /login";
    for (const route of ["/dashboard", "/transactions", "/budgets", "/analytics", "/predictions", "/profile"]) {
      await web.visit(route);
      await web.clearSession();
      await web.visit(route);
      await web.waitPath("/login");
    }
    this.actualResult = "All 6 protected routes redirected to /login cleanly";
  });

  it("rejects invalid login credentials without issuing JWT token", async function () {
    const { web } = getContext();
    this.expectedResult = "Alert banner displays and localStorage access_token remains null";
    await web.visit("/login");
    await web.clearSession();
    await web.setField("Email or username", "nonexistent_user@example.com");
    await web.setField("Password", "WrongPassword999!");
    await web.clickButton("Sign in");
    const msg = await web.alertText();
    assert(msg.length > 0, "Expected visible login error message");
    const token = await web.localStorageGet("access_token");
    assert.strictEqual(token, null);
    this.actualResult = `Rejected invalid login with alert: "${msg}"`;
  });

  it("validates OTP verification and password match during registration", async function () {
    const { server, web } = getContext();
    this.expectedResult = "Wrong OTP is rejected; valid OTP + matching password creates session";

    const tag = nextId("reg");
    const email = `${tag}@example.com`;
    const username = tag.slice(0, 26);

    await web.visit("/register");
    await web.clearSession();

    const offset = server.logSize();
    await web.setField("First name", "Alice");
    await web.setField("Last name", "Tester");
    await web.setField("Email address", email);
    await web.clickButton("Send verification code");

    await web.waitForText("Verification code");
    await web.setField("Verification code", "000000");
    await web.clickButton("Verify email");
    const otpErr = await web.alertText();
    assert(otpErr.length > 0, "Expected invalid OTP error alert");

    const realOtp = await server.readOtp(email, offset);
    await web.setField("Verification code", realOtp);
    await web.clickButton("Verify email");
    await web.waitForText("Username");

    await web.setField("Username", username);
    await web.setField("Password", "StrongPass123!");
    await web.setField("Confirm password", "MismatchPass123!");
    await web.clickButton("Create account");
    const mismatchErr = await web.alertText();
    assert(mismatchErr.length > 0, "Expected password mismatch error alert");

    await web.setField("Confirm password", "StrongPass123!");
    await web.clickButton("Create account");
    await web.waitPath("/dashboard");

    const token = await web.localStorageGet("access_token");
    assert(token && token.length > 10, "Expected access_token in localStorage after registration");
    this.actualResult = `Verified wrong OTP rejected, real OTP accepted, registered ${username} -> /dashboard`;
  });

  it("rejects duplicate email registration with conflict error", async function () {
    const { web } = getContext();
    this.expectedResult = "Server returns duplicate email rejection when registering an existing address";

    const existing = await registerUserViaApi({ prefix: "dup" });
    await web.visitUnauthenticated("/register");
    await web.setField("First name", "Dup");
    await web.setField("Last name", "Check");
    await web.setField("Email address", existing.email);
    await web.clickButton("Send verification code");
    const alert = await web.alertText();
    assert(!alert.toLowerCase().includes("cannot reach"), `Unexpected network error: "${alert}"`);
    assert(
      alert.toLowerCase().includes("already") || alert.toLowerCase().includes("exist") || alert.toLowerCase().includes("in use"),
      `Expected duplicate email conflict message, got: "${alert}"`
    );
    this.actualResult = `Duplicate registration rejected: "${alert}"`;
  });

  it("logs out cleanly, clears token, and allows re-login with email or username", async function () {
    const { web } = getContext();
    this.expectedResult = "Logout removes JWT token; signing in via UI with email restores /dashboard";

    const user = await registerUserViaApi({ prefix: "relog" });
    await web.visitUnauthenticated("/login");
    await web.setField("Email or username", user.email);
    await web.setField("Password", user.password);
    await web.clickButton("Sign in");
    await web.waitPath("/dashboard");

    await web.openUserMenu("Log out");
    await web.waitPath("/login");
    assert.strictEqual(await web.localStorageGet("access_token"), null);

    await web.visit("/dashboard");
    await web.waitPath("/login");

    await web.setField("Email or username", user.username);
    await web.setField("Password", user.password);
    await web.clickButton("Sign in");
    await web.waitPath("/dashboard");
    this.actualResult = "Logout cleared token, blocked /dashboard, and username login succeeded";
  });

  it("completes Forgot Password OTP flow and invalidates old password", async function () {
    const { server, web } = getContext();
    this.expectedResult = "OTP reset updates password; old password fails and new password signs in";

    const user = await registerUserViaApi({ prefix: "fpw" });
    const newPassword = "NewResetPass456!";

    await web.visitUnauthenticated("/forgot-password");
    const offset = server.logSize();
    await web.setField("Email address", user.email);
    await web.clickButton("Send code");

    await web.waitForText("Verification code");
    const otp = await server.readOtp(user.email, offset);
    await web.setField("Verification code", otp);
    await web.clickButton("Verify code");

    await web.waitForText("New password");
    await web.setField("New password", newPassword);
    await web.setField("Confirm new password", newPassword);
    await web.clickButton("Reset password");
    await web.waitPath("/login");

    // Old password fails
    await web.setField("Email or username", user.email);
    await web.setField("Password", user.password);
    await web.clickButton("Sign in");
    const err = await web.alertText();
    assert(err.length > 0, "Expected old password to be rejected");

    // New password succeeds
    await web.setField("Password", newPassword);
    await web.clickButton("Sign in");
    await web.waitPath("/dashboard");
    this.actualResult = "Password reset via OTP succeeded and invalidated old password";
  });
});
