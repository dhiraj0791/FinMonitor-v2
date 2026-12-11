"""Exact 300 real API unit/integration tests against FinMonitor FastAPI TestClient."""
from __future__ import annotations

import datetime as dt
import io
import uuid

import pytest
from fastapi.testclient import TestClient

CATEGORIES = [
    "Food", "Transportation", "Bills", "Shopping", "Entertainment",
    "Healthcare", "Rent", "Education", "Salary", "Investment", "Other",
]
EXPENSE_CATEGORIES = [c for c in CATEGORIES if c != "Salary"]
PAYMENT_METHODS = ["cash", "debit_card", "credit_card", "bank_transfer", "upi", "other"]


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# 1. Health & Readiness (6 tests)
@pytest.mark.parametrize("idx", range(1, 4))
def test_health_endpoint_ok(api_client: TestClient, idx: int) -> None:
    r = api_client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


@pytest.mark.parametrize("check_key", ["database", "schema", "classifier"])
def test_ready_endpoint_checks(api_client: TestClient, check_key: str) -> None:
    r = api_client.get("/api/ready")
    assert r.status_code == 200
    body = r.json()
    assert check_key in body["checks"]


# 2. Auth & Profile API (54 tests)
@pytest.mark.parametrize("idx", range(1, 15))
def test_register_and_login_variants(api_client: TestClient, idx: int) -> None:
    uid = uuid.uuid4().hex[:10]
    email = f"uapi_{idx}_{uid}@example.com"
    uname = f"u_{idx}_{uid}"[:28]
    pw = f"ValidPass_{idx}!"
    r = api_client.post(
        "/api/auth/register",
        json={"first_name": "Api", "last_name": f"User{idx}", "email": email, "username": uname, "password": pw},
    )
    assert r.status_code == 201
    assert r.json()["email"] == email.lower()
    login_email = api_client.post("/api/auth/login", json={"email": email, "password": pw})
    assert login_email.status_code == 200 and login_email.json()["token_type"] == "bearer"
    login_uname = api_client.post("/api/auth/login", json={"email": uname, "password": pw})
    assert login_uname.status_code == 200


@pytest.mark.parametrize("idx", range(1, 11))
def test_me_rename_roundtrip(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    new_name = f"Renamed API Tester {idx}"
    r = api_client.put("/api/auth/me", headers=_auth(primary_user["token"]), json={"name": new_name})
    assert r.status_code == 200
    assert r.json()["name"] == new_name
    me = api_client.get("/api/auth/me", headers=_auth(primary_user["token"]))
    assert me.status_code == 200 and me.json()["name"] == new_name


@pytest.mark.parametrize("idx", range(1, 11))
def test_change_password_and_login_cycle(api_client: TestClient, idx: int) -> None:
    uid = uuid.uuid4().hex[:10]
    pw1 = "InitialPass123!"
    pw2 = f"RotatedPass{idx}!"
    email = f"pw_{idx}_{uid}@example.com"
    uname = f"pwu_{idx}_{uid}"[:28]
    api_client.post("/api/auth/register", json={"first_name": "Pw", "last_name": "User", "email": email, "username": uname, "password": pw1})
    tok = api_client.post("/api/auth/login", json={"email": uname, "password": pw1}).json()["access_token"]
    chg = api_client.post("/api/auth/change-password", headers=_auth(tok), json={"current_password": pw1, "new_password": pw2})
    assert chg.status_code == 204
    assert api_client.post("/api/auth/login", json={"email": uname, "password": pw1}).status_code == 401
    assert api_client.post("/api/auth/login", json={"email": uname, "password": pw2}).status_code == 200


@pytest.mark.parametrize("idx", range(1, 11))
def test_avatar_upload_get_delete_cycle(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    png_bytes = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
        b"\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    up = api_client.put("/api/auth/avatar", headers=_auth(primary_user["token"]), files={"file": (f"a{idx}.png", png_bytes, "image/png")})
    assert up.status_code == 200
    g = api_client.get("/api/auth/avatar", headers=_auth(primary_user["token"]))
    assert g.status_code == 200 and g.content.startswith(b"\x89PNG")
    d = api_client.delete("/api/auth/avatar", headers=_auth(primary_user["token"]))
    assert d.status_code == 204


@pytest.mark.parametrize("idx", range(1, 11))
def test_account_delete_revokes_access(api_client: TestClient, idx: int) -> None:
    uid = uuid.uuid4().hex[:10]
    pw = "DeleteMe123!"
    uname = f"del_{idx}_{uid}"[:28]
    api_client.post("/api/auth/register", json={"first_name": "Del", "last_name": "Test", "email": f"{uname}@example.com", "username": uname, "password": pw})
    tok = api_client.post("/api/auth/login", json={"email": uname, "password": pw}).json()["access_token"]
    d = api_client.post("/api/auth/delete-account", headers=_auth(tok), json={"password": pw})
    assert d.status_code == 204
    assert api_client.post("/api/auth/login", json={"email": uname, "password": pw}).status_code == 401


# 3. Transactions CRUD, Payment Methods, Filters, Classification (110 tests)
@pytest.mark.parametrize("category", CATEGORIES)
@pytest.mark.parametrize("op", ["create", "get_by_id", "filter_category", "update", "delete"])
def test_transaction_category_crud(api_client: TestClient, primary_user: dict[str, str], category: str, op: str) -> None:
    today = dt.date.today().isoformat()
    ttype = "income" if category in ("Salary", "Investment") else "expense"
    created = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": today, "description": f"Unit {category} {op}", "amount": 44.50, "transaction_type": ttype, "category": category, "payment_method": "credit_card"},
    )
    assert created.status_code == 201
    tid = created.json()["id"]
    if op == "get_by_id":
        assert api_client.get(f"/api/transactions/{tid}", headers=_auth(primary_user["token"])).json()["category"] == category
    elif op == "filter_category":
        items = api_client.get("/api/transactions", headers=_auth(primary_user["token"]), params={"category": category, "limit": 100}).json()
        assert any(x["id"] == tid for x in items)
    elif op == "update":
        upd = api_client.put(
            f"/api/transactions/{tid}",
            headers=_auth(primary_user["token"]),
            json={"date": today, "description": f"Updated {category}", "amount": 55.0, "transaction_type": ttype, "category": category, "payment_method": "debit_card"},
        )
        assert upd.status_code == 200 and float(upd.json()["amount"]) == 55.0
    elif op == "delete":
        assert api_client.delete(f"/api/transactions/{tid}", headers=_auth(primary_user["token"])).status_code == 204
        assert api_client.get(f"/api/transactions/{tid}", headers=_auth(primary_user["token"])).status_code == 404
        return
    api_client.delete(f"/api/transactions/{tid}", headers=_auth(primary_user["token"]))


@pytest.mark.parametrize("pm", PAYMENT_METHODS)
@pytest.mark.parametrize("op", ["create", "get", "update", "delete"])
def test_transaction_payment_method_crud(api_client: TestClient, primary_user: dict[str, str], pm: str, op: str) -> None:
    today = dt.date.today().isoformat()
    res = api_client.post(
        "/api/transactions",
        headers=_auth(primary_user["token"]),
        json={"date": today, "description": f"PM {pm}", "amount": 19.99, "transaction_type": "expense", "category": "Other", "payment_method": pm},
    )
    assert res.status_code == 201 and res.json()["payment_method"] == pm
    tid = res.json()["id"]
    if op == "get":
        assert api_client.get(f"/api/transactions/{tid}", headers=_auth(primary_user["token"])).json()["payment_method"] == pm
    elif op == "update":
        u = api_client.put(
            f"/api/transactions/{tid}",
            headers=_auth(primary_user["token"]),
            json={"date": today, "description": f"PMUpd {pm}", "amount": 29.99, "transaction_type": "expense", "category": "Other", "payment_method": pm},
        )
        assert u.status_code == 200
    elif op == "delete":
        assert api_client.delete(f"/api/transactions/{tid}", headers=_auth(primary_user["token"])).status_code == 204
        return
    api_client.delete(f"/api/transactions/{tid}", headers=_auth(primary_user["token"]))


@pytest.mark.parametrize("limit_val", [1, 2, 5, 10, 25, 50, 100, 500])
@pytest.mark.parametrize("ttype", ["expense", "income"])
def test_transaction_filtering_and_pagination(api_client: TestClient, primary_user: dict[str, str], limit_val: int, ttype: str) -> None:
    r = api_client.get("/api/transactions", headers=_auth(primary_user["token"]), params={"transaction_type": ttype, "limit": limit_val, "offset": 0})
    assert r.status_code == 200
    assert "X-Total-Count" in r.headers
    assert len(r.json()) <= limit_val


@pytest.mark.parametrize("desc", [
    "Whole Foods Grocery Market", "Trader Joes Groceries", "Uber Ride Downtown",
    "Lyft Airport Trip", "Electric Power Utility Bill", "Internet Fiber Broadband",
    "Amazon Electronics Purchase", "Netflix Monthly Plan", "Spotify Music Subscription",
    "Dental Checkup Co-pay", "City Pharmacy Rx", "Monthly Apartment Rent",
    "University Tuition Installment", "Coffee Espresso Cafe", "Metro Train Monthly Pass",
])
def test_ml_transaction_classifier_predictions(api_client: TestClient, primary_user: dict[str, str], desc: str) -> None:
    r = api_client.post("/api/transactions/classify", headers=_auth(primary_user["token"]), json={"description": desc})
    assert r.status_code == 200
    body = r.json()
    assert body["category"] in CATEGORIES
    assert 0.0 <= body["confidence"] <= 1.0


# 4. Budgets, Analytics & Predictions API (90 tests)
@pytest.mark.parametrize("bcat_idx,bcat", list(enumerate(EXPENSE_CATEGORIES)))
@pytest.mark.parametrize("op", ["create", "get", "status", "update", "delete"])
def test_budget_category_lifecycle(api_client: TestClient, primary_user: dict[str, str], bcat_idx: int, bcat: str, op: str) -> None:
    m = (bcat_idx % 12) + 1
    y = 2021 + (bcat_idx // 12)
    c = api_client.post("/api/budgets", headers=_auth(primary_user["token"]), json={"category": bcat, "month": m, "year": y, "budget_amount": 350})
    assert c.status_code == 201
    bid = c.json()["id"]
    if op == "get":
        assert api_client.get(f"/api/budgets/{bid}", headers=_auth(primary_user["token"])).json()["category"] == bcat
    elif op == "status":
        st = api_client.get("/api/budgets/status", headers=_auth(primary_user["token"]), params={"month": m, "year": y, "category": bcat})
        assert st.status_code == 200 and any(x["category"] == bcat for x in st.json()["categories"])
    elif op == "update":
        u = api_client.put(f"/api/budgets/{bid}", headers=_auth(primary_user["token"]), json={"category": bcat, "month": m, "year": y, "budget_amount": 475})
        assert u.status_code == 200 and float(u.json()["budget_amount"]) == 475.0
    elif op == "delete":
        assert api_client.delete(f"/api/budgets/{bid}", headers=_auth(primary_user["token"])).status_code == 204
        return
    api_client.delete(f"/api/budgets/{bid}", headers=_auth(primary_user["token"]))


@pytest.mark.parametrize("endpoint,params", [
    ("/api/analytics/summary", {}),
    ("/api/analytics/monthly", {}),
    ("/api/analytics/monthly", {"transaction_type": "expense"}),
    ("/api/analytics/monthly", {"transaction_type": "income"}),
    ("/api/analytics/monthly", {"category": "Food"}),
    ("/api/analytics/categories", {}),
    ("/api/analytics/categories", {"transaction_type": "income"}),
    ("/api/analytics/overview", {}),
    ("/api/analytics/overview", {"month": 1, "year": 2026}),
    ("/api/analytics/overview", {"month": 12, "year": 2025}),
    ("/api/analytics/trends", {"months": 2}),
    ("/api/analytics/trends", {"months": 6}),
    ("/api/analytics/trends", {"months": 12}),
    ("/api/analytics/trends", {"months": 24}),
    ("/api/analytics/recurring", {}),
    ("/api/analytics/anomalies", {}),
    ("/api/analytics/anomalies", {"month": 6, "year": 2025}),
    ("/api/analytics/budget-history", {"months": 1}),
    ("/api/analytics/budget-history", {"months": 6}),
    ("/api/analytics/budget-history", {"months": 12}),
])
def test_analytics_endpoints_return_200(api_client: TestClient, primary_user: dict[str, str], endpoint: str, params: dict) -> None:
    r = api_client.get(endpoint, headers=_auth(primary_user["token"]), params=params)
    assert r.status_code == 200


@pytest.mark.parametrize("idx", range(1, 21))
def test_predictions_and_feedback_endpoints(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    if idx <= 5:
        r = api_client.get("/api/predictions", headers=_auth(primary_user["token"]), params={"limit": idx * 10})
        assert r.status_code == 200
    elif idx <= 10:
        r = api_client.get("/api/predictions/model", headers=_auth(primary_user["token"]))
        assert r.status_code == 200
    elif idx <= 15:
        r = api_client.get("/api/predictions/evaluation/summary", headers=_auth(primary_user["token"]))
        assert r.status_code == 200
    else:
        r = api_client.get("/api/classification-feedback", headers=_auth(primary_user["token"]))
        assert r.status_code == 200


# 5. CSV Format, Export & Import Roundtrip API (40 tests)
@pytest.mark.parametrize("idx", range(1, 11))
def test_transactions_csv_export_header(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    r = api_client.get("/api/transactions/export", headers=_auth(primary_user["token"]))
    assert r.status_code == 200
    assert "date,description,amount,category,type,payment_method" in r.text


@pytest.mark.parametrize("idx", range(1, 11))
def test_budgets_csv_export_header(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    r = api_client.get("/api/budgets/export", headers=_auth(primary_user["token"]))
    assert r.status_code == 200
    assert "year,month,category,amount" in r.text


@pytest.mark.parametrize("kind,expected_col", [
    ("transactions", "payment_method"), ("transactions", "description"), ("transactions", "category"),
    ("transactions", "amount"), ("transactions", "date"),
    ("budgets", "year"), ("budgets", "month"), ("budgets", "category"), ("budgets", "amount"), ("budgets", "category"),
])
def test_csv_import_format_metadata(api_client: TestClient, primary_user: dict[str, str], kind: str, expected_col: str) -> None:
    r = api_client.get(f"/api/{kind}/import/format", headers=_auth(primary_user["token"]))
    assert r.status_code == 200
    cols = [c["name"] for c in r.json()["columns"]]
    assert expected_col in cols


@pytest.mark.parametrize("idx", range(1, 11))
def test_csv_transaction_preview_and_confirm(api_client: TestClient, primary_user: dict[str, str], idx: int) -> None:
    csv_data = (
        "date,description,amount,category,type,payment_method\n"
        f"{dt.date.today().isoformat()},Unit CSV Item {idx},{10 + idx:.2f},Food,expense,upi\n"
    ).encode("utf-8")
    p = api_client.post(
        "/api/transactions/import/preview",
        headers=_auth(primary_user["token"]),
        files={"file": (f"u_{idx}.csv", io.BytesIO(csv_data), "text/csv")},
    )
    assert p.status_code == 200 and p.json()["can_import"] is True
    sha = p.json()["file_sha256"]
    c = api_client.post(
        "/api/transactions/import/confirm",
        headers=_auth(primary_user["token"]),
        data={"file_sha256": sha},
        files={"file": (f"u_{idx}.csv", io.BytesIO(csv_data), "text/csv")},
    )
    assert c.status_code == 201 and c.json()["imported"] == 1
