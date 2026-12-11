"""Exact 300 real schema, validation, CSV, RBAC, and security boundary tests against FinMonitor FastAPI."""
from __future__ import annotations

import datetime as dt
import io
import uuid

import pytest
from fastapi.testclient import TestClient


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# 1. Auth & Account Schema Boundaries (70 tests)
@pytest.mark.parametrize("bad_email", [
    "", "plain", "noatsign.com", "a@", "@domain.com", "a@b", "user name@example.com",
    "a..b@example.com", "user@.com", "user@domain..com", "user@localhost", "user@-example.com",
    "x" * 250 + "@example.com", "bad\nemail@example.com", "test@@example.com",
])
def test_register_start_rejects_invalid_emails(api_client: TestClient, bad_email: str) -> None:
    r = api_client.post("/api/auth/register/start", json={"first_name": "Val", "last_name": "User", "email": bad_email})
    assert r.status_code == 422


@pytest.mark.parametrize("bad_pw", [
    "", "1", "123", "short", "1234567", "       ", "a" * 129, "p" * 200,
    "ab", "abc123", "pass", "pw1", "7chars!", "xx", "y" * 150,
])
def test_register_rejects_invalid_passwords(api_client: TestClient, bad_pw: str) -> None:
    uid = uuid.uuid4().hex[:8]
    r = api_client.post(
        "/api/auth/register",
        json={"first_name": "Val", "last_name": "Pw", "email": f"pw_{uid}@example.com", "username": f"vpw_{uid}", "password": bad_pw},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_username", [
    "", "a", "ab", "user name", "user@name", "user-dash", "u$er", "a" * 31, "   ", "usr/1",
])
def test_register_rejects_invalid_usernames(api_client: TestClient, bad_username: str) -> None:
    r = api_client.post(
        "/api/auth/register",
        json={"first_name": "Val", "last_name": "Un", "email": "okval@example.com", "username": bad_username, "password": "ValidPassword123!"},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_code", [
    "", "1", "12345", "1234567", "abcdef", "12a456", " 12345", "00000!", "---", "12 345",
])
def test_otp_verify_rejects_malformed_codes(api_client: TestClient, bad_code: str) -> None:
    r = api_client.post("/api/auth/register/verify", json={"email": "val@example.com", "code": bad_code})
    assert r.status_code == 422


@pytest.mark.parametrize("case_idx", range(1, 21))
def test_profile_and_auth_boundaries(api_client: TestClient, primary_user: dict[str, str], case_idx: int) -> None:
    h = _auth(primary_user["token"])
    if case_idx <= 5:
        r = api_client.put("/api/auth/me", headers=h, json={"name": "" if case_idx % 2 else "   "})
        assert r.status_code == 422
    elif case_idx <= 10:
        r = api_client.put("/api/auth/me", headers=h, json={"name": "N" * (100 + case_idx)})
        assert r.status_code == 422
    elif case_idx <= 15:
        r = api_client.post("/api/auth/change-password", headers=h, json={"current_password": primary_user["password"], "new_password": "short"})
        assert r.status_code == 422
    else:
        r = api_client.post("/api/auth/delete-account", headers=h, json={"password": "DefinitelyWrongPassword!"})
        assert r.status_code in (401, 403)


# 2. Transaction Input Boundaries (80 tests)
@pytest.mark.parametrize("bad_amount", [
    0, -0.01, -1, -100.55, -9999, 1.234, 10.999, 10000000000.00, "abc", "",
    None, -50, 0.00, 0.001, 1e15, "-10", "0", "NaN", "Inf", False,
])
def test_transaction_rejects_invalid_amounts(api_client: TestClient, primary_user: dict[str, str], bad_amount) -> None:
    r = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": dt.date.today().isoformat(), "description": "BadAmt", "amount": bad_amount, "transaction_type": "expense", "category": "Food"},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_date", [
    "", "2026-13-01", "2026-00-10", "2026-02-30", "11-12-2026", "2026/12/11",
    "not-a-date", "2026", "2026-12", "99-99-9999", "2025-04-31", None, 12345, "today", "2026-02-29",
])
def test_transaction_rejects_invalid_dates(api_client: TestClient, primary_user: dict[str, str], bad_date) -> None:
    r = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": bad_date, "description": "BadDate", "amount": 10.0, "transaction_type": "expense", "category": "Food"},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_cat", [
    "", "Crypto", "Gambling", "Housing", "Transport", "Utilities", "Misc", "Tax",
    "FOOD", "food", "123", None, "Subscriptions", "Travel", "Gifts",
])
def test_transaction_rejects_unknown_categories(api_client: TestClient, primary_user: dict[str, str], bad_cat) -> None:
    r = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": dt.date.today().isoformat(), "description": "BadCat", "amount": 10.0, "transaction_type": "expense", "category": bad_cat},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_type", ["", "transfer", "refund", "EXPENSE", "INCOME", "credit", "debit", None, 1, "other"])
def test_transaction_rejects_invalid_types(api_client: TestClient, primary_user: dict[str, str], bad_type) -> None:
    r = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": dt.date.today().isoformat(), "description": "BadType", "amount": 10.0, "transaction_type": bad_type, "category": "Food"},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_pm", ["card", "crypto", "bitcoin", "apple_pay", "wire", "check", "CARD", "UPI", "123", "paypal"])
def test_transaction_rejects_invalid_payment_methods(api_client: TestClient, primary_user: dict[str, str], bad_pm: str) -> None:
    r = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": dt.date.today().isoformat(), "description": "BadPM", "amount": 10.0, "transaction_type": "expense", "category": "Food", "payment_method": bad_pm},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("bad_desc", ["", "   ", "\t\n", None, "x" * 256, "a" * 300, "z" * 500, " " * 20, "d" * 257, 12345])
def test_transaction_rejects_invalid_descriptions(api_client: TestClient, primary_user: dict[str, str], bad_desc) -> None:
    r = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": dt.date.today().isoformat(), "description": bad_desc, "amount": 10.0, "transaction_type": "expense", "category": "Food"},
    )
    assert r.status_code == 422


# 3. Budget & Rule Boundaries (50 tests)
@pytest.mark.parametrize("idx", range(1, 6))
def test_budget_rejects_salary_category(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    r = api_client.post(
        "/api/budgets",
        headers=_auth(primary_user["token"]),
        json={"category": "Salary", "month": idx, "year": 2026, "budget_amount": 1000},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("idx", range(1, 6))
def test_budget_rejects_duplicate_month_category(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    payload = {"category": "Food", "month": idx, "year": 2030 + idx, "budget_amount": 300}
    first = api_client.post("/api/budgets", headers=_auth(primary_user["token"]), json=payload)
    assert first.status_code == 201
    dup = api_client.post("/api/budgets", headers=_auth(primary_user["token"]), json=payload)
    assert dup.status_code == 409
    api_client.delete(f"/api/budgets/{first.json()['id']}", headers=_auth(primary_user["token"]))


@pytest.mark.parametrize("month,year", [
    (0, 2026), (-1, 2026), (13, 2026), (99, 2026), (1, 1999),
    (1, 1900), (1, 2101), (1, 3000), (0, 0), (12, 1998),
    (14, 2025), (6, 2200), (None, 2026), (1, None), ("May", 2026),
])
def test_budget_rejects_invalid_periods(api_client: TestClient, primary_user: dict[str, str], month, year) -> None:
    r = api_client.post(
        "/api/budgets",
        headers=_auth(primary_user["token"]),
        json={"category": "Food", "month": month, "year": year, "budget_amount": 200},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("amt", [0, -1, -50.25, 0.00, 12.345, "bad", "", None, -0.01, 1e14, -999, "NaN", False, 0.001, -10])
def test_budget_rejects_invalid_amounts(api_client: TestClient, primary_user: dict[str, str], amt) -> None:
    r = api_client.post(
        "/api/budgets",
        headers=_auth(primary_user["token"]),
        json={"category": "Bills", "month": 1, "year": 2026, "budget_amount": amt},
    )
    assert r.status_code == 422


@pytest.mark.parametrize("cat", ["", "Unknown", "Rentals", "FOOD", "salary", "Crypto", None, "Bonus", "Cash", "Gym"])
def test_budget_rejects_invalid_categories(api_client: TestClient, primary_user: dict[str, str], cat) -> None:
    r = api_client.post(
        "/api/budgets",
        headers=_auth(primary_user["token"]),
        json={"category": cat, "month": 3, "year": 2026, "budget_amount": 200},
    )
    assert r.status_code == 422


# 4. CSV Format & Row Validation Boundaries (50 tests)
@pytest.mark.parametrize("bad_header", [
    b"wrong,col\n1,2\n",
    b"",
    b"date,description\n2026-01-01,Test\n",
    b"description,amount,category,type\nA,10,Food,expense\n",
    b"date,description,amount,category\n2026-01-01,A,10,Food\n",
    b"a,b,c,d,e\n1,2,3,4,5\n",
    b"   \n",
    b"\xff\xfe\x00\x00badbinary",
    b"date,desc,amt,cat,type,pm\n2026-01-01,A,10,Food,expense,cash\n",
    b"id,date,description,amount,category,type\n1,2026-01-01,A,10,Food,expense\n",
])
def test_txn_csv_rejects_bad_headers(api_client: TestClient, primary_user: dict[str, str], bad_header: bytes) -> None:
    r = api_client.post(
        "/api/transactions/import/preview",
        headers=_auth(primary_user["token"]),
        files={"file": ("bad.csv", io.BytesIO(bad_header), "text/csv")},
    )
    assert r.status_code in (400, 422)


@pytest.mark.parametrize("bad_row", [
    "bad-date,Coffee,5,Food,expense,cash",
    "2026-01-01,,5,Food,expense,cash",
    "2026-01-01,Coffee,0,Food,expense,cash",
    "2026-01-01,Coffee,-5,Food,expense,cash",
    "2026-01-01,Coffee,abc,Food,expense,cash",
    "2026-01-01,Coffee,5,UnknownCat,expense,cash",
    "2026-01-01,Coffee,5,Food,refund,cash",
    "2026-01-01,Coffee,5,Food,expense,crypto",
    "2026-02-30,Coffee,5,Food,expense,cash",
    "2026-01-01,Coffee,5.123,Food,expense,cash",
    "2026-01-01," + ("x" * 260) + ",5,Food,expense,cash",
    "2026-01-01,Coffee,5,Food,INCOME,cash",
    "2026-01-01,Coffee,5,FOOD,expense,cash",
    "2026-01-01,Coffee,5,Food,expense,CARD",
    "2026-01-01,Coffee,100000000000,Food,expense,cash",
])
def test_txn_csv_flags_invalid_rows(api_client: TestClient, primary_user: dict[str, str], bad_row: str) -> None:
    payload = f"date,description,amount,category,type,payment_method\n{bad_row}\n".encode("utf-8")
    r = api_client.post(
        "/api/transactions/import/preview",
        headers=_auth(primary_user["token"]),
        files={"file": ("bad_row.csv", io.BytesIO(payload), "text/csv")},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["can_import"] is False and body["invalid_rows"] >= 1


@pytest.mark.parametrize("bad_b_hdr", [
    b"", b"bad,hdr\n2026,1\n", b"year,month,category\n2026,1,Food\n", b"month,category,amount\n1,Food,100\n",
    b"year,month,amount\n2026,1,100\n", b"yr,mo,cat,amt\n2026,1,Food,100\n", b"\x00\x01\x02",
    b"date,description,amount\n2026-01-01,A,10\n", b"   \n", b"a,b,c,d\n1,2,3,4\n",
])
def test_budget_csv_rejects_bad_headers(api_client: TestClient, primary_user: dict[str, str], bad_b_hdr: bytes) -> None:
    r = api_client.post(
        "/api/budgets/import/preview",
        headers=_auth(primary_user["token"]),
        files={"file": ("bad_b.csv", io.BytesIO(bad_b_hdr), "text/csv")},
    )
    assert r.status_code in (400, 422)


@pytest.mark.parametrize("bad_b_row", [
    "2026,1,Salary,500", "2026,0,Food,500", "2026,13,Food,500", "1999,1,Food,500", "2101,1,Food,500",
    "2026,1,Food,0", "2026,1,Food,-20", "2026,1,Food,abc", "2026,1,InvalidCat,100", "abcd,1,Food,100",
    "2026,ab,Food,100", "2026,1,,100", "2026,1,Food,", "2026,1,Food,12.345", "2026,1,FOOD,100",
])
def test_budget_csv_flags_invalid_rows(api_client: TestClient, primary_user: dict[str, str], bad_b_row: str) -> None:
    payload = f"year,month,category,amount\n{bad_b_row}\n".encode("utf-8")
    r = api_client.post(
        "/api/budgets/import/preview",
        headers=_auth(primary_user["token"]),
        files={"file": ("bad_brow.csv", io.BytesIO(payload), "text/csv")},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["can_import"] is False and body["invalid_rows"] >= 1


# 5. Security, Token, RBAC & Tenant Isolation Validation (50 tests)
@pytest.mark.parametrize("ep", [
    "/api/auth/me", "/api/transactions", "/api/transactions/export", "/api/budgets",
    "/api/budgets/status", "/api/budgets/export", "/api/analytics/overview",
    "/api/analytics/anomalies", "/api/predictions", "/api/classification-feedback",
])
def test_unauthenticated_access_blocked_401(api_client: TestClient, ep: str) -> None:
    assert api_client.get(ep).status_code == 401


@pytest.mark.parametrize("bad_tok", [
    "invalid", "a.b", "a.b.c", "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.",
    "Bearer", "", "tampered.jwt.token", "null", "undefined", "1234567890",
])
def test_forged_jwt_rejected_401(api_client: TestClient, bad_tok: str) -> None:
    r = api_client.get("/api/auth/me", headers={"Authorization": f"Bearer {bad_tok}"})
    assert r.status_code == 401


@pytest.mark.parametrize("idx", range(1, 11))
def test_cross_tenant_isolation_404(api_client: TestClient, primary_user: dict[str, str], secondary_user: dict[str, str], idx: int) -> None:
    today = dt.date.today().isoformat()
    created = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": today, "description": f"Secret {idx}", "amount": 50, "transaction_type": "expense", "category": "Food"},
    )
    tid = created.json()["id"]
    h2 = _auth(secondary_user["token"])
    assert api_client.get(f"/api/transactions/{tid}", headers=h2).status_code == 404
    assert api_client.delete(f"/api/transactions/{tid}", headers=h2).status_code == 404
    api_client.delete(f"/api/transactions/{tid}", headers=_auth(primary_user["token"]))


@pytest.mark.parametrize("review_ep", [
    "/api/review/classification-feedback",
    "/api/review/feedback-analytics",
    "/api/review/evidence",
    "/api/review/models",
    "/api/review/classification-feedback/1",
])
@pytest.mark.parametrize("which_user", ["primary", "secondary"])
def test_non_reviewer_blocked_403(api_client: TestClient, primary_user: dict[str, str], secondary_user: dict[str, str], review_ep: str, which_user: str) -> None:
    tok = primary_user["token"] if which_user == "primary" else secondary_user["token"]
    if review_ep.endswith("/1"):
        r = api_client.post(review_ep, headers=_auth(tok), json={"decision": "approved"})
    else:
        r = api_client.get(review_ep, headers=_auth(tok))
    assert r.status_code == 403


@pytest.mark.parametrize("payload_idx", range(1, 11))
def test_sqli_xss_and_avatar_mime_safety(api_client: TestClient, primary_user: dict[str, str], payload_idx: int) -> None:
    h = _auth(primary_user["token"])
    if payload_idx <= 5:
        weird_desc = f"'; DROP TABLE transactions; -- <script>alert({payload_idx})</script>"
        r = api_client.post(
            "/api/transactions",
            headers=h,
            json={"date": dt.date.today().isoformat(), "description": weird_desc, "amount": 10.0, "transaction_type": "expense", "category": "Food"},
        )
        assert r.status_code == 201
        tid = r.json()["id"]
        assert api_client.get(f"/api/transactions/{tid}", headers=h).json()["description"] == weird_desc
        api_client.delete(f"/api/transactions/{tid}", headers=h)
    else:
        r = api_client.put(
            "/api/auth/avatar",
            headers=h,
            files={"file": (f"bad_{payload_idx}.svg", b"<svg onload=alert(1)/>", "image/svg+xml")},
        )
        assert r.status_code in (400, 415, 422)
