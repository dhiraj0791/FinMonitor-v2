"""Generate Backend API Excel (6 sheets), HTML, JSON summary, and Markdown from real pytest JUnit XML."""
from __future__ import annotations

import argparse
import html
import json
import math
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

REPO_ROOT = Path(__file__).resolve().parents[2]
INVENTORY_SCRIPT = REPO_ROOT / "e2e" / "security" / "endpoint_inventory.py"

NAVY = PatternFill("solid", fgColor="0F172A")
HDR_FILL = PatternFill("solid", fgColor="1E293B")
GREEN_FILL = PatternFill("solid", fgColor="D1FAE5")
RED_FILL = PatternFill("solid", fgColor="FEE2E2")
AMBER_FILL = PatternFill("solid", fgColor="FEF3C7")
ZEBRA_FILL = PatternFill("solid", fgColor="F8FAFC")
SUB_FILL = PatternFill("solid", fgColor="E2E8F0")

HDR_FONT = Font(bold=True, color="FFFFFF", size=11)
TITLE_FONT = Font(bold=True, color="FFFFFF", size=14)
GREEN_FONT = Font(bold=True, color="065F46")
RED_FONT = Font(bold=True, color="991B1B")
AMBER_FONT = Font(bold=True, color="92400E")
THIN = Side(style="thin", color="CBD5E1")
BORDER = Border(top=THIN, bottom=THIN, left=THIN, right=THIN)


def load_endpoints() -> list[dict[str, Any]]:
    try:
        env = dict(os.environ)
        env.setdefault("SECRET_KEY", "ci-endpoint-inventory-secret-key-min-32-bytes")
        out = subprocess.check_output([sys.executable, str(INVENTORY_SCRIPT), "--json"], text=True, env=env)
        return json.loads(out)
    except Exception:
        return []


def categorize_case(classname: str) -> str:
    parts = [p for p in (classname or "").split(".") if p and p != "tests"]
    if not parts:
        return "Backend Tests"
    name = parts[0]
    if name.startswith("test_"):
        name = name[5:]
    return name.replace("_", " ").title()


def parse_junit(junit_path: Path) -> list[dict[str, Any]]:
    tree = ET.parse(junit_path)
    root = tree.getroot()
    cases: list[dict[str, Any]] = []
    idx = 0
    for tc in root.iter("testcase"):
        idx += 1
        classname = tc.attrib.get("classname", "")
        name = tc.attrib.get("name", f"test_{idx}")
        dur_ms = max(1, round(float(tc.attrib.get("time", "0") or 0) * 1000))
        failure = tc.find("failure")
        error = tc.find("error")
        skipped = tc.find("skipped")
        if failure is not None:
            status = "FAILED"
            msg = failure.attrib.get("message", "") or "Assertion failed"
            trace = (failure.text or "").strip()
        elif error is not None:
            status = "FAILED"
            msg = error.attrib.get("message", "") or "Test error"
            trace = (error.text or "").strip()
        elif skipped is not None:
            status = "SKIPPED"
            msg = skipped.attrib.get("message", "") or "Skipped"
            trace = ""
        else:
            status = "PASSED"
            msg = "All assertions passed against FastAPI/DB"
            trace = ""
        cases.append(
            {
                "id": f"API-{idx:03d}",
                "category": categorize_case(classname),
                "classname": classname,
                "name": name,
                "status": status,
                "durationMs": dur_ms,
                "message": msg,
                "trace": trace,
            }
        )
    return cases


def percentile(sorted_vals: list[int], p: int) -> int:
    if not sorted_vals:
        return 0
    k = min(len(sorted_vals) - 1, max(0, math.ceil((p / 100) * len(sorted_vals)) - 1))
    return sorted_vals[k]


def compute_stats(cases: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(cases)
    passed = sum(1 for c in cases if c["status"] == "PASSED")
    failed = sum(1 for c in cases if c["status"] == "FAILED")
    skipped = sum(1 for c in cases if c["status"] == "SKIPPED")
    pass_rate = round((passed / total) * 100, 2) if total else 0.0
    total_ms = sum(c["durationMs"] for c in cases)

    cat_map: dict[str, dict[str, Any]] = {}
    for c in cases:
        cat = c["category"]
        entry = cat_map.setdefault(
            cat, {"category": cat, "total": 0, "passed": 0, "failed": 0, "skipped": 0, "totalMs": 0, "maxMs": 0}
        )
        entry["total"] += 1
        if c["status"] == "PASSED":
            entry["passed"] += 1
        elif c["status"] == "FAILED":
            entry["failed"] += 1
        else:
            entry["skipped"] += 1
        entry["totalMs"] += c["durationMs"]
        entry["maxMs"] = max(entry["maxMs"], c["durationMs"])

    categories = []
    for entry in cat_map.values():
        t = entry["total"]
        entry["passRate"] = round((entry["passed"] / t) * 100, 2) if t else 0.0
        entry["avgMs"] = round(entry["totalMs"] / t) if t else 0
        categories.append(entry)

    durs = sorted(c["durationMs"] for c in cases)
    perf = {
        "minMs": durs[0] if durs else 0,
        "avgMs": round(total_ms / total) if total else 0,
        "medianMs": percentile(durs, 50),
        "p90Ms": percentile(durs, 90),
        "p95Ms": percentile(durs, 95),
        "maxMs": durs[-1] if durs else 0,
    }
    return {
        "total": total,
        "passed": passed,
        "failed": failed,
        "skipped": skipped,
        "passRate": pass_rate,
        "totalDurationMs": total_ms,
        "categories": categories,
        "perf": perf,
    }


def style_banner(ws, title: str, subtitle: str, ncols: int) -> None:
    end_col = chr(64 + max(2, ncols))
    ws.merge_cells(f"A1:{end_col}1")
    ws["A1"] = title
    ws["A1"].font = TITLE_FONT
    ws["A1"].fill = NAVY
    ws["A1"].alignment = Alignment(vertical="center", horizontal="left", indent=1)
    ws.row_dimensions[1].height = 28

    ws.merge_cells(f"A2:{end_col}2")
    ws["A2"] = subtitle
    ws["A2"].fill = SUB_FILL
    ws["A2"].font = Font(italic=True, size=10, color="334155")
    ws["A2"].alignment = Alignment(vertical="center", horizontal="left", indent=1)
    ws.row_dimensions[2].height = 19


def style_hdr(ws, row_idx: int) -> None:
    ws.row_dimensions[row_idx].height = 24
    for cell in ws[row_idx]:
        cell.font = HDR_FONT
        cell.fill = HDR_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER


def auto_fit(ws, min_w: int = 12, max_w: int = 56) -> None:
    for idx, col in enumerate(ws.columns, 1):
        max_len = min_w
        letter = get_column_letter(idx)
        for cell in col:
            val = str(cell.value or "")
            max_len = max(max_len, len(val) + 3)
        ws.column_dimensions[letter].width = min(max_w, max_len)


def apply_status_style(cell, val: str) -> None:
    v = str(val).upper()
    if v in {"PASSED", "PASS", "YES", "DISCOVERED"}:
        cell.fill = GREEN_FILL
        cell.font = GREEN_FONT
    elif v in {"FAILED", "FAIL"}:
        cell.fill = RED_FILL
        cell.font = RED_FONT
    else:
        cell.fill = AMBER_FILL
        cell.font = AMBER_FONT


def write_excel(out_xlsx: Path, generated_at: str, stats: dict[str, Any], cases: list[dict[str, Any]], endpoints: list[dict[str, Any]]) -> None:
    wb = Workbook()
    verdict = "PASSED" if stats["failed"] == 0 and stats["total"] > 0 else "FAILED"
    sub = f"Generated: {generated_at} | Framework: pytest + FastAPI TestClient | Endpoints Discovered: {len(endpoints)}"

    # 1. Executive Summary
    s1 = wb.active
    s1.title = "Executive Summary"
    style_banner(s1, "FinMonitor Backend API Testing — Executive Summary", sub, 4)
    s1.append([])
    s1.append(["Metric / Attribute", "Value", "Benchmark", "Status"])
    style_hdr(s1, 4)
    rows = [
        ("Total Executed Tests", stats["total"], "> 0 executed", "PASS" if stats["total"] > 0 else "FAIL"),
        ("Passed Tests", stats["passed"], "100% expected", "PASS" if stats["passed"] == stats["total"] and stats["total"] > 0 else "FAIL"),
        ("Failed Tests", stats["failed"], "0 failures", "PASS" if stats["failed"] == 0 else "FAIL"),
        ("Skipped Tests", stats["skipped"], "0 skipped", "PASS" if stats["skipped"] == 0 else "WARN"),
        ("Pass Percentage", f"{stats['passRate']}%", "100%", verdict),
        ("Total Execution Time", f"{stats['totalDurationMs'] / 1000:.2f}s ({stats['totalDurationMs']} ms)", "Full pytest suite", "PASS"),
        ("API Endpoints Discovered", len(endpoints), "FastAPI router inspection", "DISCOVERED"),
        ("Overall Verdict", verdict, "Zero failures required", verdict),
    ]
    for r in rows:
        s1.append(list(r))
        apply_status_style(s1.cell(row=s1.max_row, column=4), r[3])
    s1.append([])
    s1.append(["Module / Suite", "Total", "Passed", "Failed", "Pass Rate %"])
    style_hdr(s1, s1.max_row)
    for c in stats["categories"]:
        s1.append([c["category"], c["total"], c["passed"], c["failed"], f"{c['passRate']}%"])
    auto_fit(s1)

    # 2. Endpoint Inventory
    s2 = wb.create_sheet("Endpoint Inventory")
    style_banner(s2, "FinMonitor Backend API — Endpoint Inventory", sub, 6)
    s2.append([])
    s2.append(["#", "Method", "Path", "Handler", "Auth Required", "Rate Limited"])
    style_hdr(s2, 4)
    for i, ep in enumerate(endpoints, 1):
        s2.append([
            i,
            ep.get("method", ""),
            ep.get("path", ""),
            ep.get("handler", ""),
            "YES" if ep.get("auth") else "PUBLIC",
            "YES" if ep.get("rate_limited") else "NO",
        ])
    auto_fit(s2)

    # 3. Detailed Test Cases
    s3 = wb.create_sheet("Detailed Test Cases")
    style_banner(s3, "FinMonitor Backend API — Detailed Test Cases", sub, 6)
    s3.append([])
    s3.append(["Test ID", "Module / Category", "Test Name", "Status", "Duration (ms)", "Result / Details"])
    style_hdr(s3, 4)
    s3.freeze_panes = "A5"
    for idx, c in enumerate(cases):
        s3.append([c["id"], c["category"], c["name"], c["status"], c["durationMs"], c["message"]])
        if idx % 2 == 1:
            for col_i in range(1, 7):
                s3.cell(row=s3.max_row, column=col_i).fill = ZEBRA_FILL
        apply_status_style(s3.cell(row=s3.max_row, column=4), c["status"])
    auto_fit(s3)

    # 4. Category Analysis
    s4 = wb.create_sheet("Category Analysis")
    style_banner(s4, "FinMonitor Backend API — Category Analysis", sub, 7)
    s4.append([])
    s4.append(["Module / Category", "Total", "Passed", "Failed", "Skipped", "Pass Rate %", "Total Duration (ms)"])
    style_hdr(s4, 4)
    for c in stats["categories"]:
        s4.append([c["category"], c["total"], c["passed"], c["failed"], c["skipped"], f"{c['passRate']}%", c["totalMs"]])
        apply_status_style(s4.cell(row=s4.max_row, column=6), "PASSED" if c["failed"] == 0 else "FAILED")
    auto_fit(s4)

    # 5. Failed Test Analysis
    s5 = wb.create_sheet("Failed Test Analysis")
    style_banner(s5, "FinMonitor Backend API — Failed Test Analysis", sub, 5)
    s5.append([])
    s5.append(["Test ID", "Category", "Test Name", "Failure Message", "Traceback"])
    style_hdr(s5, 4)
    fails = [c for c in cases if c["status"] == "FAILED"]
    if not fails:
        s5.append(["N/A", "All Suites", "0 Failed Tests", "All backend tests passed cleanly", "—"])
        apply_status_style(s5.cell(row=s5.max_row, column=4), "PASSED")
    else:
        for f in fails:
            s5.append([f["id"], f["category"], f["name"], f["message"], f["trace"]])
            apply_status_style(s5.cell(row=s5.max_row, column=4), "FAILED")
    auto_fit(s5)

    # 6. Performance Analysis
    s6 = wb.create_sheet("Performance Analysis")
    style_banner(s6, "FinMonitor Backend API — Latency & Execution Performance", sub, 5)
    s6.append([])
    s6.append(["Latency Metric", "Value (ms)", "Notes", "", ""])
    style_hdr(s6, 4)
    for lbl, val, note in [
        ("Minimum", stats["perf"]["minMs"], "Fastest unit/API check"),
        ("Average", stats["perf"]["avgMs"], "Mean duration per pytest case"),
        ("Median (p50)", stats["perf"]["medianMs"], "50th percentile"),
        ("p90", stats["perf"]["p90Ms"], "90th percentile"),
        ("p95", stats["perf"]["p95Ms"], "95th percentile"),
        ("Maximum", stats["perf"]["maxMs"], "Slowest integration/ML case"),
    ]:
        s6.append([lbl, val, note, "", ""])
    s6.append([])
    s6.append(["Rank", "Test ID", "Category", "Test Name", "Duration (ms)"])
    style_hdr(s6, s6.max_row)
    for rank, t in enumerate(sorted(cases, key=lambda x: x["durationMs"], reverse=True)[:20], 1):
        s6.append([rank, t["id"], t["category"], t["name"], t["durationMs"]])
    auto_fit(s6)

    wb.save(out_xlsx)


def write_html(
    out_html: Path,
    generated_at: str,
    stats: dict[str, Any],
    cases: list[dict[str, Any]],
    endpoints: list[dict[str, Any]],
    title: str = "FinMonitor Backend API Test Report",
    excel_name: str = "backend-api-report.xlsx",
) -> None:
    verdict = "PASSED" if stats["failed"] == 0 and stats["total"] > 0 else "FAILED"
    badge = "#10b981" if verdict == "PASSED" else "#ef4444"
    bars = "\n".join(
        f'<div class="bar-item"><div class="bar-top"><span>{html.escape(c["category"])}</span>'
        f'<span>{c["passed"]}/{c["total"]} ({c["passRate"]}%) &middot; {c["totalMs"]}ms</span></div>'
        f'<div class="track"><div class="fill" style="width:{c["passRate"]}%;background:{"#10b981" if c["failed"]==0 else "#ef4444"}"></div></div></div>'
        for c in stats["categories"]
    )
    rows = "\n".join(
        f'<tr data-status="{c["status"]}"><td><code>{c["id"]}</code></td><td>{html.escape(c["category"])}</td>'
        f'<td>{html.escape(c["name"])}</td><td><span class="pill pill-{c["status"].lower()}">{c["status"]}</span></td>'
        f'<td>{c["durationMs"]} ms</td><td>{html.escape(c["message"])}</td></tr>'
        for c in cases
    )
    doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)}</title>
<style>
:root{{--bg:#0b1220;--card:#111b2e;--border:#1e293b;--text:#e2e8f0;--muted:#94a3b8;--ok:#10b981;--err:#ef4444}}
*{{box-sizing:border-box}} body{{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}}
.wrap{{max-width:1280px;margin:0 auto}} .hero{{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:14px;margin-bottom:20px}}
h1{{margin:0;font-size:1.5rem}} .sub{{color:var(--muted);margin-top:6px;font-size:.9rem}}
.verdict{{padding:8px 16px;border-radius:999px;font-weight:700;color:#fff;background:{badge}}}
.kpis{{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:20px}}
.kpi{{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px}} .kpi .lbl{{color:var(--muted);font-size:.82rem}} .kpi .val{{font-size:1.5rem;font-weight:700;margin-top:4px}}
.panel{{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;margin-bottom:20px}}
.bar-item{{margin-bottom:10px}} .bar-top{{display:flex;justify-content:space-between;font-size:.88rem;margin-bottom:4px}}
.track{{height:9px;background:#1e293b;border-radius:999px;overflow:hidden}} .fill{{height:100%}}
table{{width:100%;border-collapse:collapse;font-size:.86rem}} th,td{{padding:9px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}}
th{{color:var(--muted)}} .pill{{padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700}}
.pill-passed{{background:rgba(16,185,129,.15);color:#34d399}} .pill-failed{{background:rgba(239,68,68,.15);color:#f87171}} .pill-skipped{{background:rgba(245,158,11,.15);color:#fbbf24}}
</style></head><body><div class="wrap">
<div class="hero"><div><h1>{html.escape(title)}</h1>
<div class="sub">{html.escape(generated_at)} &middot; {len(endpoints)} API Endpoints &middot; <a href="./{html.escape(excel_name)}" style="color:#60a5fa">Download Excel</a></div>
</div><div class="verdict">{verdict} ({stats["passRate"]}%)</div></div>
<div class="kpis">
<div class="kpi"><div class="lbl">Total Tests</div><div class="val">{stats["total"]}</div></div>
<div class="kpi"><div class="lbl">Passed</div><div class="val" style="color:var(--ok)">{stats["passed"]}</div></div>
<div class="kpi"><div class="lbl">Failed</div><div class="val" style="color:{"var(--err)" if stats["failed"] else "var(--ok)"}">{stats["failed"]}</div></div>
<div class="kpi"><div class="lbl">Skipped</div><div class="val">{stats["skipped"]}</div></div>
<div class="kpi"><div class="lbl">Endpoints</div><div class="val">{len(endpoints)}</div></div>
<div class="kpi"><div class="lbl">Duration</div><div class="val">{stats["totalDurationMs"]/1000:.2f}s</div></div>
</div>
<div class="panel"><h2>Module Coverage</h2>{bars}</div>
<div class="panel"><h2>Detailed Backend Tests ({stats["total"]})</h2>
<table><thead><tr><th>ID</th><th>Module</th><th>Test Name</th><th>Status</th><th>Duration</th><th>Details</th></tr></thead><tbody>{rows}</tbody></table>
</div></div></body></html>"""
    out_html.write_text(doc, encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--junit", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--suite", default="Unit Tests — API", help="Suite display name")
    ap.add_argument("--prefix", default="backend-api", help="Filename prefix for report outputs")
    ap.add_argument("--title", default="FinMonitor Backend API Testing", help="Report title")
    args = ap.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)
    cases = parse_junit(args.junit)
    endpoints = load_endpoints()
    stats = compute_stats(cases)
    generated_at = datetime.now(timezone.utc).isoformat()
    verdict = "PASSED" if stats["failed"] == 0 and stats["total"] > 0 else "FAILED"

    out_xlsx = args.out / f"{args.prefix}-report.xlsx"
    out_html = args.out / f"{args.prefix}-report.html"
    out_json = args.out / f"{args.prefix}-summary.json"
    out_md = args.out / f"{args.prefix}_summary.md"

    write_excel(out_xlsx, generated_at, stats, cases, endpoints)
    write_html(out_html, generated_at, stats, cases, endpoints, title=args.title, excel_name=out_xlsx.name)

    summary = {
        "suite": args.suite,
        "generatedAt": generated_at,
        "verdict": verdict,
        "total": stats["total"],
        "passed": stats["passed"],
        "failed": stats["failed"],
        "skipped": stats["skipped"],
        "passRate": stats["passRate"],
        "durationMs": stats["totalDurationMs"],
        "endpoints": len(endpoints),
        "perf": stats["perf"],
        "categories": stats["categories"],
        "excelFile": out_xlsx.name,
        "htmlFile": out_html.name,
    }
    out_json.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    md = [
        f"### {args.title}",
        f"- **Status:** {verdict} ({stats['passRate']}%)",
        f"- **Total:** {stats['total']} | **Passed:** {stats['passed']} | **Failed:** {stats['failed']} | **Skipped:** {stats['skipped']}",
        f"- **Endpoints Discovered:** {len(endpoints)} | **Suite Duration:** {stats['totalDurationMs']/1000:.2f}s",
        "",
        "| Module | Total | Passed | Failed | Pass Rate |",
        "|---|---:|---:|---:|---:|",
        *[f"| {c['category']} | {c['total']} | {c['passed']} | {c['failed']} | {c['passRate']}% |" for c in stats["categories"]],
    ]
    out_md.write_text("\n".join(md), encoding="utf-8")
    print(f"[{args.suite}] {out_xlsx} ({stats['passed']}/{stats['total']} passed, {len(endpoints)} endpoints)")
    return 0 if verdict == "PASSED" else 1


if __name__ == "__main__":
    raise SystemExit(main())
