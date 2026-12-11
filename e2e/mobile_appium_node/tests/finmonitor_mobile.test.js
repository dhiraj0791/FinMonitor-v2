const assert = require("assert");

async function seeText(text, timeout = 15000) {
  const el = await $(`android=new UiSelector().textContains("${text}")`);
  await el.waitForDisplayed({ timeout });
  return el;
}

async function tapText(text, timeout = 15000) {
  const el = await seeText(text, timeout);
  await el.click();
}

async function tapId(id, timeout = 15000) {
  const el = await $(`//*[@resource-id="${id}"]`);
  await el.waitForDisplayed({ timeout });
  await el.click();
}

describe("FinMonitor Android E2E (Node.js / Appium)", () => {
  it("shows FinMonitor branding and sign-in screen", async () => {
    await seeText("FinMonitor");
    await seeText("Welcome back");
    await seeText("Forgot password?");
  });

  it("checks Appium context and device orientation", async () => {
    const contexts = await driver.getContexts();
    assert(Array.isArray(contexts) && contexts.length > 0, "Expected at least one Appium context");
    const orientation = await driver.getOrientation();
    assert(["PORTRAIT", "LANDSCAPE"].includes(orientation), `Unexpected orientation: ${orientation}`);
  });

  it("navigates to Create account screen and back", async () => {
    await tapText("Create an account");
    await seeText("Create account");
    await tapText("Sign in");
    await seeText("Welcome back");
  });

  it("navigates to Forgot password screen and back", async () => {
    await tapId("forgot-password");
    await seeText("Email");
    await tapText("Sign in");
    await seeText("Welcome back");
  });
});
