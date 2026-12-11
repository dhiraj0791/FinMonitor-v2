"""Build Master QA & CI/CD Excel + HTML Report Dashboard from collected workflow artifacts."""
from __future__ import annotations

import argparse
import html
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
except ImportError:  # pragma: no cover - optional fallback in lightweight envs
    Workbook = None  # type: ignore[assignment]


E2E_SPECS = [
    ("selenium", "selenium-report", "Selenium — Website Tests (300)", "selenium-summary.json", "selenium-report.xlsx", "selenium-report.html"),
    ("appium", "appium-report", "Appium — Android Tests (300)", "appium-summary.json", "appium-report.xlsx", "appium-report.html"),
    ("api-unit", "api-unit-report", "Unit Tests — API (300)", "api-unit-summary.json", "api-unit-report.xlsx", "api-unit-report.html"),
    ("validation", "validation-report", "Validation Tests (300)", "validation-summary.json", "validation-report.xlsx", "validation-report.html"),
    ("deployment", "deployment-report", "Deployment Status (300)", "deployment-summary.json", "deployment-report.xlsx", "deployment-report.html"),
    ("load", "load-test-report", "Load Testing — Performance (300)", "load-summary.json", "load-test-report.xlsx", "load-test-report.html"),
]

DEPLOY_SPECS = [
    ("selenium", "selenium-report", "Selenium Web Tests (300)", "selenium-summary.json", "selenium-report.xlsx", "selenium-report.html"),
    ("appium", "appium-report", "Appium Mobile Tests (300)", "appium-summary.json", "appium-report.xlsx", "appium-report.html"),
    ("load", "load-test-report", "Load Tests (k6 100 VUs + 300 SLA)", "load-summary.json", "load-test-report.xlsx", "load-test-report.html"),
    ("security", "security-report", "DAST Security Tests", "security-summary.json", "security-report.xlsx", "security-report.html"),
]

OPTIONAL_DEPLOY_SPECS = [
    ("bundle-build", "bundle-build-report", "Frontend Build & Mobile Tests", "bundle-build-summary.json", "bundle-build-report.xlsx", "bundle-build-report.html"),
]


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


def build_suite_card(
    out: Path,
    folder: str,
    title: str,
    summary_file: str,
    default_excel: str,
    default_html: str,
) -> dict[str, Any]:
    data = read_json(out / folder / summary_file)
    if not data:
        return {
            "folder": folder,
            "title": title,
            "present": False,
            "verdict": "MISSING",
            "total": 0,
            "passed": 0,
            "failed": 0,
            "passRate": 0.0,
            "durationSec": 0.0,
            "headline": "Artifact unavailable",
            "detail": f"No {summary_file} found.",
            "excelHref": "",
            "htmlHref": "",
            "raw": {},
        }

    excel_file = str(data.get("excelFile", "") or default_excel)
    html_file = str(data.get("htmlFile", "") or default_html)
    total = int(data.get("total", 0) or 0)
    passed = int(data.get("passed", 0) or 0)
    failed = int(data.get("failed", 0) or 0)
    verdict = str(data.get("verdict", "FAILED"))
    duration_sec = round(float(data.get("durationMs", 0) or 0) / 1000.0, 2)
    pass_rate = float(data.get("passRate", round((passed / total) * 100.0, 2) if total else (100.0 if verdict == "PASSED" else 0.0)))

    if folder == "security":
        headline = f"{data.get('critical', 0)} Critical / {data.get('high', 0)} High"
        detail = f"Medium: {data.get('medium', 0)} | Low: {data.get('low', 0)} | Endpoints: {data.get('endpointsAudited', 0)}"
    elif folder == "load" and total > 0:
        headline = f"{passed}/{total} Passed ({pass_rate}%)"
        detail = f"k6: {data.get('rps', 0)} req/s | p95 {data.get('p95Ms', 0)} ms | {data.get('totalRequests', 0)} reqs | Failed {data.get('failedPct', 0)}%"
    elif folder == "load":
        headline = f"{data.get('rps', 0)} req/s | p95 {data.get('p95Ms', 0)} ms"
        detail = f"{data.get('totalRequests', 0)} reqs | Success {data.get('successPct', 0)}% | Failed {data.get('failedPct', 0)}%"
    else:
        headline = f"{passed}/{total} Passed ({pass_rate}%)"
        detail = f"Failed: {failed} | Duration: {duration_sec:.2f}s"

    return {
        "folder": folder,
        "title": title,
        "present": True,
        "verdict": verdict,
        "total": total,
        "passed": passed,
        "failed": failed,
        "passRate": pass_rate,
        "durationSec": duration_sec,
        "headline": headline,
        "detail": detail,
        "excelHref": f"./{folder}/{excel_file}" if excel_file and (out / folder / excel_file).exists() else "",
        "htmlHref": f"./{folder}/{html_file}" if html_file and (out / folder / html_file).exists() else "",
        "raw": data,
    }


def write_master_excel(
    xlsx_path: Path,
    build_meta: dict[str, Any],
    overall: str,
    suites: list[dict[str, Any]],
    total_tests: int,
    total_passed: int,
    total_failed: int,
    load_data: dict[str, Any] | None,
    sec_data: dict[str, Any] | None,
) -> None:
    if Workbook is None:
        return

    wb = Workbook()
    navy = PatternFill("solid", fgColor="0F172A")
    hdr = PatternFill("solid", fgColor="1E293B")
    green = PatternFill("solid", fgColor="D1FAE5")
    red = PatternFill("solid", fgColor="FEE2E2")
    amber = PatternFill("solid", fgColor="FEF3C7")
    green_f = Font(bold=True, color="065F46")
    red_f = Font(bold=True, color="991B1B")
    amber_f = Font(bold=True, color="92400E")

    s1 = wb.active
    s1.title = "Master Summary"
    s1.merge_cells("A1:C1")
    s1["A1"] = f"FinMonitor Master QA Report ({overall})"
    s1["A1"].font = Font(bold=True, size=14, color="FFFFFF")
    s1["A1"].fill = navy
    s1["A1"].alignment = Alignment(vertical="center", indent=1)
    s1.row_dimensions[1].height = 28

    s1.append(["Metric", "Value", "Notes"])
    for c in s1[2]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr

    overall_rate = round((total_passed / total_tests) * 100.0, 2) if total_tests else 0.0
    rows = [
        ("Overall Verdict", overall, f"Mode: {build_meta.get('mode', '')}"),
        ("Build / Run #", str(build_meta.get("runNumber", "")), f"Branch: {build_meta.get('branch', '')}"),
        ("Commit SHA", str(build_meta.get("sha", ""))[:12], str(build_meta.get("timestamp", ""))),
        ("Total Automated Tests", total_tests, f"{len([s for s in suites if s['present']])} reporting suites"),
        ("Passed Assertions", total_passed, f"Pass rate: {overall_rate}%"),
        ("Failed Assertions", total_failed, "Zero tolerance policy"),
        ("k6 Throughput (RPS)", str(load_data.get("rps", "N/A")) if load_data else "N/A", f"p95: {load_data.get('p95Ms', 'N/A')} ms" if load_data else ""),
        ("Security Critical Findings", str(sec_data.get("critical", "N/A")) if sec_data else "N/A", f"High: {sec_data.get('high', 'N/A')}" if sec_data else ""),
    ]
    for k, v, n in rows:
        s1.append([k, v, n])

    s2 = wb.create_sheet("Suite Rollup")
    s2.append(["Suite", "Verdict", "Total", "Passed", "Failed", "Pass Rate %", "Duration (s)", "Summary", "Detail"])
    for c in s2[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr
    for s in suites:
        s2.append([
            s["title"],
            s["verdict"],
            s["total"],
            s["passed"],
            s["failed"],
            s["passRate"],
            s["durationSec"],
            s["headline"],
            s["detail"],
        ])
        cell = s2.cell(row=s2.max_row, column=2)
        if s["verdict"] == "PASSED":
            cell.fill = green
            cell.font = green_f
        elif s["verdict"] == "FAILED":
            cell.fill = red
            cell.font = red_f
        else:
            cell.fill = amber
            cell.font = amber_f

    for ws in wb.worksheets:
        for idx, col in enumerate(ws.columns, 1):
            w = max(14, *(len(str(c.value or "")) + 3 for c in col))
            ws.column_dimensions[get_column_letter(idx)].width = min(56, w)

    wb.save(xlsx_path)


def render_dashboard_html(
    build_meta: dict[str, Any],
    suites: list[dict[str, Any]],
    history: list[dict[str, Any]],
    overall: str,
    prefix_up: str = "..",
) -> str:
    badge_bg = "#10b981" if overall == "PASSED" else ("#f59e0b" if overall == "PARTIAL" else "#ef4444")

    total_tests = sum(int(s.get("total", 0) or 0) for s in suites)
    total_passed = sum(int(s.get("passed", 0) or 0) for s in suites)
    total_failed = sum(int(s.get("failed", 0) or 0) for s in suites)
    active_count = len(suites)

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
          <td><span class="pill pill-{html.escape(str(h.get("overall", "FAILED")).lower())}">{html.escape(str(h.get("overall", "")))}</span></td>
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
<title>FinMonitor Central QA &amp; CI/CD Report Dashboard</title>
<style>
  :root{{--bg:#090f1d;--card:#111a2e;--border:#1e293b;--text:#f1f5f9;--muted:#94a3b8;--accent:#3b82f6}}
  *{{box-sizing:border-box}} body{{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}}
  .wrap{{max-width:1280px;margin:0 auto}}
  .top{{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:16px;margin-bottom:20px}}
  h1{{margin:0;font-size:1.6rem}} .meta{{color:var(--muted);font-size:.9rem;margin-top:6px}}
  .nav-links{{display:flex;gap:10px;align-items:center;flex-wrap:wrap}}
  .app-link,.master-dl{{padding:8px 14px;border-radius:10px;color:#fff;text-decoration:none;font-weight:600;font-size:.9rem}}
  .app-link{{background:#1d4ed8}} .master-dl{{background:#0f766e}}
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
      <a class="master-dl" href="./master-qa-report.xlsx">Master Excel Report</a>
      <a class="app-link" href="{html.escape(prefix_up)}/">Open FinMonitor Web App &rarr;</a>
      <span class="overall">{overall}</span>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="lbl">Automated Test Assertions</div><div class="val">{total_tests}</div></div>
    <div class="kpi"><div class="lbl">Passed</div><div class="val" style="color:#34d399">{total_passed}</div></div>
    <div class="kpi"><div class="lbl">Failed</div><div class="val" style="color:{"#f87171" if total_failed else "#34d399"}">{total_failed}</div></div>
    <div class="kpi"><div class="lbl">Active Pipeline Suites</div><div class="val">{active_count} Suites</div></div>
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
    ap.add_argument("--mode", default="auto", choices=["auto", "e2e", "deploy"], help="Suite set to expect and validate")
    args = ap.parse_args()

    art = args.artifacts
    out = args.out
    out.mkdir(parents=True, exist_ok=True)

    mode = args.mode
    if mode == "auto":
        e2e_markers = ("api-unit-report", "validation-report", "deployment-report")
        mode = "e2e" if any((art / m).exists() for m in e2e_markers) else "deploy"

    specs = list(E2E_SPECS) if mode == "e2e" else list(DEPLOY_SPECS)
    if mode == "deploy":
        for opt in OPTIONAL_DEPLOY_SPECS:
            if (art / opt[1]).exists():
                specs.append(opt)
        # In deploy mode, also grab security-report if present inside validation-report or security-report
        copy_glob(art / "security-report", out / "security")

    for folder, src_name, *_ in specs:
        copy_glob(art / src_name, out / folder)

    # Also copy auxiliary security files if validation-report carried them in e2e mode
    if mode == "e2e" and (art / "validation-report" / "security-summary.json").exists():
        copy_glob(art / "validation-report", out / "security")

    suites = [
        build_suite_card(out, folder, title, sum_file, def_xl, def_html)
        for folder, _src, title, sum_file, def_xl, def_html in specs
    ]

    ts = datetime.now(timezone.utc).isoformat()
    run_number = os.environ.get("GITHUB_RUN_NUMBER", "local")
    sha = os.environ.get("GITHUB_SHA", "local")
    branch = os.environ.get("GITHUB_REF_NAME", "main")
    repo = os.environ.get("GITHUB_REPOSITORY", "dhiraj0791/FinMonitor-v2")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}" if run_id else ""

    build_meta = {"mode": mode, "runNumber": run_number, "sha": sha, "branch": branch, "timestamp": ts, "runUrl": run_url}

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

    total_tests = sum(s["total"] for s in suites)
    total_passed = sum(s["passed"] for s in suites)
    total_failed = sum(s["failed"] for s in suites)
    load_data = next((s["raw"] for s in suites if s["folder"] == "load" and s["present"]), None)
    sec_data = read_json(out / "security" / "security-summary.json")

    current_entry = {
        "runNumber": run_number,
        "sha": sha,
        "timestamp": ts,
        "overall": overall,
        "totalTests": total_tests,
        "totalPassed": total_passed,
        "rps": load_data.get("rps", "—") if load_data else "—",
        "securityCritical": sec_data.get("critical", "—") if sec_data else "—",
        "runUrl": run_url,
    }

    history = [current_entry, *[h for h in prior_history if str(h.get("runNumber")) != str(run_number)]][:25]
    (out / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")

    write_master_excel(out / "master-qa-report.xlsx", build_meta, overall, suites, total_tests, total_passed, total_failed, load_data, sec_data)

    root_html = render_dashboard_html(build_meta, suites, history, overall, prefix_up="..")
    (out / "index.html").write_text(root_html, encoding="utf-8")

    # Mirror into reports/latest/ and reports/history/build-<run>/
    folders_to_mirror = tuple(s["folder"] for s in suites)
    for mirror_dir, up in ((out / "latest", "../.."), (out / "history" / f"build-{run_number}", "../../..")):
        mirror_dir.mkdir(parents=True, exist_ok=True)
        for folder in folders_to_mirror:
            if (out / folder).exists():
                copy_glob(out / folder, mirror_dir / folder)
        if (out / "master-qa-report.xlsx").exists():
            shutil.copy2(out / "master-qa-report.xlsx", mirror_dir / "master-qa-report.xlsx")
        (mirror_dir / "index.html").write_text(render_dashboard_html(build_meta, suites, history, overall, prefix_up=up), encoding="utf-8")

    md_lines = [
        f"## FinMonitor Master QA Report ({mode.upper()}) — **{overall}**",
        "",
        f"- **Total Executed Tests:** {total_passed} / {total_tests} passed ({total_failed} failed)",
        "",
        "| Suite | Verdict | Passed | Total | Pass Rate | Details |",
        "|---|---|---:|---:|---:|---|",
        *[f"| {s['title']} | **{s['verdict']}** | {s['passed']} | {s['total']} | {s['passRate']}% | {s['headline']} — {s['detail']} |" for s in suites],
    ]
    (out / "master_summary.md").write_text("\n".join(md_lines), encoding="utf-8")

    print(f"[Dashboard:{mode}] Built {out / 'index.html'} (Overall={overall}, Passed={total_passed}/{total_tests})")
    return 0 if overall == "PASSED" else 1


if __name__ == "__main__":
    raise SystemExit(main())
