const assert = require("assert");
const { getContext, registerUserViaApi, loginInBrowser } = require("../utils/suiteContext");
const { By } = require("../utils/webHelper");

const CATEGORIES = [
  "Food", "Transportation", "Bills", "Shopping", "Entertainment",
  "Healthcare", "Rent", "Education", "Salary", "Investment", "Other",
];
const EXPENSE_CATEGORIES = CATEGORIES.filter((c) => c !== "Salary");
const PAYMENT_METHODS = ["cash", "debit_card", "credit_card", "bank_transfer", "upi", "other"];

describe("Web Matrix & Boundary Verification (269 Cases)", function () {
  this.timeout(120000);

  let userA;
  let userB;
  const today = new Date().toISOString().slice(0, 10);

  before(async function () {
    userA = await registerUserViaApi({ prefix: "matA", name: "Matrix User A" });
    userB = await registerUserViaApi({ prefix: "matB", name: "Matrix User B" });
  });

  async function browserFetch(method, endpoint, body = null, token = null, contentType = "application/json") {
    const { driver, server } = getContext();
    return driver.executeAsyncScript(
      function (url, m, payload, tok, ctype, cb) {
        const headers = {};
        if (tok) headers["Authorization"] = "Bearer " + tok;
        if (payload !== null && ctype) headers["Content-Type"] = ctype;
        fetch(url, { method: m, headers: headers, body: payload })
          .then(async (res) => {
            const txt = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(txt); } catch (_) {}
            cb({ status: res.status, json: parsed, text: txt, headers: { xTotal: res.headers.get("X-Total-Count"), xcto: res.headers.get("X-Content-Type-Options"), xfo: res.headers.get("X-Frame-Options") } });
          })
          .catch((e) => cb({ status: 0, error: String(e) }));
      },
      `${server.apiUrl}${endpoint}`,
      method,
      body === null ? null : typeof body === "string" ? body : JSON.stringify(body),
      token,
      contentType
    );
  }

  describe("Web Matrix — Route & Session Guards", function () {
    const protectedRoutes = [
      "/dashboard", "/budgets", "/transactions", "/analytics",
      "/predictions", "/profile", "/review/classification-feedback", "/",
    ];
    for (const r of protectedRoutes) {
      it(`redirects unauthenticated visitor from ${r} to /login`, async function () {
        const { web } = getContext();
        await web.visit("/login");
        await web.clearSession();
        await web.visit(r);
        await web.waitPath("/login");
      });
    }

    for (const r of protectedRoutes.slice(0, 6)) {
      it(`evicts forged JWT bearer token visiting ${r} back to /login`, async function () {
        const { web } = getContext();
        await web.visit("/login");
        await web.localStorageSet("access_token", "invalid.jwt.payload");
        await web.visit(r);
        await web.waitPath("/login");
      });
    }

    for (const [route, text] of [
      ["/login", "Sign in"],
      ["/register", "First name"],
      ["/forgot-password", "Email address"],
    ]) {
      it(`renders public auth page ${route} with expected form label "${text}"`, async function () {
        const { web } = getContext();
        await web.visitUnauthenticated(route);
        await web.waitForText(text);
      });
    }

    for (const badRoute of ["/missing-page", "/old/dashboard", "/v1/unknown"]) {
      it(`redirects unknown SPA route ${badRoute} cleanly to /login when unauthenticated`, async function () {
        const { web } = getContext();
        await web.visit("/login");
        await web.clearSession();
        await web.visit(badRoute);
        await web.waitPath("/login");
      });
    }

    after(async function () {
      // Intentional unauthenticated/forged-JWT guard tests trigger 401 responses; clear buffer before UI DOM suite.
      await getContext().web.getSevereConsoleErrors();
    });
  });

  describe("Web Matrix — UI DOM, Assets & Responsive Viewports", function () {
    const appRoutes = ["/dashboard", "/budgets", "/transactions", "/analytics", "/predictions", "/profile"];

    for (const route of appRoutes) {
      it(`renders <aside> sidebar navigation landmark cleanly on ${route}`, async function () {
        const { driver, web } = getContext();
        await loginInBrowser(userA);
        if (route !== "/dashboard") {
          await web.visit(route);
          await web.waitPath(route);
        }
        await driver.wait(
          async () =>
            (await driver.findElements(By.css("aside nav a"))).length >= 5 &&
            (await driver.findElements(By.css("main h1, main h2"))).length >= 1,
          15000,
          `Expected hydrated AppLayout shell on ${route}`
        );
        const count = (await driver.findElements(By.css("aside nav a"))).length;
        assert(count >= 5, `Expected >=5 sidebar links on ${route}, got ${count}`);
      });

      it(`renders non-empty <main> region cleanly on ${route}`, async function () {
        const { driver, web } = getContext();
        if ((await web.currentPath()) !== route) {
          await web.visit(route);
          await web.waitPath(route);
        }
        await driver.wait(async () => (await driver.findElements(By.css("main"))).length > 0, 10000);
        const txt = await driver.findElement(By.css("main")).getText();
        assert(txt.trim().length > 10, `Expected non-empty <main> on ${route}`);
      });

      it(`loads all visible <img> elements cleanly without broken assets on ${route}`, async function () {
        const { driver, web } = getContext();
        if ((await web.currentPath()) !== route) await web.visit(route);
        const broken = await driver.executeScript(
          "return Array.from(document.querySelectorAll('img')).filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src);"
        );
        assert.strictEqual(broken.length, 0, `Broken images on ${route}: ${broken.join(",")}`);
      });

      it(`renders semantic heading elements (h1/h2) on ${route}`, async function () {
        const { driver, web } = getContext();
        if ((await web.currentPath()) !== route) await web.visit(route);
        await driver.wait(async () => (await driver.findElements(By.css("main h1, main h2"))).length >= 1, 10000);
        const headings = (await driver.findElements(By.css("main h1, main h2"))).length;
        assert(headings >= 1, `Expected semantic heading on ${route}`);
      });

      it(`emits zero SEVERE console errors while interacting with ${route}`, async function () {
        const { web } = getContext();
        const errs = await web.getSevereConsoleErrors();
        assert.strictEqual(errs.length, 0, `SEVERE errors on ${route}: ${errs.join("; ")}`);
      });
    }

    const viewports = [
      [360, 640], [390, 844], [768, 1024], [1024, 768], [1280, 800], [1440, 900],
    ];
    for (const route of ["/dashboard", "/budgets", "/transactions", "/analytics", "/profile"]) {
      for (const [w, h] of viewports) {
        it(`avoids horizontal overflow on ${route} at ${w}x${h}`, async function () {
          const { web } = getContext();
          if ((await web.currentPath()) !== route) {
            await loginInBrowser(userA);
            await web.visit(route);
          }
          await web.setViewport(w, h);
          assert.strictEqual(await web.hasHorizontalOverflow(), false, `Horizontal overflow at ${w}x${h} on ${route}`);
        });
      }
    }

    after(async function () {
      await getContext().web.setViewport(1440, 900);
    });
  });

  describe("Web Matrix — Categories, Payment Methods & Budgets", function () {
    let txnModalOpened = false;
    let budgetModalOpened = false;

    for (const cat of CATEGORIES) {
      it(`includes transaction category "${cat}" in UI Add transaction modal`, async function () {
        const { driver, web } = getContext();
        if (!txnModalOpened) {
          await loginInBrowser(userA);
          await web.visit("/transactions");
          await web.clickButton("Add transaction");
          txnModalOpened = true;
        }
        const opts = await driver.executeScript(
          "return Array.from(document.querySelectorAll('dialog[open] select[name=\"category\"] option')).map(o => o.value);"
        );
        assert(opts.includes(cat), `Missing category option ${cat}`);
      });
    }

    for (const pm of PAYMENT_METHODS) {
      it(`includes payment method "${pm}" in UI Add transaction modal`, async function () {
        const { driver } = getContext();
        const opts = await driver.executeScript(
          "return Array.from(document.querySelectorAll('dialog[open] select[name=\"payment_method\"] option')).map(o => o.value);"
        );
        assert(opts.includes(pm), `Missing payment option ${pm}`);
      });
    }

    for (const bcat of EXPENSE_CATEGORIES) {
      it(`includes budgetable expense category "${bcat}" in UI Add budget modal`, async function () {
        const { driver, web } = getContext();
        if (txnModalOpened) {
          await web.closeModal();
          txnModalOpened = false;
        }
        if (!budgetModalOpened) {
          await web.visit("/budgets");
          await web.clickButton("Add budget");
          budgetModalOpened = true;
        }
        const opts = await driver.executeScript(
          "return Array.from(document.querySelectorAll('dialog[open] select[name=\"category\"] option')).map(o => o.value);"
        );
        assert(opts.includes(bcat), `Missing budget category option ${bcat}`);
      });
    }

    it(`excludes "Salary" from UI Add budget category dropdown`, async function () {
      const { driver, web } = getContext();
      const opts = await driver.executeScript(
        "return Array.from(document.querySelectorAll('dialog[open] select[name=\"category\"] option')).map(o => o.value);"
      );
      assert(!opts.includes("Salary"), "Salary must not be in budget category dropdown");
      if (budgetModalOpened) {
        await web.closeModal();
        budgetModalOpened = false;
      }
    });

    for (const cat of CATEGORIES) {
      const createdIds = {};
      it(`persists ${cat} transaction via browser fetch POST /api/transactions`, async function () {
        const ttype = cat === "Salary" || cat === "Investment" ? "income" : "expense";
        const res = await browserFetch(
          "POST",
          "/api/transactions",
          { date: today, description: `Matrix ${cat}`, amount: 25.5, transaction_type: ttype, category: cat, payment_method: "credit_card" },
          userA.token
        );
        assert.strictEqual(res.status, 201, `Create ${cat} failed: ${res.text}`);
        createdIds[cat] = res.json.id;
      });

      it(`retrieves ${cat} transaction cleanly by category filter`, async function () {
        const res = await browserFetch("GET", `/api/transactions?category=${encodeURIComponent(cat)}&limit=50`, null, userA.token);
        assert.strictEqual(res.status, 200);
        assert(res.json.some((x) => x.id === createdIds[cat]), `Expected ${cat} transaction id ${createdIds[cat]} in filtered GET`);
        await browserFetch("DELETE", `/api/transactions/${createdIds[cat]}`, null, userA.token);
      });
    }

    for (const pm of PAYMENT_METHODS) {
      const pmIds = {};
      it(`creates transaction with payment_method="${pm}"`, async function () {
        const res = await browserFetch(
          "POST",
          "/api/transactions",
          { date: today, description: `PM ${pm}`, amount: 12.0, transaction_type: "expense", category: "Other", payment_method: pm },
          userA.token
        );
        assert.strictEqual(res.status, 201);
        assert.strictEqual(res.json.payment_method, pm);
        pmIds[pm] = res.json.id;
      });

      it(`verifies persisted payment_method="${pm}" on single-item GET and cleanup`, async function () {
        const g = await browserFetch("GET", `/api/transactions/${pmIds[pm]}`, null, userA.token);
        assert.strictEqual(g.status, 200);
        assert.strictEqual(g.json.payment_method, pm);
        const del = await browserFetch("DELETE", `/api/transactions/${pmIds[pm]}`, null, userA.token);
        assert.strictEqual(del.status, 204);
      });
    }

    EXPENSE_CATEGORIES.forEach((bcat, idx) => {
      const monthNum = (idx % 12) + 1;
      const budgetState = {};
      it(`creates monthly budget for category ${bcat}`, async function () {
        const res = await browserFetch(
          "POST",
          "/api/budgets",
          { category: bcat, month: monthNum, year: 2025, budget_amount: 300 },
          userA.token
        );
        assert.strictEqual(res.status, 201, `Budget create ${bcat} failed: ${res.text}`);
        budgetState.id = res.json.id;
      });

      it(`reports budget status cleanly for ${bcat}`, async function () {
        const st = await browserFetch("GET", `/api/budgets/status?month=${monthNum}&year=2025&category=${encodeURIComponent(bcat)}`, null, userA.token);
        assert.strictEqual(st.status, 200);
        assert(st.json.categories.some((c) => c.category === bcat));
      });

      it(`updates budget amount cleanly via PUT /api/budgets for ${bcat}`, async function () {
        const upd = await browserFetch(
          "PUT",
          `/api/budgets/${budgetState.id}`,
          { category: bcat, month: monthNum, year: 2025, budget_amount: 450 },
          userA.token
        );
        assert.strictEqual(upd.status, 200);
        assert.strictEqual(Number(upd.json.budget_amount), 450);
      });

      it(`deletes budget cleanly via DELETE /api/budgets for ${bcat}`, async function () {
        const del = await browserFetch("DELETE", `/api/budgets/${budgetState.id}`, null, userA.token);
        assert.strictEqual(del.status, 204);
      });
    });

    for (const sampleDesc of [
      "Whole Foods Grocery Market",
      "Uber Airport Transfer",
      "Netflix Monthly Subscription",
      "Electric Power Utility Bill",
      "City Pharmacy Prescription",
      "University Tuition Payment",
      "Monthly Apartment Lease Rent",
    ]) {
      it(`classifies expense description "${sampleDesc}" via ML endpoint`, async function () {
        const res = await browserFetch("POST", "/api/transactions/classify", { description: sampleDesc }, userA.token);
        assert.strictEqual(res.status, 200);
        assert(CATEGORIES.includes(res.json.category), `Unexpected category ${res.json.category}`);
        assert(res.json.confidence >= 0 && res.json.confidence <= 1);
      });
    }
  });

  describe("Web Matrix — API Security, Boundaries & Isolation", function () {
    const privateGets = [
      ["GET", "/api/auth/me"],
      ["PUT", "/api/auth/me"],
      ["POST", "/api/auth/change-password"],
      ["POST", "/api/auth/delete-account"],
      ["GET", "/api/transactions"],
      ["POST", "/api/transactions"],
      ["GET", "/api/transactions/export"],
      ["POST", "/api/transactions/classify"],
      ["GET", "/api/budgets"],
      ["POST", "/api/budgets"],
      ["GET", "/api/budgets/status"],
      ["GET", "/api/budgets/export"],
      ["GET", "/api/analytics/overview"],
      ["GET", "/api/analytics/anomalies"],
      ["GET", "/api/predictions"],
      ["GET", "/api/classification-feedback"],
    ];

    for (const [m, p] of privateGets) {
      it(`rejects unauthenticated ${m} ${p} with 401`, async function () {
        const res = await browserFetch(m, p, m === "GET" ? null : {});
        assert.strictEqual(res.status, 401);
      });
    }

    for (const [m, p] of privateGets.slice(0, 12)) {
      it(`rejects invalid Bearer JWT on ${m} ${p} with 401`, async function () {
        const res = await browserFetch(m, p, m === "GET" ? null : {}, "invalid.token.sig");
        assert.strictEqual(res.status, 401);
      });
    }

    const badTxns = [
      ["zero amount", { date: today, description: "Test", amount: 0, transaction_type: "expense", category: "Food" }],
      ["negative amount", { date: today, description: "Test", amount: -10, transaction_type: "expense", category: "Food" }],
      ["invalid category", { date: today, description: "Test", amount: 10, transaction_type: "expense", category: "SpaceTravel" }],
      ["invalid transaction_type", { date: today, description: "Test", amount: 10, transaction_type: "refund", category: "Food" }],
      ["invalid payment_method", { date: today, description: "Test", amount: 10, transaction_type: "expense", category: "Food", payment_method: "crypto" }],
      ["invalid date format", { date: "11-12-2026", description: "Test", amount: 10, transaction_type: "expense", category: "Food" }],
      ["empty description", { date: today, description: "", amount: 10, transaction_type: "expense", category: "Food" }],
      ["whitespace description", { date: today, description: "   ", amount: 10, transaction_type: "expense", category: "Food" }],
      ["overlong description", { date: today, description: "x".repeat(300), amount: 10, transaction_type: "expense", category: "Food" }],
      ["missing amount", { date: today, description: "Test", transaction_type: "expense", category: "Food" }],
    ];
    for (const [label, body] of badTxns) {
      it(`rejects invalid transaction payload (${label}) with 422`, async function () {
        const res = await browserFetch("POST", "/api/transactions", body, userA.token);
        assert.strictEqual(res.status, 422);
      });
    }

    const badBudgets = [
      ["Salary category", { category: "Salary", month: 1, year: 2026, budget_amount: 500 }],
      ["month 0", { category: "Food", month: 0, year: 2026, budget_amount: 500 }],
      ["month 13", { category: "Food", month: 13, year: 2026, budget_amount: 500 }],
      ["year 1999", { category: "Food", month: 5, year: 1999, budget_amount: 500 }],
      ["year 2101", { category: "Food", month: 5, year: 2101, budget_amount: 500 }],
      ["zero budget", { category: "Food", month: 5, year: 2026, budget_amount: 0 }],
      ["negative budget", { category: "Food", month: 5, year: 2026, budget_amount: -20 }],
      ["unknown category", { category: "UnknownCat", month: 5, year: 2026, budget_amount: 200 }],
      ["missing amount", { category: "Food", month: 5, year: 2026 }],
      ["non-numeric amount", { category: "Food", month: 5, year: 2026, budget_amount: "abc" }],
    ];
    for (const [label, body] of badBudgets) {
      it(`rejects invalid budget payload (${label}) with 422`, async function () {
        const res = await browserFetch("POST", "/api/budgets", body, userA.token);
        assert.strictEqual(res.status, 422);
      });
    }

    const badAuth = [
      ["POST", "/api/auth/login", () => ({ email: "bad", password: "" }), 422],
      ["POST", "/api/auth/login", () => ({ email: userA.email, password: "WrongPassword!" }), 401],
      ["POST", "/api/auth/register/start", () => ({ first_name: "A", last_name: "B", email: "not-an-email" }), 422],
      ["POST", "/api/auth/register/start", () => ({ first_name: "", last_name: "B", email: "valid@example.com" }), 422],
      ["POST", "/api/auth/register/verify", () => ({ email: "valid@example.com", code: "12" }), 422],
      ["POST", "/api/auth/forgot-password/start", () => ({ email: "bad-email" }), 422],
      ["PUT", "/api/auth/me", () => ({ name: "" }), 422],
      ["POST", "/api/auth/change-password", () => ({ current_password: "wrong", new_password: "123" }), 422],
    ];
    for (const [m, p, makeBody, expectedStatus] of badAuth) {
      it(`validates auth error ${expectedStatus} on ${m} ${p}`, async function () {
        const res = await browserFetch(m, p, makeBody(), userA.token);
        assert.strictEqual(res.status, expectedStatus);
      });
    }

    let privTxnId = null;
    let privBudgetId = null;
    it("seeds private resources for cross-user isolation checks", async function () {
      const t = await browserFetch(
        "POST",
        "/api/transactions",
        { date: today, description: "Private Secret", amount: 50, transaction_type: "expense", category: "Food" },
        userA.token
      );
      assert.strictEqual(t.status, 201);
      privTxnId = t.json.id;

      const b = await browserFetch(
        "POST",
        "/api/budgets",
        { category: "Bills", month: 1, year: 2024, budget_amount: 100 },
        userA.token
      );
      assert.strictEqual(b.status, 201);
      privBudgetId = b.json.id;
    });

    for (const [label, fn] of [
      ["user B GET transaction -> 404", () => browserFetch("GET", `/api/transactions/${privTxnId}`, null, userB.token)],
      ["user B PUT transaction -> 404", () => browserFetch("PUT", `/api/transactions/${privTxnId}`, { date: today, description: "Hack", amount: 1, transaction_type: "expense", category: "Food" }, userB.token)],
      ["user B DELETE transaction -> 404", () => browserFetch("DELETE", `/api/transactions/${privTxnId}`, null, userB.token)],
      ["user B GET budget -> 404", () => browserFetch("GET", `/api/budgets/${privBudgetId}`, null, userB.token)],
      ["user B PUT budget -> 404", () => browserFetch("PUT", `/api/budgets/${privBudgetId}`, { category: "Bills", month: 1, year: 2024, budget_amount: 1 }, userB.token)],
      ["user B DELETE budget -> 404", () => browserFetch("DELETE", `/api/budgets/${privBudgetId}`, null, userB.token)],
    ]) {
      it(`enforces tenant isolation: ${label}`, async function () {
        const res = await fn();
        assert.strictEqual(res.status, 404);
      });
    }

    it("enforces reviewer RBAC 403 on GET /api/review/classification-feedback", async function () {
      const res = await browserFetch("GET", "/api/review/classification-feedback", null, userA.token);
      assert.strictEqual(res.status, 403);
    });

    it("enforces reviewer RBAC 403 on GET /api/review/feedback-analytics", async function () {
      const res = await browserFetch("GET", "/api/review/feedback-analytics", null, userA.token);
      assert.strictEqual(res.status, 403);
    });

    it("cleans up isolated resources after checks", async function () {
      await browserFetch("DELETE", `/api/transactions/${privTxnId}`, null, userA.token);
      await browserFetch("DELETE", `/api/budgets/${privBudgetId}`, null, userA.token);
    });

    for (const [label, pathUrl, expectedField] of [
      ["GET /api/health returns ok", "/api/health", "ok"],
      ["GET /api/ready returns ready checks", "/api/ready", "ready"],
      ["GET /api/transactions/import/format includes columns", "/api/transactions/import/format", "date"],
      ["GET /api/budgets/import/format includes columns", "/api/budgets/import/format", "amount"],
      ["GET /api/analytics/overview returns expenses", "/api/analytics/overview", "expenses"],
      ["GET /api/analytics/trends returns array", "/api/analytics/trends", "["],
      ["GET /api/analytics/recurring returns array", "/api/analytics/recurring", "["],
      ["GET /api/analytics/budget-history returns array", "/api/analytics/budget-history", "["],
      ["GET /api/predictions/model returns info", "/api/predictions/model", "model_name"],
      ["GET /api/transactions exposes X-Total-Count header", "/api/transactions?limit=5", "["],
      ["GET /api/health sets X-Content-Type-Options nosniff", "/api/health", "ok"],
      ["GET /api/health sets X-Frame-Options DENY", "/api/health", "ok"],
      ["GET /api/transactions/export returns CSV headers", "/api/transactions/export", "date,description,amount"],
      ["GET /api/classification-feedback returns list", "/api/classification-feedback", "["],
    ]) {
      it(`verifies live endpoint contract: ${label}`, async function () {
        const { server } = getContext();
        const tok = pathUrl.includes("/health") || pathUrl.includes("/ready") ? null : userA.token;
        if (label.includes("nosniff") || label.includes("X-Frame-Options")) {
          const raw = await server.apiRaw("GET", pathUrl, null, tok);
          assert.strictEqual(raw.status, 200);
          if (label.includes("nosniff")) assert.strictEqual(raw.headers.get("x-content-type-options"), "nosniff");
          if (label.includes("X-Frame-Options")) assert.strictEqual(raw.headers.get("x-frame-options"), "DENY");
          assert(raw.text.includes(expectedField));
          return;
        }
        const res = await browserFetch("GET", pathUrl, null, tok);
        assert.strictEqual(res.status, 200, `${pathUrl} returned ${res.status}: ${res.text}`);
        if (label.includes("X-Total-Count")) assert(res.headers.xTotal !== null);
        assert(res.text.includes(expectedField));
      });
    }
  });
});
