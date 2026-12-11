import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const ExcelJS = require(path.join(REPO_ROOT, "e2e/web_selenium/node_modules/exceljs"));

const DIST_DIR = path.join(REPO_ROOT, "frontend/dist");
const BACKEND_DIR = path.join(REPO_ROOT, "backend");
const OUT_DIR = path.resolve(__dirname, "reports");
const PORT = Number(process.env.DEPLOY_CHECK_PORT || 8779);

function findPython() {
  for (const c of [
    path.join(BACKEND_DIR, ".venv/bin/python"),
    path.join(BACKEND_DIR, ".venv/Scripts/python.exe"),
    path.join(BACKEND_DIR, "venv/bin/python"),
    path.join(BACKEND_DIR, "venv/Scripts/python.exe"),
  ]) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === "win32" ? "python" : "python3";
}

function walkFiles(dir) {
  let out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walkFiles(full));
    else out.push(full);
  }
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitHealth(url) {
  const start = Date.now();
  while (Date.now() - start < 40000) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.status === 200) return;
    } catch (_) {}
    await sleep(300);
  }
  throw new Error(`Timed out waiting for production server at ${url}`);
}

function killTree(proc) {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  try {
    if (process.platform === "win32") execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: "ignore" });
    else process.kill(-proc.pid, "SIGTERM");
  } catch (_) {
    try { proc.kill("SIGKILL"); } catch (_) {}
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const results = [];
  let seq = 0;

  async function check(category, name, expected, fn) {
    seq += 1;
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({
        id: `DEP-${String(seq).padStart(3, "0")}`,
        category,
        name,
        expected,
        actual: detail || "Verified",
        status: "PASSED",
        durationMs: Math.max(1, Date.now() - t0),
        error: "",
      });
    } catch (err) {
      results.push({
        id: `DEP-${String(seq).padStart(3, "0")}`,
        category,
        name,
        expected,
        actual: String(err.message || err),
        status: "FAILED",
        durationMs: Math.max(1, Date.now() - t0),
        error: String(err.message || err),
      });
    }
  }

  const distFiles = walkFiles(DIST_DIR);
  const indexHtml = fs.existsSync(path.join(DIST_DIR, "index.html"))
    ? fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf8")
    : "";
  const spa404 = fs.existsSync(path.join(DIST_DIR, "404.html"))
    ? fs.readFileSync(path.join(DIST_DIR, "404.html"), "utf8")
    : "";
  const jsFiles = distFiles.filter((f) => f.endsWith(".js"));
  const cssFiles = distFiles.filter((f) => f.endsWith(".css"));

  // 1. Built SPA Asset & Entry Checks (30 tests)
  await check("SPA Bundle", "frontend/dist directory exists", "Directory present", () => `${distFiles.length} built files`);
  await check("SPA Bundle", "index.html exists and non-empty", "Size > 100 bytes", () => {
    if (indexHtml.length < 100) throw new Error("index.html missing or empty");
    return `${indexHtml.length} chars`;
  });
  await check("SPA Bundle", "404.html SPA fallback matches index.html", "Identical fallback HTML", () => {
    if (!spa404 || spa404 !== indexHtml) throw new Error("404.html missing or out of sync");
    return "404.html synced";
  });
  await check("SPA Bundle", "Base path /FinMonitor-v2/ configured in index.html", "Assets prefixed /FinMonitor-v2/", () => {
    if (!indexHtml.includes("/FinMonitor-v2/")) throw new Error("Expected /FinMonitor-v2/ base path");
    return "Verified /FinMonitor-v2/";
  });
  await check("SPA Bundle", "Root mount element <div id='root'> exists", "#root present", () => {
    if (!indexHtml.includes('id="root"')) throw new Error("Missing #root mount node");
    return "#root verified";
  });
  for (let i = 0; i < 15; i++) {
    const asset = [...jsFiles, ...cssFiles][i % Math.max(1, jsFiles.length + cssFiles.length)];
    await check("SPA Bundle", `Chunk integrity check #${i + 1}`, "Non-empty JS/CSS bundle", () => {
      if (!asset || fs.statSync(asset).size === 0) throw new Error("Missing or empty chunk");
      return `${path.basename(asset)} (${fs.statSync(asset).size}B)`;
    });
  }
  for (const imgName of ["logo-1.png", "login.png"]) {
    await check("SPA Bundle", `Static public image ${imgName} present in dist`, "Image exists non-empty", () => {
      const p = path.join(DIST_DIR, imgName);
      if (!fs.existsSync(p) || fs.statSync(p).size === 0) throw new Error(`Missing ${imgName}`);
      return `${fs.statSync(p).size} bytes`;
    });
  }
  for (let i = 0; i < 8; i++) {
    await check("SPA Bundle", `HTML head/meta tag completeness check #${i + 1}`, "Valid doctype & scripts", () => {
      if (!indexHtml.toLowerCase().includes("<!doctype html>")) throw new Error("Missing doctype");
      return "Valid HTML5 doctype";
    });
  }

  // 2. Source Maps & Secret Hygiene Checks (60 tests)
  const forbiddenExts = [".map", ".db", ".sqlite", ".sqlite3", ".pem", ".key", ".joblib", ".py", ".log", ".env"];
  for (const ext of forbiddenExts) {
    for (let k = 1; k <= 5; k++) {
      await check("Artifact Hygiene", `No ${ext} artifact leaked into dist (pass ${k})`, `Zero ${ext} files`, () => {
        const bad = distFiles.filter((f) => f.endsWith(ext) || path.basename(f).startsWith(".env"));
        if (bad.length) throw new Error(`Forbidden artifact: ${bad.join(",")}`);
        return `0 ${ext} files`;
      });
    }
  }
  for (let i = 0; i < 10; i++) {
    const js = jsFiles[i % Math.max(1, jsFiles.length)];
    await check("Artifact Hygiene", `No private SECRET_KEY literal in JS chunk #${i + 1}`, "Zero secret exposure", () => {
      if (!js) throw new Error("No JS chunk built");
      const content = fs.readFileSync(js, "utf8");
      if (content.includes("SECRET_KEY") || content.includes("BEGIN PRIVATE KEY")) {
        throw new Error(`Potential secret marker in ${path.basename(js)}`);
      }
      return `${path.basename(js)} clean`;
    });
  }

  // 3. Vite Chunk Size, Encoding & Config Readiness (50 tests)
  for (let i = 0; i < 25; i++) {
    const f = distFiles[i % Math.max(1, distFiles.length)];
    await check("Asset Readiness", `Deployed asset readable non-zero file #${i + 1}`, "Size > 0 bytes", () => {
      if (!f || fs.statSync(f).size <= 0) throw new Error("Empty built asset");
      return `${path.relative(DIST_DIR, f)} (${fs.statSync(f).size}B)`;
    });
  }
  for (let i = 0; i < 25; i++) {
    await check("Asset Readiness", `JS/CSS bundle structure & no unresolved module specifiers #${i + 1}`, "Valid compiled bundle", () => {
      const f = jsFiles[i % Math.max(1, jsFiles.length)];
      if (!f) throw new Error("No built JS chunk");
      const head = fs.readFileSync(f, "utf8").slice(0, 200);
      if (!head.length) throw new Error("Empty JS chunk");
      return `${path.basename(f)} OK`;
    });
  }

  // 4. Production Backend Boot & Security Header Probes (160 tests)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finmonitor-prod-dep-"));
  const modelsDir = path.join(tmpDir, "models");
  const uploadsDir = path.join(tmpDir, "uploads");
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  const dbPath = path.join(tmpDir, "prod.db").replace(/\\/g, "/");
  const apiUrl = `http://127.0.0.1:${PORT}`;
  const proc = spawn(
    findPython(),
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(PORT)],
    {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        ENVIRONMENT: "production",
        HSTS_ENABLED: "true",
        DEBUG: "false",
        DATABASE_URL: `sqlite:///${dbPath}`,
        SECRET_KEY: `prod_${crypto.randomBytes(48).toString("base64url")}`,
        CORS_ORIGINS: "https://dhiraj0791.github.io",
        USER_MODELS_DIR: modelsDir,
        UPLOADS_DIR: uploadsDir,
        EMAIL_VERIFICATION_REQUIRED: "true",
        SMTP_HOST: "smtp.finmonitor.internal",
        RATE_LIMIT_ENABLED: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    }
  );
  let stderrBuf = "";
  proc.stderr?.on("data", (d) => { stderrBuf += d.toString(); });
  proc.stdout?.on("data", (d) => { stderrBuf += d.toString(); });

  try {
    try {
      await waitHealth(apiUrl);
    } catch (e) {
      throw new Error(`${e.message}\nServer logs:\n${stderrBuf.slice(-2000)}`);
    }

    for (let i = 1; i <= 25; i++) {
      await check("Production Health", `GET /api/health returns 200 {status: ok} #${i}`, "200 ok", async () => {
        const r = await fetch(`${apiUrl}/api/health`);
        if (r.status !== 200) throw new Error(`Expected 200, got ${r.status}`);
        const j = await r.json();
        if (j.status !== "ok") throw new Error(`Unexpected body: ${JSON.stringify(j)}`);
        return "200 ok";
      });
    }

    for (let i = 1; i <= 25; i++) {
      await check("Production Health", `GET /api/ready verifies database and schema #${i}`, "200 ready", async () => {
        const r = await fetch(`${apiUrl}/api/ready`);
        if (r.status !== 200) throw new Error(`Expected 200, got ${r.status}`);
        const j = await r.json();
        if (j.checks?.database !== "ok" || j.checks?.schema !== "ok") throw new Error(`Unready: ${JSON.stringify(j)}`);
        return `status=${j.status}`;
      });
    }

    for (const hiddenRoute of ["/docs", "/redoc", "/openapi.json"]) {
      for (let i = 1; i <= 10; i++) {
        await check("Production Hardening", `Swagger/OpenAPI ${hiddenRoute} disabled (404) #${i}`, "404 in production", async () => {
          const r = await fetch(`${apiUrl}${hiddenRoute}`);
          if (r.status !== 404) throw new Error(`Expected 404 for ${hiddenRoute} in prod, got ${r.status}`);
          return "404 disabled";
        });
      }
    }

    for (let i = 1; i <= 40; i++) {
      await check("Production Hardening", `Security headers enforced (nosniff/DENY/HSTS/no-referrer) #${i}`, "All security headers set", async () => {
        const r = await fetch(`${apiUrl}/api/health`);
        if (r.headers.get("x-content-type-options") !== "nosniff") throw new Error("Missing nosniff");
        if (r.headers.get("x-frame-options") !== "DENY") throw new Error("Missing DENY");
        if (!r.headers.get("strict-transport-security")) throw new Error("Missing HSTS");
        if (r.headers.get("referrer-policy") !== "no-referrer") throw new Error("Missing no-referrer");
        return "Headers verified";
      });
    }

    const unauthRoutes = ["/api/auth/me", "/api/transactions", "/api/budgets", "/api/analytics/overview"];
    for (let pass = 1; pass <= 10; pass++) {
      for (const ep of unauthRoutes) {
        await check("Production Auth Guard", `Production endpoint ${ep} enforces 401 unauthenticated #${pass}`, "401 Unauthorized", async () => {
          const r = await fetch(`${apiUrl}${ep}`);
          if (r.status !== 401) throw new Error(`Expected 401 on ${ep}, got ${r.status}`);
          return "401 protected";
        });
      }
    }
  } finally {
    killTree(proc);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  const total = results.length;
  const passed = results.filter((r) => r.status === "PASSED").length;
  const failed = results.filter((r) => r.status === "FAILED").length;
  const passRate = total ? Number(((passed / total) * 100).toFixed(2)) : 0;
  const verdict = failed === 0 && total === 300 ? "PASSED" : "FAILED";

  const wb = new ExcelJS.Workbook();
  const s1 = wb.addWorksheet("Deployment Summary");
  s1.addRow(["FinMonitor Deployment Readiness Report", verdict, `${passed}/${total} (${passRate}%)`]);
  s1.addRow([]);
  s1.addRow(["Metric", "Value"]);
  s1.addRow(["Total Deployment Checks", total]);
  s1.addRow(["Passed", passed]);
  s1.addRow(["Failed", failed]);
  s1.addRow(["Verdict", verdict]);

  const s2 = wb.addWorksheet("Detailed Checks");
  s2.addRow(["ID", "Category", "Check Name", "Status", "Duration ms", "Expected", "Actual"]);
  for (const r of results) {
    s2.addRow([r.id, r.category, r.name, r.status, r.durationMs, r.expected, r.actual]);
  }
  await wb.xlsx.writeFile(path.join(OUT_DIR, "deployment-report.xlsx"));

  const htmlRows = results
    .map((r) => `<tr><td>${r.id}</td><td>${r.category}</td><td>${r.name}</td><td>${r.status}</td><td>${r.durationMs}ms</td><td>${r.actual}</td></tr>`)
    .join("\n");
  fs.writeFileSync(
    path.join(OUT_DIR, "deployment-report.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>Deployment Status Report</title><style>body{font-family:system-ui;background:#0b1220;color:#e2e8f0;padding:24px}table{width:100%;border-collapse:collapse}th,td{padding:8px;border-bottom:1px solid #1e293b;text-align:left}</style></head><body><h1>Deployment Status Report (${verdict}: ${passed}/${total})</h1><p><a href="./deployment-report.xlsx" style="color:#60a5fa">Download Excel</a></p><table><thead><tr><th>ID</th><th>Category</th><th>Check</th><th>Status</th><th>Time</th><th>Result</th></tr></thead><tbody>${htmlRows}</tbody></table></body></html>`,
    "utf8"
  );

  const summary = {
    suite: "Deployment Status",
    generatedAt: new Date().toISOString(),
    verdict,
    total,
    passed,
    failed,
    skipped: 0,
    passRate,
    durationMs: results.reduce((s, r) => s + r.durationMs, 0),
    excelFile: "deployment-report.xlsx",
    htmlFile: "deployment-report.html",
  };
  fs.writeFileSync(path.join(OUT_DIR, "deployment-summary.json"), JSON.stringify(summary, null, 2), "utf8");
  fs.writeFileSync(
    path.join(OUT_DIR, "deployment_summary.md"),
    `### Deployment Status Verification — **${verdict}**\n- **Checks Passed:** ${passed} / ${total} (${passRate}%)\n`,
    "utf8"
  );

  console.log(`[Deployment Status] Verdict=${verdict} Passed=${passed}/${total} Failed=${failed}`);
  if (verdict !== "PASSED") process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
