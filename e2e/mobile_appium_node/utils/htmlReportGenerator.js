const fs = require("fs");
const path = require("path");

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function generateHtmlReport(rows, outputPath) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const total = rows.length;
  const passed = rows.filter((r) => r.status === "PASSED").length;
  const failed = total - passed;
  const passRate = total ? ((passed / total) * 100).toFixed(1) : "0.0";

  const tableRows = rows
    .map(
      (r, i) => `
      <tr>
        <td>TC-APP-${String(i + 1).padStart(3, "0")}</td>
        <td>${esc(r.category)}</td>
        <td>${esc(r.name)}</td>
        <td><span class="badge ${r.status === "PASSED" ? "ok" : "bad"}">${esc(r.status)}</span></td>
        <td>${r.durationMs || 0} ms</td>
        <td>${esc(r.error)}</td>
      </tr>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>FinMonitor Mobile E2E (Node.js / Appium)</title>
  <style>
    body { margin: 0; font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; background: #0f172a; color: #e2e8f0; }
    header { background: #020617; padding: 24px 32px; border-bottom: 1px solid #1e293b; }
    header h1 { margin: 0; font-size: 22px; color: #f8fafc; }
    header p { margin: 6px 0 0; color: #94a3b8; font-size: 13px; }
    main { max-width: 1200px; margin: 0 auto; padding: 24px 16px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; margin-bottom: 24px; }
    .card { background: #1e293b; border-radius: 10px; padding: 14px 16px; border: 1px solid #334155; }
    .card .label { font-size: 12px; color: #94a3b8; text-transform: uppercase; }
    .card .val { font-size: 24px; font-weight: 700; margin-top: 4px; color: #f8fafc; }
    section { background: #1e293b; border-radius: 10px; padding: 16px; border: 1px solid #334155; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; padding: 10px 8px; background: #020617; color: #f8fafc; }
    td { padding: 8px; border-bottom: 1px solid #334155; vertical-align: top; }
    .badge { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .badge.ok { background: #14532d; color: #bbf7d0; }
    .badge.bad { background: #7f1d1d; color: #fecaca; }
  </style>
</head>
<body>
  <header>
    <h1>FinMonitor Mobile E2E Report (Node.js / Appium)</h1>
    <p>Generated ${new Date().toISOString()}</p>
  </header>
  <main>
    <div class="cards">
      <div class="card"><div class="label">Total</div><div class="val">${total}</div></div>
      <div class="card"><div class="label">Passed</div><div class="val">${passed}</div></div>
      <div class="card"><div class="label">Failed</div><div class="val">${failed}</div></div>
      <div class="card"><div class="label">Pass Rate</div><div class="val">${passRate}%</div></div>
    </div>
    <section>
      <table>
        <thead><tr><th>ID</th><th>Category</th><th>Test Case</th><th>Status</th><th>Duration</th><th>Error</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    </section>
  </main>
</body>
</html>`;

  fs.writeFileSync(outputPath, html, "utf8");
}

module.exports = { generateHtmlReport };
