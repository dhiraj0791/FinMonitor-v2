"""Build Central Report Dashboard under site/reports/ from collected CI artifacts."""
from __future__ import annotations

import argparse
import html
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def read_json(path: Path) -> dict[str, Any] | None:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
    return None


def copy_glob(src_dir: Path, dst_dir: Path) -> list[str]:
    copied: list[str] = []
    if not src_dir.exists():
        return copied
    dst_dir.mkdir(parents=True, exist_ok=True)
    for item in src_dir.rglob("*"):
        if item.is_file() and item.suffix.lower() in {".xlsx", ".html", ".json", ".md"}:
            rel = item.relative_to(src_dir)
            target = dst_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)
            copied.append(str(rel).replace("\\", "/"))
    return copied


def render_dashboard_html(
    build_meta: dict[str, Any],
    suites: list[dict[str, Any]],
    history: list[dict[str, Any]],
    prefix_up: str = "..",
) -> str:
    all_passed = all(s.get("verdict") == "PASSED" for s in suites if s.get("present"))
    has_missing = any(not s.get("present") for s in suites)
    overall = "PASSED" if (all_passed and not has_missing) else ("PARTIAL" if has_missing else "FAILED")
    badge_bg = "#10b981" if overall == "PASSED" else ("#f59e0b" if overall == "PARTIAL" else "#ef4444")

    total_tests = sum(int(s.get("total", 0) or 0) for s in suites)
    total_passed = sum(int(s.get("passed", 0) or 0) for s in suites)
    total_failed = sum(int(s.get("failed", 0) or 0) for s in suites)

    cards_html = []
    for s in suites:
        verdict = s.get("verdict", "MISSING")
        c_bg = "#10b981" if verdict == "PASSED" else ("#ef4444" if verdict == "FAILED" else "#64748b")
        excel_link = f'<a class="btn-dl" href="{html.escape(s["excelHref"])}">Download Excel</a>' if s.get("excelHref") else ""
        html_link = f'<a class="btn-view" href="{html.escape(s["htmlHref"])}">Open HTML Report</a>' if s.get("htmlHref") else ""
        cards_html.append(
            f"""<div class="card">
              <div class="card-head">
                <h3>{html.escape(s["title"])}</h3>
                <span class="badge" style="background:{c_bg}">{html.escape(verdict)}</span>
              </div>
              <p class="metric">{html.escape(s["headline"])}</p>
              <p class="detail">{html.escape(s["detail"])}</p>
              <div class="actions">{html_link}{excel_link}</div>
            </div>"""
        )

    hist_rows = "\n".join(
        f"""<tr>
          <td><strong>#{html.escape(str(h.get("runNumber", "")))}</strong></td>
          <td><code>{html.escape(str(h.get("sha", ""))[:7])}</code></td>
          <td>{html.escape(str(h.get("timestamp", ""))[:19].replace("T", " "))}</td>
          <td><span class="pill pill-{str(h.get("overall", "FAILED")).lower()}">{html.escape(str(h.get("overall", "")))}</span></td>
          <td>{h.get("totalPassed", 0)} / {h.get("totalTests", 0)}</td>
          <td>{html.escape(str(h.get("rps", "—")))} req/s</td>
          <td>{html.escape(str(h.get("securityCritical", "—")))} critical</td>
          <td>{f'<a href="{html.escape(str(h.get("runUrl")))}" target="_blank" rel="noopener">Workflow Run</a>' if h.get("runUrl") else "—"}</td>
        </tr>"""
        for h in history
    )

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>FinMonitor QA &amp; CI/CD Report Dashboard</title>
<style>
  :root{{--bg:#090f1d;--card:#111a2e;--border:#1e293b;--text:#f1f5f9;--muted:#94a3b8;--accent:#3b82f6}}
  *{{box-sizing:border-box}} body{{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}}
  .wrap{{max-width:1280px;margin:0 auto}}
  .top{{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:16px;margin-bottom:20px}}
  h1{{margin:0;font-size:1.6rem}} .meta{{color:var(--muted);font-size:.9rem;margin-top:6px}}
  .nav-links{{display:flex;gap:10px;align-items:center;flex-wrap:wrap}}
  .app-link{{padding:8px 14px;border-radius:10px;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:600;font-size:.9rem}}
  .overall{{padding:8px 16px;border-radius:999px;font-weight:700;color:#fff;background:{badge_bg}}}
  .kpis{{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:22px}}
  .kpi{{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px}}
  .kpi .lbl{{color:var(--muted);font-size:.82rem}} .kpi .val{{font-size:1.6rem;font-weight:700;margin-top:4px}}
  .grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px;margin-bottom:24px}}
  .card{{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:10px}}
  .card-head{{display:flex;justify-content:space-between;align-items:center;gap:10px}}
  .card-head h3{{margin:0;font-size:1.08rem}} .badge{{padding:3px 10px;border-radius:999px;font-size:.75rem;font-weight:700;color:#fff}}
  .metric{{margin:0;font-size:1.25rem;font-weight:700}} .detail{{margin:0;color:var(--muted);font-size:.88rem}}
  .actions{{margin-top:auto;display:flex;gap:8px;flex-wrap:wrap;padding-top:8px}}
  .btn-view,.btn-dl{{padding:7px 12px;border-radius:8px;text-decoration:none;font-size:.82rem;font-weight:600}}
  .btn-view{{background:#2563eb;color:#fff}} .btn-dl{{background:#1e293b;color:#e2e8f0;border:1px solid #334155}}
  .panel{{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:20px;margin-bottom:20px}}
  .panel h2{{margin:0 0 14px;font-size:1.15rem}}
  table{{width:100%;border-collapse:collapse;font-size:.88rem}} th,td{{padding:10px;border-bottom:1px solid var(--border);text-align:left}}
  th{{color:var(--muted)}} a{{color:#60a5fa}}
  .pill{{padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700}}
  .pill-passed{{background:rgba(16,185,129,.15);color:#34d399}} .pill-failed{{background:rgba(239,68,68,.15);color:#f87171}} .pill-partial{{background:rgba(245,158,11,.15);color:#fbbf24}}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <h1>FinMonitor Central QA &amp; CI/CD Report Dashboard</h1>
      <div class="meta">Build #{html.escape(str(build_meta["runNumber"]))} &middot; Commit <code>{html.escape(str(build_meta["sha"])[:7])}</code> &middot; Branch <code>{html.escape(str(build_meta["branch"]))}</code> &middot; {html.escape(str(build_meta["timestamp"]))}</div>
    </div>
    <div class="nav-links">
      <a class="app-link" href="{html.escape(prefix_up)}/">Open FinMonitor Web App &rarr;</a>
      <span class="overall">{overall}</span>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="lbl">Automated Test Assertions</div><div class="val">{total_tests}</div></div>
    <div class="kpi"><div class="lbl">Passed</div><div class="val" style="color:#34d399">{total_passed}</div></div>
    <div class="kpi"><div class="lbl">Failed</div><div class="val" style="color:{"#f87171" if total_failed else "#34d399"}">{total_failed}</div></div>
    <div class="kpi"><div class="lbl">Active Pipeline Gates</div><div class="val">6 Workflows</div></div>
  </div>

  <div class="grid">
    {"".join(cards_html)}
  </div>

  <div class="panel">
    <h2>Historical Test Builds (Last {len(history)})</h2>
    <table>
      <thead><tr><th>Build</th><th>Commit</th><th>Timestamp (UTC)</th><th>Overall Status</th><th>Tests Passed</th><th>k6 Throughput</th><th>Security Gate</th><th>GitHub Actions</th></tr></thead>
      <tbody>{hist_rows}</tbody>
    </table>
  </div>
</div>
</body>
</html>"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--artifacts", required=True, type=Path, help="Folder containing downloaded artifacts")
    ap.add_argument("--out", required=True, type=Path, help="Output site/reports directory")
    ap.add_argument("--history-url", default="", help="Optional URL to prior history.json on GitHub Pages")
    args = ap.parse_args()

    art = args.artifacts
    out = args.out
    out.mkdir(parents=True, exist_ok=True)

    # Copy downloaded suite report folders cleanly
    copy_glob(art / "selenium-report", out / "selenium")
    copy_glob(art / "appium-report", out / "appium")
    copy_glob(art / "backend-api-report", out / "backend")
    copy_glob(art / "security-report", out / "security")
    copy_glob(art / "load-test-report", out / "load")

    sel = read_json(out / "selenium" / "selenium-summary.json")
    app = read_json(out / "appium" / "appium-summary.json")
    bak = read_json(out / "backend" / "backend-api-summary.json")
    sec = read_json(out / "security" / "security-summary.json")
    lod = read_json(out / "load" / "load-summary.json")

    def suite_card(title: str, data: dict[str, Any] | None, folder: str, default_excel: str, default_html: str) -> dict[str, Any]:
        if not data:
            return {
                "title": title,
                "present": False,
                "verdict": "MISSING",
                "total": 0,
                "passed": 0,
                "failed": 0,
                "headline": "Artifact unavailable",
                "detail": "No summary JSON found for this commit.",
                "excelHref": "",
                "htmlHref": "",
            }
        excel_file = data.get("excelFile", default_excel)
        html_file = data.get("htmlFile", default_html)
        total = int(data.get("total", 0) or 0)
        passed = int(data.get("passed", 0) or 0)
        failed = int(data.get("failed", 0) or 0)
        verdict = data.get("verdict", "FAILED")

        if title == "Security Testing":
            headline = f"{data.get('critical', 0)} Critical / {data.get('high', 0)} High"
            detail = f"Medium: {data.get('medium', 0)} | Low: {data.get('low', 0)} | Endpoints: {data.get('endpointsAudited', 0)}"
        elif title == "API Load Testing (k6)":
            headline = f"{data.get('rps', 0)} req/s | p95 {data.get('p95Ms', 0)} ms"
            detail = f"{data.get('totalRequests', 0)} total reqs | Success {data.get('successPct', 0)}% | Failed {data.get('failedPct', 0)}%"
        else:
            headline = f"{passed}/{total} Passed ({data.get('passRate', 0)}%)"
            detail = f"Failed: {failed} | Duration: {(int(data.get('durationMs', 0) or 0) / 1000):.2f}s"

        return {
            "title": title,
            "present": True,
            "verdict": verdict,
            "total": total,
            "passed": passed,
            "failed": failed,
            "headline": headline,
            "detail": detail,
            "excelHref": f"./{folder}/{excel_file}" if (out / folder / excel_file).exists() else "",
            "htmlHref": f"./{folder}/{html_file}" if (out / folder / html_file).exists() else "",
        }

    suites = [
        suite_card("Web Selenium E2E", sel, "selenium", "selenium-report.xlsx", "selenium-report.html"),
        suite_card("Android Appium E2E", app, "appium", "appium-report.xlsx", "appium-report.html"),
        suite_card("Backend API Tests", bak, "backend", "backend-api-report.xlsx", "backend-api-report.html"),
        suite_card("Security Testing", sec, "security", "security-report.xlsx", "security-report.html"),
        suite_card("API Load Testing (k6)", lod, "load", "load-test-report.xlsx", "load-test-report.html"),
    ]

    ts = datetime.now(timezone.utc).isoformat()
    run_number = os.environ.get("GITHUB_RUN_NUMBER", "local")
    sha = os.environ.get("GITHUB_SHA", "local")
    branch = os.environ.get("GITHUB_REF_NAME", "main")
    repo = os.environ.get("GITHUB_REPOSITORY", "dhiraj0791/FinMonitor-v2")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}" if run_id else ""

    build_meta = {"runNumber": run_number, "sha": sha, "branch": branch, "timestamp": ts, "runUrl": run_url}

    prior_history: list[dict[str, Any]] = []
    if args.history_url:
        try:
            import urllib.request
            with urllib.request.urlopen(args.history_url, timeout=8) as resp:
                if resp.status == 200:
                    loaded = json.loads(resp.read().decode("utf-8"))
                    if isinstance(loaded, list):
                        prior_history = loaded
        except Exception:
            pass

    all_passed = all(s["verdict"] == "PASSED" for s in suites if s["present"])
    has_missing = any(not s["present"] for s in suites)
    overall = "PASSED" if (all_passed and not has_missing) else ("PARTIAL" if has_missing else "FAILED")

    current_entry = {
        "runNumber": run_number,
        "sha": sha,
        "timestamp": ts,
        "overall": overall,
        "totalTests": sum(s["total"] for s in suites),
        "totalPassed": sum(s["passed"] for s in suites),
        "rps": lod.get("rps", "—") if lod else "—",
        "securityCritical": sec.get("critical", "—") if sec else "—",
        "runUrl": run_url,
    }

    history = [current_entry, *[h for h in prior_history if str(h.get("runNumber")) != str(run_number)]][:25]
    (out / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")

    root_html = render_dashboard_html(build_meta, suites, history, prefix_up="..")
    (out / "index.html").write_text(root_html, encoding="utf-8")

    # Also mirror into reports/latest/ and reports/history/build-<run>/
    latest_dir = out / "latest"
    latest_dir.mkdir(parents=True, exist_ok=True)
    for folder in ("selenium", "appium", "backend", "security", "load"):
        if (out / folder).exists():
            copy_glob(out / folder, latest_dir / folder)
    (latest_dir / "index.html").write_text(render_dashboard_html(build_meta, suites, history, prefix_up="../.."), encoding="utf-8")

    hist_dir = out / "history" / f"build-{run_number}"
    hist_dir.mkdir(parents=True, exist_ok=True)
    for folder in ("selenium", "appium", "backend", "security", "load"):
        if (out / folder).exists():
            copy_glob(out / folder, hist_dir / folder)
    (hist_dir / "index.html").write_text(render_dashboard_html(build_meta, suites, history, prefix_up="../../.."), encoding="utf-8")

    print(f"[Dashboard] Built Central Report Dashboard at {out / 'index.html'} (Overall={overall})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
