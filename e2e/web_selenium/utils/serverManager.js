const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execSync } = require("child_process");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const BACKEND_DIR = path.join(REPO_ROOT, "backend");
const FRONTEND_DIR = path.join(REPO_ROOT, "frontend");

const API_PORT = Number(process.env.E2E_API_PORT || 8770);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5180);

function findPython() {
  if (process.env.E2E_PYTHON && fs.existsSync(process.env.E2E_PYTHON)) {
    return process.env.E2E_PYTHON;
  }
  const candidates = [
    path.join(BACKEND_DIR, ".venv", "bin", "python"),
    path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe"),
    path.join(BACKEND_DIR, "venv", "bin", "python"),
    path.join(BACKEND_DIR, "venv", "Scripts", "python.exe"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === "win32" ? "python" : "python3";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 45000, logFile = null) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
      lastErr = new Error(`HTTP ${res.status} from ${url}`);
    } catch (e) {
      lastErr = e;
    }
    await sleep(300);
  }
  let logTail = "";
  if (logFile && fs.existsSync(logFile)) {
    try {
      logTail = fs.readFileSync(logFile, "utf8").slice(-2000);
    } catch (_) {}
  }
  throw new Error(`Timed out waiting for ${url}: ${lastErr?.message || lastErr}\n${logTail}`);
}

function killTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGTERM");
      setTimeout(() => {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (_) {}
      }, 1500);
    }
  } catch (_) {
    try {
      child.kill("SIGKILL");
    } catch (_) {}
  }
}

class ServerManager {
  constructor() {
    this.external = Boolean(process.env.E2E_API_URL && process.env.E2E_WEB_URL);
    this.apiUrl = process.env.E2E_API_URL || `http://127.0.0.1:${API_PORT}`;
    this.webUrl = process.env.E2E_WEB_URL || `http://127.0.0.1:${WEB_PORT}`;
    this.apiLogPath = process.env.E2E_API_LOG || null;
    this.tmpDir = null;
    this.apiProc = null;
    this.webProc = null;
  }

  async start() {
    if (this.external) {
      await waitForHttp(`${this.apiUrl}/api/health`, 30000);
      await waitForHttp(`${this.webUrl}/login`, 30000);
      return;
    }

    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finmonitor-web-e2e-"));
    const dbPath = path.join(this.tmpDir, "e2e_web.db").replace(/\\/g, "/");
    this.apiLogPath = path.join(this.tmpDir, "api.log");
    const webLogPath = path.join(this.tmpDir, "web.log");
    const apiLogFd = fs.openSync(this.apiLogPath, "w");
    const webLogFd = fs.openSync(webLogPath, "w");

    const python = findPython();
    const apiEnv = {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      DATABASE_URL: `sqlite:///${dbPath}`,
      SECRET_KEY: "selenium-e2e-secret-key-at-least-32-bytes-long",
      DEBUG: "false",
      CORS_ORIGINS: `http://127.0.0.1:${WEB_PORT},http://localhost:${WEB_PORT}`,
      EMAIL_VERIFICATION_REQUIRED: "true",
      PREDICTION_TRAINING: "inline",
      SMTP_HOST: "",
      UPLOADS_DIR: path.join(this.tmpDir, "uploads"),
      USER_MODELS_DIR: path.join(this.tmpDir, "models"),
      RATE_LIMIT_ENABLED: "false",
      RATE_LIMIT_AUTH_PER_MINUTE: "1000",
      RATE_LIMIT_GENERATE_PER_MINUTE: "1000",
      RATE_LIMIT_IMPORT_PER_MINUTE: "1000",
      RATE_LIMIT_IMPORT_PREVIEW_PER_MINUTE: "1000",
    };

    this.apiProc = spawn(
      python,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(API_PORT), "--log-level", "info"],
      {
        cwd: BACKEND_DIR,
        env: apiEnv,
        stdio: ["ignore", apiLogFd, apiLogFd],
        detached: process.platform !== "win32",
      }
    );

    await waitForHttp(`${this.apiUrl}/api/health`, 45000, this.apiLogPath);

    const viteBin = path.join(FRONTEND_DIR, "node_modules", "vite", "bin", "vite.js");
    if (!fs.existsSync(viteBin)) {
      throw new Error(`Vite CLI not found at ${viteBin}. Run npm ci --prefix frontend first.`);
    }

    this.webProc = spawn(
      process.execPath,
      [viteBin, "--host", "127.0.0.1", "--port", String(WEB_PORT), "--strictPort"],
      {
        cwd: FRONTEND_DIR,
        env: {
          ...process.env,
          VITE_API_URL: this.apiUrl,
        },
        stdio: ["ignore", webLogFd, webLogFd],
        detached: process.platform !== "win32",
      }
    );

    await waitForHttp(`${this.webUrl}/login`, 45000, webLogPath);
  }

  logSize() {
    if (!this.apiLogPath || !fs.existsSync(this.apiLogPath)) return 0;
    return fs.statSync(this.apiLogPath).size;
  }

  async readOtp(email, afterOffset = 0, timeoutMs = 15000) {
    if (!this.apiLogPath) {
      throw new Error("E2E_API_LOG is not configured; cannot read OTP from server log.");
    }
    const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`verification code for ${escaped} is (\\d{6})`, "gi");
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (fs.existsSync(this.apiLogPath)) {
        const content = fs.readFileSync(this.apiLogPath, "utf8");
        const slice = content.slice(afterOffset);
        let match;
        let lastCode = null;
        while ((match = regex.exec(slice)) !== null) {
          lastCode = match[1];
        }
        if (lastCode) return lastCode;
      }
      await sleep(150);
    }
    throw new Error(`Timed out waiting for OTP for ${email} in ${this.apiLogPath}`);
  }

  async apiJson(method, endpoint, body = null, token = null) {
    const headers = {};
    if (body !== null && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
    }
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const res = await fetch(`${this.apiUrl}${endpoint}`, {
      method,
      headers,
      body: body === null ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {}
    return { status: res.status, json, text };
  }

  async apiRaw(method, endpoint, body = null, token = null) {
    const headers = {};
    if (body !== null) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(`${this.apiUrl}${endpoint}`, {
      method,
      headers,
      body: body === null ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  async stop() {
    killTree(this.webProc);
    killTree(this.apiProc);
    this.webProc = null;
    this.apiProc = null;
    if (this.tmpDir && fs.existsSync(this.tmpDir)) {
      try {
        fs.rmSync(this.tmpDir, { recursive: true, force: true });
      } catch (_) {}
    }
  }
}

module.exports = {
  ServerManager,
  REPO_ROOT,
  API_PORT,
  WEB_PORT,
};
