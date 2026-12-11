"""Defensive Grafana k6 JSON parser generating Excel, JSON, HTML and Markdown load reports."""
from __future__ import annotations

import html
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
REPORTS = ROOT / "reports"

NAVY = PatternFill("solid", fgColor="0F172A")
HDR = PatternFill("solid", fgColor="1E293B")
GREEN = PatternFill("solid", fgColor="D1FAE5")
RED = PatternFill("solid", fgColor="FEE2E2")
GREEN_F = Font(bold=True, color="065F46")
RED_F = Font(bold=True, color="991B1B")


def metric_val(metrics: dict[str, Any], name: str, key: str, default: float = 0.0) -> float:
    m = metrics.get(name) or {}
    if isinstance(m.get("values"), dict) and key in m["values"]:
        return float(m["values"][key])
    if key in m:
        return float(m[key])
    return float(default)


def metric_thresholds_ok(metrics: dict[str, Any]) -> list[tuple[str, str, bool]]:
    checks: list[tuple[str, str, bool]] = []
    for metric_name, m in metrics.items():
        th = m.get("thresholds")
        if isinstance(th, dict):
            for expr, info in th.items():
                # In handleSummary data: info == {"ok": True/False}.
                # In k6 --summary-export: info is boolean threshold_failed (False = threshold passed, True = violated).
                ok = bool(info.get("ok")) if isinstance(info, dict) else (not bool(info))
                checks.append((metric_name, expr, ok))
    return checks


def write_excel(
    xlsx_path: Path,
    timestamp: str,
    verdict: str,
    metrics_rows: list[tuple[str, str, str, str]],
    threshold_rows: list[tuple[str, str, str]],
) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Load Test Summary"
    ws.merge_cells("A1:D1")
    ws["A1"] = f"FinMonitor API Load Test Report ({verdict})"
    ws["A1"].font = Font(bold=True, size=14, color="FFFFFF")
    ws["A1"].fill = NAVY
    ws["A1"].alignment = Alignment(vertical="center", indent=1)
    ws.row_dimensions[1].height = 28

    ws.append(["Generated UTC", timestamp, "Engine", "Grafana k6 (100 VUs / 1m)"])
    ws.append([])
    ws.append(["Metric", "Measured Value", "Threshold / Target", "Status"])
    for cell in ws[4]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = HDR
        cell.alignment = Alignment(horizontal="center")

    for name, val, target, st in metrics_rows:
        ws.append([name, val, target, st])
        c = ws.cell(row=ws.max_row, column=4)
        c.fill = GREEN if st == "PASS" else RED
        c.font = GREEN_F if st == "PASS" else RED_F

    s2 = wb.create_sheet("Threshold Verification")
    s2.append(["Metric", "Threshold Expression", "Outcome"])
    for cell in s2[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = HDR
    for m_name, expr, ok in threshold_rows:
        st = "PASS" if ok else "FAIL"
        s2.append([m_name, expr, st])
        c = s2.cell(row=s2.max_row, column=3)
        c.fill = GREEN if ok else RED
        c.font = GREEN_F if ok else RED_F

    for sheet in (ws, s2):
        for idx, col in enumerate(sheet.columns, 1):
            w = max(14, *(len(str(c.value or "")) + 3 for c in col))
            sheet.column_dimensions[get_column_letter(idx)].width = min(48, w)

    wb.save(xlsx_path)


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: parse_k6_summary.py <k6_summary.json>")
        return 1

    src = Path(sys.argv[1])
    data = json.loads(src.read_text(encoding="utf-8"))
    metrics = data.get("metrics") or {}

    total_reqs = int(round(metric_val(metrics, "http_reqs", "count")))
    rps = metric_val(metrics, "http_reqs", "rate")
    avg_ms = metric_val(metrics, "http_req_duration", "avg")
    min_ms = metric_val(metrics, "http_req_duration", "min")
    max_ms = metric_val(metrics, "http_req_duration", "max")
    med_ms = metric_val(metrics, "http_req_duration", "med")
    p90_ms = metric_val(metrics, "http_req_duration", "p(90)")
    p95_ms = metric_val(metrics, "http_req_duration", "p(95)")

    fail_rate = metric_val(metrics, "http_req_failed", "rate")
    if fail_rate == 0.0 and "http_req_failed" in metrics:
        fail_rate = metric_val(metrics, "http_req_failed", "value", 0.0)
    failed_pct = fail_rate * 100.0
    success_pct = max(0.0, (1.0 - fail_rate) * 100.0)

    k6_thresholds = metric_thresholds_ok(metrics)
    thresholds_ok = all(ok for _, _, ok in k6_thresholds) if k6_thresholds else True
    p95_ok = p95_ms < 1500.0
    fail_ok = failed_pct < 5.0
    reqs_ok = total_reqs > 0
    verdict = "PASS" if (thresholds_ok and p95_ok and fail_ok and reqs_ok) else "FAIL"

    ts = datetime.now(timezone.utc).isoformat()
    REPORTS.mkdir(parents=True, exist_ok=True)
    raw_copy = REPORTS / "k6-summary.json"
    if src.resolve() != raw_copy.resolve():
        shutil.copyfile(src, raw_copy)

    metric_rows = [
        ("Requests per second (RPS)", f"{rps:.2f} req/s", "> 0 req/s", "PASS" if rps > 0 else "FAIL"),
        ("Total requests", str(total_reqs), "> 0", "PASS" if reqs_ok else "FAIL"),
        ("Average response time", f"{avg_ms:.2f} ms", "Informational", "PASS"),
        ("Minimum response time", f"{min_ms:.2f} ms", "Informational", "PASS"),
        ("Maximum response time", f"{max_ms:.2f} ms", "Informational", "PASS"),
        ("Median response time (p50)", f"{med_ms:.2f} ms", "Informational", "PASS"),
        ("p90 response time", f"{p90_ms:.2f} ms", "Informational", "PASS"),
        ("p95 response time", f"{p95_ms:.2f} ms", "< 1500.00 ms", "PASS" if p95_ok else "FAIL"),
        ("Failed request percentage", f"{failed_pct:.2f}%", "< 5.00%", "PASS" if fail_ok else "FAIL"),
        ("Successful request percentage", f"{success_pct:.2f}%", ">= 95.00%", "PASS" if fail_ok else "FAIL"),
    ]

    threshold_rows = k6_thresholds or [
        ("http_req_failed", "rate<0.05", fail_ok),
        ("http_req_duration", "p(95)<1500", p95_ok),
    ]

    xlsx_main = REPORTS / "load-test-report.xlsx"
    xlsx_compat = REPORTS / "k6_load_test_latest.xlsx"
    write_excel(xlsx_main, ts, verdict, metric_rows, threshold_rows)
    shutil.copyfile(xlsx_main, xlsx_compat)

    badge = "#10b981" if verdict == "PASS" else "#ef4444"
    m_rows_html = "\n".join(
        f'<tr><td>{html.escape(n)}</td><td><strong>{html.escape(v)}</strong></td><td>{html.escape(t)}</td>'
        f'<td><span class="pill pill-{s.lower()}">{s}</span></td></tr>'
        for n, v, t, s in metric_rows
    )
    t_rows_html = "\n".join(
        f'<tr><td>{html.escape(m)}</td><td><code>{html.escape(e)}</code></td>'
        f'<td><span class="pill pill-{"pass" if ok else "fail"}">{"PASS" if ok else "FAIL"}</span></td></tr>'
        for m, e, ok in threshold_rows
    )
    html_doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FinMonitor API Load &amp; Performance Report (k6)</title>
<style>
:root{{--bg:#0b1220;--card:#111b2e;--border:#1e293b;--text:#e2e8f0;--muted:#94a3b8}}
*{{box-sizing:border-box}} body{{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}}
.wrap{{max-width:1180px;margin:0 auto}} .hero{{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:14px;margin-bottom:20px}}
h1{{margin:0;font-size:1.5rem}} .sub{{color:var(--muted);margin-top:6px;font-size:.9rem}}
.verdict{{padding:8px 16px;border-radius:999px;font-weight:700;color:#fff;background:{badge}}}
.kpis{{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:20px}}
.kpi{{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px}} .kpi .lbl{{color:var(--muted);font-size:.82rem}} .kpi .val{{font-size:1.45rem;font-weight:700;margin-top:4px}}
.panel{{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;margin-bottom:20px}}
table{{width:100%;border-collapse:collapse;font-size:.9rem}} th,td{{padding:10px;border-bottom:1px solid var(--border);text-align:left}}
th{{color:var(--muted)}} .pill{{padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700}}
.pill-pass{{background:rgba(16,185,129,.15);color:#34d399}} .pill-fail{{background:rgba(239,68,68,.15);color:#f87171}}
</style></head><body><div class="wrap">
<div class="hero"><div><h1>FinMonitor API Load &amp; Performance Report (Grafana k6)</h1>
<div class="sub">{html.escape(ts)} &middot; {total_reqs} requests @ {rps:.2f} req/s &middot; <a href="./load-test-report.xlsx" style="color:#60a5fa">Download Excel</a></div>
</div><div class="verdict">{verdict}</div></div>
<div class="kpis">
<div class="kpi"><div class="lbl">Requests / sec (RPS)</div><div class="val">{rps:.2f}</div></div>
<div class="kpi"><div class="lbl">Total Requests</div><div class="val">{total_reqs}</div></div>
<div class="kpi"><div class="lbl">Avg Latency</div><div class="val">{avg_ms:.2f} ms</div></div>
<div class="kpi"><div class="lbl">p95 Latency</div><div class="val">{p95_ms:.2f} ms</div></div>
<div class="kpi"><div class="lbl">Success Rate</div><div class="val" style="color:#34d399">{success_pct:.2f}%</div></div>
<div class="kpi"><div class="lbl">Failed Rate</div><div class="val" style="color:{"#f87171" if not fail_ok else "#34d399"}">{failed_pct:.2f}%</div></div>
</div>
<div class="panel"><h2>10 Core Performance Metrics</h2>
<table><thead><tr><th>Metric</th><th>Measured Value</th><th>Threshold / Target</th><th>Status</th></tr></thead><tbody>{m_rows_html}</tbody></table>
</div>
<div class="panel"><h2>k6 Threshold Verification</h2>
<table><thead><tr><th>Metric</th><th>Expression</th><th>Status</th></tr></thead><tbody>{t_rows_html}</tbody></table>
</div></div></body></html>"""
    html_main = REPORTS / "load-test-report.html"
    html_compat = REPORTS / "k6_load_test_latest.html"
    html_main.write_text(html_doc, encoding="utf-8")
    shutil.copyfile(html_main, html_compat)

    summary_json = {
        "suite": "API Load Testing (k6)",
        "generatedAt": ts,
        "verdict": "PASSED" if verdict == "PASS" else "FAILED",
        "rps": round(rps, 2),
        "totalRequests": total_reqs,
        "avgMs": round(avg_ms, 2),
        "minMs": round(min_ms, 2),
        "maxMs": round(max_ms, 2),
        "medianMs": round(med_ms, 2),
        "p90Ms": round(p90_ms, 2),
        "p95Ms": round(p95_ms, 2),
        "failedPct": round(failed_pct, 3),
        "successPct": round(success_pct, 3),
        "excelFile": "load-test-report.xlsx",
        "htmlFile": "load-test-report.html",
        "jsonFile": "k6-summary.json",
    }
    (REPORTS / "load-summary.json").write_text(json.dumps(summary_json, indent=2), encoding="utf-8")

    md = [
        f"### API Load & Performance Testing (Grafana k6) — **{verdict}**",
        "",
        "| Metric | Value | Threshold | Status |",
        "|---|---:|---|---|",
        *[f"| {n} | {v} | {t} | {s} |" for n, v, t, s in metric_rows],
    ]
    (REPORTS / "k6_summary.md").write_text("\n".join(md), encoding="utf-8")
    print(f"[k6 Report] Verdict={verdict} RPS={rps:.2f} p95={p95_ms:.2f}ms Failed={failed_pct:.2f}% -> {xlsx_main}")
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
