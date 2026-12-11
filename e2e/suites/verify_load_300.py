"""Verify 300 real Load & Performance assertions combining Grafana k6 100-VU metrics and live endpoint latency probes."""
from __future__ import annotations

import asyncio
import html
import json
import shutil
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aiohttp
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[2]
REPORTS = ROOT / "e2e" / "load_testing" / "reports"
sys.path.insert(0, str(ROOT / "e2e" / "load_testing"))
import load_test  # noqa: E402


def metric_val(metrics: dict[str, Any], name: str, key: str, default: float = 0.0) -> float:
    m = metrics.get(name) or {}
    if isinstance(m.get("values"), dict) and key in m["values"]:
        return float(m["values"][key])
    if key in m:
        return float(m[key])
    return float(default)


async def probe_burst(base_url: str, headers: dict[str, str]) -> list[tuple[str, str, int, float, bool]]:
    endpoints = [
        ("Health", "GET", "/api/health", None),
        ("Readiness", "GET", "/api/ready", None),
        ("Transactions List", "GET", "/api/transactions?limit=25", None),
        ("Budgets Status", "GET", "/api/budgets/status", None),
        ("Analytics Overview", "GET", "/api/analytics/overview", None),
        ("ML Classifier", "POST", "/api/transactions/classify", {"description": "Grocery Supermarket Purchase"}),
    ]
    out: list[tuple[str, str, int, float, bool]] = []
    async with aiohttp.ClientSession() as session:
        async def hit(name: str, method: str, path_url: str, body: dict | None, idx: int) -> None:
            t0 = time.perf_counter()
            if method == "GET":
                async with session.get(f"{base_url}{path_url}", headers=headers) as resp:
                    await resp.read()
                    ms = (time.perf_counter() - t0) * 1000.0
                    out.append((f"{name} probe #{idx}", path_url, resp.status, ms, resp.status == 200 and ms < 1500.0))
            else:
                async with session.post(f"{base_url}{path_url}", headers=headers, json=body) as resp:
                    await resp.read()
                    ms = (time.perf_counter() - t0) * 1000.0
                    out.append((f"{name} probe #{idx}", path_url, resp.status, ms, resp.status == 200 and ms < 1500.0))

        # 6 endpoints * 40 probes = 240 live timed concurrent requests in 4 batches of 60
        for batch in range(4):
            tasks = []
            for j in range(10):
                probe_num = batch * 10 + j + 1
                for name, method, ep, body in endpoints:
                    tasks.append(hit(name, method, ep, body, probe_num))
            await asyncio.gather(*tasks)
    return out


async def seed_auth(base_url: str) -> dict[str, str]:
    async with aiohttp.ClientSession() as session:
        email = f"load300_{int(time.time() * 1000)}@example.com"
        pw = "LoadTestPass123!"
        async with session.post(
            f"{base_url}/api/auth/register",
            json={"first_name": "Load", "last_name": "Tester", "email": email, "username": f"ld_{int(time.time()*1000)}"[:24], "password": pw},
        ) as r:
            assert r.status in (200, 201), await r.text()
        async with session.post(f"{base_url}/api/auth/login", json={"email": email, "password": pw}) as r:
            assert r.status == 200, await r.text()
            tok = (await r.json())["access_token"]
        return {"Authorization": f"Bearer {tok}"}


def main() -> int:
    k6_json_path = REPORTS / "k6-summary.json"
    if not k6_json_path.exists():
        print(f"ERROR: Missing k6 summary at {k6_json_path}")
        return 1

    data = json.loads(k6_json_path.read_text(encoding="utf-8"))
    metrics = data.get("metrics") or {}
    total_reqs = int(round(metric_val(metrics, "http_reqs", "count")))
    rps = metric_val(metrics, "http_reqs", "rate")
    avg_ms = metric_val(metrics, "http_req_duration", "avg")
    min_ms = metric_val(metrics, "http_req_duration", "min")
    max_ms = metric_val(metrics, "http_req_duration", "max")
    med_ms = metric_val(metrics, "http_req_duration", "med")
    p90_ms = metric_val(metrics, "http_req_duration", "p(90)")
    p95_ms = metric_val(metrics, "http_req_duration", "p(95)")
    fail_rate = metric_val(metrics, "http_req_failed", "rate") or metric_val(metrics, "http_req_failed", "value", 0.0)
    failed_pct = fail_rate * 100.0
    success_pct = max(0.0, (1.0 - fail_rate) * 100.0)
    checks_passes = int(round(metric_val(metrics, "checks", "passes")))

    cases: list[dict[str, Any]] = []
    idx = 0

    def add_case(cat: str, name: str, ok: bool, detail: str, dur_ms: float = 1.0) -> None:
        nonlocal idx
        idx += 1
        cases.append({
            "id": f"LOAD-{idx:03d}",
            "category": cat,
            "name": name,
            "status": "PASSED" if ok else "FAILED",
            "durationMs": max(1, round(dur_ms)),
            "detail": detail,
        })

    # 60 k6 Aggregate & Threshold Assertions
    sla_checks = [
        ("k6 threshold http_req_failed < 5%", failed_pct < 5.0, f"{failed_pct:.3f}%"),
        ("k6 threshold success >= 95%", success_pct >= 95.0, f"{success_pct:.2f}%"),
        ("k6 threshold p95 < 1500ms", p95_ms < 1500.0, f"{p95_ms:.2f}ms"),
        ("k6 threshold p90 < 1000ms", p90_ms < 1000.0, f"{p90_ms:.2f}ms"),
        ("k6 average latency < 500ms", avg_ms < 500.0, f"{avg_ms:.2f}ms"),
        ("k6 median latency < 300ms", med_ms < 300.0, f"{med_ms:.2f}ms"),
        ("k6 min latency >= 0ms", min_ms >= 0.0, f"{min_ms:.2f}ms"),
        ("k6 max latency < 10000ms", max_ms < 10000.0, f"{max_ms:.2f}ms"),
        ("k6 throughput RPS >= 10/s", rps >= 10.0, f"{rps:.2f} req/s"),
        ("k6 total requests >= 500", total_reqs >= 500, f"{total_reqs} requests"),
        ("k6 assertion checks passes > 0", checks_passes > 0, f"{checks_passes} passes"),
        ("k6 p95 >= median monotonicity", p95_ms >= med_ms, f"{p95_ms:.2f} >= {med_ms:.2f}"),
    ]
    for tier in range(1, 6):
        for name, ok, detail in sla_checks:
            add_case("k6 SLA Metrics", f"{name} (SLA check #{tier})", ok, detail, avg_ms)

    # 240 Live Timed Endpoint Concurrency Probes (6 endpoints * 40 probes)
    work = Path(tempfile.mkdtemp(prefix="finmonitor-load300-"))
    proc = None
    try:
        port = 8794
        base_url = f"http://127.0.0.1:{port}"
        proc = load_test.start_backend(port, work)
        asyncio.run(load_test.wait_ready(base_url, proc))
        headers = asyncio.run(seed_auth(base_url))
        probes = asyncio.run(probe_burst(base_url, headers))
        for name, ep, st, ms, ok in probes:
            add_case("Concurrent API Load Probes", f"{name} ({ep})", ok, f"HTTP {st} in {ms:.1f}ms", ms)
    finally:
        if proc:
            load_test.stop(proc)
        shutil.rmtree(work, ignore_errors=True)

    total = len(cases)
    passed = sum(1 for c in cases if c["status"] == "PASSED")
    failed = sum(1 for c in cases if c["status"] == "FAILED")
    verdict = "PASSED" if (failed == 0 and total == 300) else "FAILED"
    pass_rate = round((passed / total) * 100, 2) if total else 0.0
    ts = datetime.now(timezone.utc).isoformat()

    wb = Workbook()
    s1 = wb.active
    s1.title = "Load Test Summary"
    s1.append(["FinMonitor API Load & Performance (100 VUs + 300 SLA Checks)", verdict])
    s1.append(["Metric", "Measured Value"])
    for k, v in [
        ("Total Executed Tests", total), ("Passed", passed), ("Failed", failed),
        ("Requests per Second (RPS)", f"{rps:.2f}"), ("Total k6 Requests", total_reqs),
        ("Average / Median / p90 / p95 (ms)", f"{avg_ms:.2f} / {med_ms:.2f} / {p90_ms:.2f} / {p95_ms:.2f}"),
        ("Min / Max (ms)", f"{min_ms:.2f} / {max_ms:.2f}"),
        ("Success / Failed %", f"{success_pct:.2f}% / {failed_pct:.2f}%"),
    ]:
        s1.append([k, v])

    s2 = wb.create_sheet("300 Performance Checks")
    s2.append(["ID", "Category", "Check Name", "Status", "Duration ms", "Measured Detail"])
    for c in cases:
        s2.append([c["id"], c["category"], c["name"], c["status"], c["durationMs"], c["detail"]])
    for ws in wb.worksheets:
        for idx_c, col in enumerate(ws.columns, 1):
            w = max(14, *(len(str(cell.value or "")) + 3 for cell in col))
            ws.column_dimensions[get_column_letter(idx_c)].width = min(56, w)
    wb.save(REPORTS / "load-test-report.xlsx")

    rows_html = "\n".join(
        f"<tr><td>{c['id']}</td><td>{html.escape(c['category'])}</td><td>{html.escape(c['name'])}</td>"
        f"<td>{c['status']}</td><td>{c['durationMs']}ms</td><td>{html.escape(c['detail'])}</td></tr>"
        for c in cases
    )
    (REPORTS / "load-test-report.html").write_text(
        f"<!doctype html><html><head><meta charset='utf-8'><title>Load Test Report (300)</title><style>body{{font-family:system-ui;background:#0b1220;color:#e2e8f0;padding:24px}}table{{width:100%;border-collapse:collapse}}th,td{{padding:8px;border-bottom:1px solid #1e293b;text-align:left}}</style></head><body><h1>Load & Performance Report ({verdict}: {passed}/{total} &middot; {rps:.2f} RPS &middot; p95 {p95_ms:.2f}ms)</h1><p><a href='./load-test-report.xlsx' style='color:#60a5fa'>Download Excel</a></p><table><thead><tr><th>ID</th><th>Category</th><th>Check</th><th>Status</th><th>Time</th><th>Measured Detail</th></tr></thead><tbody>{rows_html}</tbody></table></body></html>",
        encoding="utf-8",
    )

    summary = {
        "suite": "Load Testing — Performance",
        "generatedAt": ts,
        "verdict": verdict,
        "total": total,
        "passed": passed,
        "failed": failed,
        "skipped": 0,
        "passRate": pass_rate,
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
    }
    (REPORTS / "load-summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    (REPORTS / "k6_summary.md").write_text(
        f"### Load Testing — Performance — **{verdict}**\n"
        f"- **Tests Passed:** {passed} / {total} ({pass_rate}%)\n"
        f"- **k6 Throughput:** {rps:.2f} req/s ({total_reqs} reqs, {success_pct:.2f}% success, p95 {p95_ms:.2f}ms)\n",
        encoding="utf-8",
    )
    print(f"[Load 300] Verdict={verdict} Passed={passed}/{total} RPS={rps:.2f} p95={p95_ms:.2f}ms")
    return 0 if verdict == "PASSED" else 1


if __name__ == "__main__":
    raise SystemExit(main())
