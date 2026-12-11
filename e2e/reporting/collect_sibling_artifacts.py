"""Wait for sibling workflow runs for a commit SHA and download their report artifacts."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

REQUIRED_WORKFLOWS = [
    (".github/workflows/web-selenium-e2e.yml", "selenium-report", "selenium-summary.json"),
    (".github/workflows/android-appium-e2e.yml", "appium-report", "appium-summary.json"),
    (".github/workflows/backend-api-tests.yml", "backend-api-report", "backend-api-summary.json"),
    (".github/workflows/security-testing.yml", "security-report", "security-summary.json"),
    (".github/workflows/load-testing.yml", "load-test-report", "load-summary.json"),
]


def gh_api(endpoint: str) -> dict[str, Any]:
    out = subprocess.check_output(["gh", "api", endpoint], text=True)
    return json.loads(out)


def find_runs_for_sha(repo: str, sha: str) -> dict[str, dict[str, Any]]:
    data = gh_api(f"repos/{repo}/actions/runs?head_sha={sha}&per_page=100")
    by_path: dict[str, dict[str, Any]] = {}
    for run in data.get("workflow_runs") or []:
        path = run.get("path", "")
        prev = by_path.get(path)
        if prev is None or int(run["id"]) > int(prev["id"]):
            by_path[path] = run
    return by_path


def find_latest_branch_run(repo: str, wf_path: str, branch: str) -> dict[str, Any] | None:
    wf_name = wf_path.rsplit("/", 1)[-1]
    data = gh_api(f"repos/{repo}/actions/workflows/{wf_name}/runs?branch={branch}&per_page=10")
    runs = data.get("workflow_runs") or []
    return runs[0] if runs else None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True)
    ap.add_argument("--sha", required=True)
    ap.add_argument("--branch", default="main")
    ap.add_argument("--event", default="push")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--timeout", type=int, default=1800)
    args = ap.parse_args()

    if not os.environ.get("GH_TOKEN") and os.environ.get("GITHUB_TOKEN"):
        os.environ["GH_TOKEN"] = os.environ["GITHUB_TOKEN"]

    deadline = time.time() + args.timeout
    resolved: dict[str, dict[str, Any]] = {}

    while True:
        by_path = find_runs_for_sha(args.repo, args.sha)
        resolved = {}
        pending = []
        failed = []

        for wf_path, _, _ in REQUIRED_WORKFLOWS:
            run = by_path.get(wf_path)
            if run is None and args.event == "workflow_dispatch":
                run = find_latest_branch_run(args.repo, wf_path, args.branch)
            if run is None:
                pending.append(f"{wf_path} (not registered yet)")
                continue
            resolved[wf_path] = run
            status = run.get("status")
            conclusion = run.get("conclusion")
            if status != "completed":
                pending.append(f"{wf_path} (status={status}, run={run['id']})")
            elif conclusion != "success":
                failed.append(f"{wf_path}: conclusion={conclusion} ({run.get('html_url')})")

        if failed:
            print("ERROR: Upstream required workflow(s) failed:")
            for msg in failed:
                print(f"  - {msg}")
            return 1

        if not pending:
            print("All 5 sibling workflows completed with conclusion=success!")
            break

        if time.time() >= deadline:
            print("ERROR: Timed out waiting for sibling workflows:")
            for msg in pending:
                print(f"  - {msg}")
            return 1

        print(f"Waiting for sibling workflows ({len(pending)} remaining): {', '.join(pending)}")
        time.sleep(15)

    args.out.mkdir(parents=True, exist_ok=True)
    for wf_path, artifact_name, summary_name in REQUIRED_WORKFLOWS:
        run_id = str(resolved[wf_path]["id"])
        dest = args.out / artifact_name
        dest.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {artifact_name} from run {run_id} ({wf_path})...")
        subprocess.check_call(["gh", "run", "download", run_id, "-R", args.repo, "-n", artifact_name, "-D", str(dest)])

        summary_matches = list(dest.rglob(summary_name))
        if not summary_matches:
            print(f"ERROR: Expected {summary_name} inside artifact {artifact_name}")
            return 1
        summary = json.loads(summary_matches[0].read_text(encoding="utf-8"))
        if summary.get("verdict") != "PASSED":
            print(f"ERROR: Artifact {artifact_name} reported verdict={summary.get('verdict')}")
            return 1
        print(f"  Verified {artifact_name}: verdict=PASSED")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
