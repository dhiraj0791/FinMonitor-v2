const fs = require("fs");
const os = require("os");
const path = require("path");
const { ServerManager } = require("./serverManager");
const { By, buildDriver, WebHelper } = require("./webHelper");

let state = null;
let userSeq = 0;

function nextId(prefix = "web") {
  userSeq += 1;
  return `${prefix}_${Date.now()}_${userSeq}`;
}

async function initSuite() {
  if (state) return state;
  const server = new ServerManager();
  await server.start();
  const driver = await buildDriver();
  const web = new WebHelper(driver, server.webUrl);
  const artifactDir = fs.mkdtempSync(path.join(os.tmpdir(), "finmonitor-web-files-"));
  state = { server, driver, web, artifactDir };
  return state;
}

async function teardownSuite() {
  if (!state) return;
  const { driver, server, artifactDir } = state;
  state = null;
  try {
    await driver?.quit();
  } catch (_) {}
  try {
    await server?.stop();
  } catch (_) {}
  try {
    if (artifactDir && fs.existsSync(artifactDir)) {
      fs.rmSync(artifactDir, { recursive: true, force: true });
    }
  } catch (_) {}
}

function getContext() {
  if (!state) throw new Error("Suite context is not initialized.");
  return state;
}

async function registerUserViaApi({ prefix = "u", name = "Selenium User", password = "Password123!" } = {}) {
  const { server } = getContext();
  const tag = nextId(prefix);
  const email = `${tag}@example.com`;
  const username = tag.slice(0, 28);
  const offset = server.logSize();
  const startRes = await server.apiJson("POST", "/api/auth/register/start", {
    first_name: name.split(" ")[0] || "Selenium",
    last_name: name.split(" ").slice(1).join(" ") || "Tester",
    email,
  });
  if (startRes.status >= 400) {
    throw new Error(`register/start failed (${startRes.status}): ${startRes.text}`);
  }
  const code = await server.readOtp(email, offset);
  const verifyRes = await server.apiJson("POST", "/api/auth/register/verify", { email, code });
  if (verifyRes.status >= 400) {
    throw new Error(`register/verify failed (${verifyRes.status}): ${verifyRes.text}`);
  }
  const regRes = await server.apiJson("POST", "/api/auth/register", {
    first_name: name.split(" ")[0] || "Selenium",
    last_name: name.split(" ").slice(1).join(" ") || "Tester",
    email,
    username,
    password,
    verification_token: verifyRes.json.verification_token,
  });
  if (regRes.status >= 400) {
    throw new Error(`register failed (${regRes.status}): ${regRes.text}`);
  }
  const loginRes = await server.apiJson("POST", "/api/auth/login", { email: username, password });
  if (loginRes.status >= 400) {
    throw new Error(`login failed (${loginRes.status}): ${loginRes.text}`);
  }
  return { email, username, password, name, token: loginRes.json.access_token };
}

async function loginInBrowser(user) {
  const { driver, web } = getContext();
  await web.visit("/login");
  await web.clearSession();
  await web.localStorageSet("access_token", user.token);
  await web.visit("/dashboard");
  await web.waitPath("/dashboard");
  await driver.wait(
    async () => (await driver.findElements(By.css("aside nav a"))).length >= 5,
    15000,
    "Expected authenticated sidebar after loginInBrowser"
  );
  // Drain any stale console logs from prior negative tests so subsequent UI checks start clean.
  await web.getSevereConsoleErrors();
}

function createTempFile(filename, content) {
  const { artifactDir } = getContext();
  const p = path.join(artifactDir, filename);
  fs.writeFileSync(p, content);
  return p;
}

function createTinyPng(filename = "avatar.png") {
  // Valid 1x1 RGB PNG
  const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  return createTempFile(filename, Buffer.from(b64, "base64"));
}

async function apiCreateTransaction(token, payload) {
  const { server } = getContext();
  const res = await server.apiJson("POST", "/api/transactions", payload, token);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`POST /api/transactions failed (${res.status}): ${res.text}`);
  }
  return res.json;
}

module.exports = {
  initSuite,
  teardownSuite,
  getContext,
  registerUserViaApi,
  apiCreateTransaction,
  loginInBrowser,
  createTempFile,
  createTinyPng,
  nextId,
};
