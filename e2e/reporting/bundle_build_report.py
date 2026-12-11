"""Generate JSON, Excel (.xlsx), and HTML reports for Frontend Build & Mobile Jest suites."""
from __future__ import annotations

import argparse
import glob
import html
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


def _collect_suites(unit_data: dict[str, Any], live_runs: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    suites_rows: list[dict[str, Any]] = []
    case_rows: list[dict[str, Any]] = []
    idx = 0

    for category, payload in [("Mobile Unit", unit_data), *[("Mobile Live", r) for r in live_runs]]:
        for tr in payload.get("testResults", []):
            name = str(tr.get("name", ""))
            short_name = name.split("mobile/")[-1].split("mobile\\")[-1] if "mobile" in name else Path(name).name
            assertions = tr.get("assertionResults", [])
            dur_ms = max(0, int(tr.get("endTime", 0) or 0) - int(tr.get("startTime", 0) or 0))
            passed = sum(1 for a in assertions if a.get("status") == "passed")
            failed = sum(1 for a in assertions if a.get("status") == "failed")
            skipped = sum(1 for a in assertions if a.get("status") in ("pending", "skipped", "todo"))
            suites_rows.append({
                "suite": short_name,
                "category": category,
                "total": len(assertions),
                "passed": passed,
                "failed": failed,
                "skipped": skipped,
                "durationMs": dur_ms,
                "status": "PASSED" if failed == 0 and skipped == 0 else "FAILED",
            })
            for a in assertions:
                idx += 1
                case_rows.append({
                    "id": f"MOB-{idx:03d}",
                    "suite": short_name,
                    "category": category,
                    "title": str(a.get("fullName") or a.get("title") or ""),
                    "status": str(a.get("status", "unknown")).upper(),
                    "durationMs": int(a.get("duration") or 0),
                })

    return suites_rows, case_rows


def _write_excel(
    xlsx_path: Path,
    summary: dict[str, Any],
    suites_rows: list[dict[str, Any]],
    case_rows: list[dict[str, Any]],
    unit_passed: int,
    unit_total: int,
    live_passed: int,
    live_total: int,
    live_suite_count: int,
) -> None:
    wb = Workbook()
    navy = PatternFill("solid", fgColor="0F172A")
    hdr = PatternFill("solid", fgColor="1E293B")
    green = PatternFill("solid", fgColor="D1FAE5")
    red = PatternFill("solid", fgColor="FEE2E2")
    green_f = Font(bold=True, color="065F46")
    red_f = Font(bold=True, color="991B1B")

    s1 = wb.active
    s1.title = "Summary"
    s1.merge_cells("A1:C1")
    s1["A1"] = f"Frontend Build & Mobile Jest Report ({summary['verdict']})"
    s1["A1"].font = Font(bold=True, size=14, color="FFFFFF")
    s1["A1"].fill = navy
    s1["A1"].alignment = Alignment(vertical="center", indent=1)
    s1.row_dimensions[1].height = 28

    s1.append(["Metric", "Value", "Details"])
    for c in s1[2]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr

    for k, v, d in [
        ("Verdict", summary["verdict"], summary["generatedAt"]),
        ("Total Executed Tests", summary["total"], f"{len(suites_rows)} Jest suites"),
        ("Passed", summary["passed"], f"Pass rate: {summary['passRate']}%"),
        ("Failed", summary["failed"], "Zero-failure gate"),
        ("Skipped", summary["skipped"], "Zero-skipped policy"),
        ("Unit Test Assertions", f"{unit_passed} / {unit_total}", "Mocked fast component & service suites"),
        ("Live Backend Assertions", f"{live_passed} / {live_total}", f"{live_suite_count} isolated suites vs throwaway FastAPI/uvicorn"),
        ("Total Suite Duration (s)", round(summary["durationMs"] / 1000.0, 2), f"{summary['durationMs']} ms"),
    ]:
        s1.append([k, v, d])

    s2 = wb.create_sheet("Suites Breakdown")
    s2.append(["Suite", "Category", "Status", "Total", "Passed", "Failed", "Skipped", "Duration (ms)"])
    for c in s2[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr
    for row in suites_rows:
        s2.append([
            row["suite"],
            row["category"],
            row["status"],
            row["total"],
            row["passed"],
            row["failed"],
            row["skipped"],
            row["durationMs"],
        ])
        cell = s2.cell(row=s2.max_row, column=3)
        cell.fill = green if row["status"] == "PASSED" else red
        cell.font = green_f if row["status"] == "PASSED" else red_f

    s3 = wb.create_sheet("Test Cases")
    s3.append(["ID", "Category", "Suite", "Test Case", "Status", "Duration (ms)"])
    for c in s3[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr
    for row in case_rows:
        s3.append([row["id"], row["category"], row["suite"], row["title"], row["status"], row["durationMs"]])
        cell = s3.cell(row=s3.max_row, column=5)
        ok = row["status"] == "PASSED"
        cell.fill = green if ok else red
        cell.font = green_f if ok else red_f

    for ws in wb.worksheets:
        for idx, col in enumerate(ws.columns, 1):
            w = max(12, *(len(str(c.value or "")) + 3 for c in col))
            ws.column_dimensions[get_column_letter(idx)].width = min(64, w)

    wb.save(xlsx_path)


def _write_html(html_path: Path, summary: dict[str, Any], suites_rows: list[dict[str, Any]]) -> None:
    rows_html = "\n".join(
        f"<tr><td>{html.escape(r['suite'])}</td><td>{html.escape(r['category'])}</td>"
        f"<td><strong>{html.escape(r['status'])}</strong></td><td>{r['passed']} / {r['total']}</td>"
        f"<td>{r['durationMs']} ms</td></tr>"
        for r in suites_rows
    )
    html_path.write_text(
        f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Frontend Build &amp; Mobile Jest Report</title>
<style>body{{font-family:system-ui;background:#090f1d;color:#f1f5f9;padding:24px}}
.wrap{{max-width:1100px;margin:0 auto}}a{{color:#60a5fa}}
table{{width:100%;border-collapse:collapse;margin-top:16px}}th,td{{padding:10px;border-bottom:1px solid #1e293b;text-align:left}}
th{{color:#94a3b8}}</style></head><body><div class="wrap">
<h1>Frontend Build &amp; Mobile Jest Report ({html.escape(summary['verdict'])}: {summary['passed']}/{summary['total']})</h1>
<p>{html.escape(summary['generatedAt'])} &middot; <a href="./bundle-build-report.xlsx">Download Excel Report</a></p>
<table><thead><tr><th>Suite</th><th>Category</th><th>Status</th><th>Passed</th><th>Duration</th></tr></thead>
<tbody>{rows_html}</tbody></table></div></body></html>""",
        encoding="utf-8",
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--unit-json", required=True, type=Path)
    ap.add_argument("--live-glob", required=True)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--min-live-suites", type=int, default=6)
    args = ap.parse_args()

    unit_data = json.loads(args.unit_json.read_text(encoding="utf-8"))
    live_paths = sorted(glob.glob(args.live_glob))
    live_runs = [json.loads(Path(p).read_text(encoding="utf-8")) for p in live_paths]

    unit_total = int(unit_data["numTotalTests"])
    unit_passed = int(unit_data["numPassedTests"])
    live_total = sum(int(x["numTotalTests"]) for x in live_runs)
    live_passed = sum(int(x["numPassedTests"]) for x in live_runs)

    total = unit_total + live_total
    passed = unit_passed + live_passed
    failed = int(unit_data["numFailedTests"]) + sum(int(x["numFailedTests"]) for x in live_runs)
    skipped = int(unit_data["numPendingTests"]) + sum(int(x["numPendingTests"]) for x in live_runs)

    if skipped > 0 or failed > 0 or total == 0 or len(live_runs) < args.min_live_suites:
        print(
            f"ERROR: Mobile Jest invalid counts: suites={len(live_runs)} passed={passed} failed={failed} skipped={skipped} total={total}",
            file=sys.stderr,
        )
        return 1

    suites_rows, case_rows = _collect_suites(unit_data, live_runs)
    dur_ms = max(1, sum(r["durationMs"] for r in suites_rows))
    args.out.mkdir(parents=True, exist_ok=True)

    summary = {
        "suite": "Frontend Build & Mobile Tests",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "verdict": "PASSED",
        "total": total,
        "passed": passed,
        "failed": failed,
        "skipped": skipped,
        "passRate": round((passed / total) * 100.0, 2),
        "durationMs": dur_ms,
        "excelFile": "bundle-build-report.xlsx",
        "htmlFile": "bundle-build-report.html",
    }

    (args.out / "bundle-build-summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    _write_excel(
        args.out / "bundle-build-report.xlsx",
        summary,
        suites_rows,
        case_rows,
        unit_passed,
        unit_total,
        live_passed,
        live_total,
        len(live_runs),
    )
    _write_html(args.out / "bundle-build-report.html", summary, suites_rows)
    print(f"[BundleBuild] Built {args.out / 'bundle-build-report.xlsx'} ({passed}/{total} passed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
