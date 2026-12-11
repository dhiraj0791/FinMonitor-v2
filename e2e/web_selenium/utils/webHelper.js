const fs = require("fs");
const { Builder, By, Key, until, logging } = require("selenium-webdriver");
const chrome = require("selenium-webdriver/chrome");

async function buildDriver() {
  const options = new chrome.Options();
  options.addArguments(
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--window-size=1440,900",
    "--disable-extensions",
    "--disable-background-networking"
  );

  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    options.setChromeBinaryPath(process.env.CHROME_BIN);
  }

  const prefs = new logging.Preferences();
  prefs.setLevel(logging.Type.BROWSER, logging.Level.SEVERE);
  options.setLoggingPrefs(prefs);

  let builder = new Builder().forBrowser("chrome").setChromeOptions(options);
  if (process.env.CHROMEDRIVER_PATH && fs.existsSync(process.env.CHROMEDRIVER_PATH)) {
    builder = builder.setChromeService(new chrome.ServiceBuilder(process.env.CHROMEDRIVER_PATH));
  }

  const driver = await builder.build();
  await driver.manage().setTimeouts({ implicit: 0, pageLoad: 30000, script: 15000 });
  return driver;
}

class WebHelper {
  constructor(driver, baseUrl) {
    this.driver = driver;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async _scopeRoot() {
    const dialogs = await this.driver.findElements(By.css("dialog[open]"));
    if (dialogs.length) return dialogs[dialogs.length - 1];
    return this.driver.findElement(By.tagName("body"));
  }

  async visit(routePath) {
    const clean = routePath.startsWith("/") ? routePath : `/${routePath}`;
    await this.driver.get(`${this.baseUrl}${clean}`);
    await this.driver.wait(
      async () => (await this.driver.executeScript("return document.readyState")) === "complete",
      15000
    );
  }

  async visitUnauthenticated(routePath) {
    await this.visit("/login");
    await this.clearSession();
    await this.visit(routePath);
    const clean = routePath.startsWith("/") ? routePath : `/${routePath}`;
    await this.waitPath(clean);
  }

  async reload() {
    await this.driver.navigate().refresh();
    await this.driver.wait(
      async () => (await this.driver.executeScript("return document.readyState")) === "complete",
      15000
    );
  }

  async currentPath() {
    const url = await this.driver.getCurrentUrl();
    return new URL(url).pathname;
  }

  async waitPath(expectedPath, timeoutMs = 15000) {
    await this.driver.wait(
      async () => (await this.currentPath()) === expectedPath,
      timeoutMs,
      `Expected path ${expectedPath}`
    );
  }

  async waitForText(text, timeoutMs = 15000) {
    await this.driver.wait(async () => {
      const root = await this._scopeRoot().catch(() => null);
      const bodyText = await (root
        ? root.getText().catch(() => "")
        : this.driver.findElement(By.tagName("body")).getText().catch(() => ""));
      if (bodyText.includes(text)) return true;
      const fullText = await this.driver.findElement(By.tagName("body")).getText().catch(() => "");
      return fullText.includes(text);
    }, timeoutMs, `Expected page text to contain "${text}"`);
  }

  async waitNotText(text, timeoutMs = 15000) {
    await this.driver.wait(async () => {
      const fullText = await this.driver.findElement(By.tagName("body")).getText().catch(() => "");
      return !fullText.includes(text);
    }, timeoutMs, `Expected page text NOT to contain "${text}"`);
  }

  async bodyText() {
    return this.driver.findElement(By.tagName("body")).getText();
  }

  async setField(labelText, value) {
    const relXpath = `.//label[.//span[normalize-space()='${labelText}']]//*[self::input or self::select or self::textarea]`;
    const el = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const els = await root.findElements(By.xpath(relXpath));
      for (const candidate of els) {
        if (await candidate.isDisplayed().catch(() => false)) return candidate;
      }
      return null;
    }, 12000, `Field not found: ${labelText}`);

    await this.driver.executeScript("arguments[0].scrollIntoView({block:'center'});", el);
    const inputType = ((await el.getAttribute("type")) || "").toLowerCase();
    if (inputType === "date") {
      await this.driver.executeScript(
        `
        const input = arguments[0];
        const val = arguments[1];
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(input, val); else input.value = val;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        `,
        el,
        String(value)
      );
      return el;
    }

    await el.click();
    await el.sendKeys(Key.chord(Key.CONTROL, "a"), Key.BACK_SPACE);
    await el.sendKeys(String(value));
    return el;
  }

  async selectOption(labelText, optionValueOrText) {
    const relXpath = `.//label[.//span[normalize-space()='${labelText}']]//select`;
    const sel = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const els = await root.findElements(By.xpath(relXpath));
      for (const candidate of els) {
        if (await candidate.isDisplayed().catch(() => false)) return candidate;
      }
      return null;
    }, 12000, `Select not found: ${labelText}`);

    await this.driver.executeScript("arguments[0].scrollIntoView({block:'center'});", sel);
    const optXpath = `.//option[@value='${optionValueOrText}' or normalize-space()='${optionValueOrText}']`;
    const opt = await sel.findElement(By.xpath(optXpath));
    await opt.click();
    await this.driver.executeScript("arguments[0].dispatchEvent(new Event('change', { bubbles: true }));", sel);
  }

  async selectFirstOption(labelText) {
    const relXpath = `.//label[.//span[normalize-space()='${labelText}']]//select`;
    const sel = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const els = await root.findElements(By.xpath(relXpath));
      for (const candidate of els) {
        if (await candidate.isDisplayed().catch(() => false)) return candidate;
      }
      return null;
    }, 12000, `Select not found: ${labelText}`);
    const opt = await sel.findElement(By.xpath("./option[1]"));
    await opt.click();
    await this.driver.executeScript("arguments[0].dispatchEvent(new Event('change', { bubbles: true }));", sel);
  }

  async uploadFile(localPath) {
    const input = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const els = await root.findElements(By.css("input[type='file']"));
      return els.length ? els[els.length - 1] : null;
    }, 12000, "File input not found");
    await input.sendKeys(localPath);
  }

  async clickButton(text) {
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const el = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const buttons = await root.findElements(By.tagName("button"));
      for (const b of buttons) {
        const visible = await b.isDisplayed().catch(() => false);
        if (!visible) continue;
        const t = norm(await b.getText().catch(() => ""));
        if (t === text) return b;
      }
      for (const b of buttons) {
        const visible = await b.isDisplayed().catch(() => false);
        if (!visible) continue;
        const t = norm(await b.getText().catch(() => ""));
        if (t.includes(text)) return b;
      }
      return null;
    }, 12000, `Button not found: ${text}`);
    await this.driver.executeScript("arguments[0].scrollIntoView({block:'center'});", el);
    await el.click();
  }

  async clickAriaButton(ariaLabel) {
    const el = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const els = await root.findElements(By.css(`button[aria-label='${ariaLabel}']`));
      for (const c of els) {
        if (await c.isDisplayed().catch(() => false)) return c;
      }
      return null;
    }, 12000, `Button with aria-label='${ariaLabel}' not found`);
    await this.driver.executeScript("arguments[0].scrollIntoView({block:'center'});", el);
    await el.click();
  }

  async clickLink(text) {
    const el = await this.driver.wait(
      until.elementLocated(By.xpath(`//a[normalize-space()='${text}' or contains(normalize-space(), '${text}')]`)),
      12000,
      `Link not found: ${text}`
    );
    await el.click();
  }

  async closeModal() {
    await this.clickAriaButton("Close");
    await this.waitDialogClosed();
  }

  async waitDialogClosed(timeoutMs = 12000) {
    await this.driver.wait(async () => {
      const dialogs = await this.driver.findElements(By.css("dialog[open]"));
      return dialogs.length === 0;
    }, timeoutMs, "Expected modal dialog to close");
  }

  async navigateSidebar(label) {
    const el = await this.driver.wait(
      until.elementLocated(By.xpath(`//aside//nav//a[contains(normalize-space(), '${label}')]`)),
      12000,
      `Sidebar link not found: ${label}`
    );
    await el.click();
  }

  async openUserMenu(itemText) {
    const toggle = await this.driver.wait(
      until.elementLocated(By.css("aside button[aria-expanded]")),
      12000,
      "User menu toggle not found"
    );
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      await toggle.click();
    }
    const item = await this.driver.wait(
      until.elementLocated(By.xpath(`//aside//*[self::a or self::button][normalize-space()='${itemText}' or starts-with(normalize-space(), '${itemText}')]`)),
      10000,
      `User menu item not found: ${itemText}`
    );
    await item.click();
  }

  async alertText(timeoutMs = 12000) {
    const el = await this.driver.wait(async () => {
      const root = await this._scopeRoot();
      const els = await root.findElements(By.css("[role='alert']"));
      for (const e of els) {
        if (await e.isDisplayed().catch(() => false)) {
          const t = (await e.getText().catch(() => "")).trim();
          if (t) return e;
        }
      }
      return null;
    }, timeoutMs, "Expected visible [role=alert]");
    return (await el.getText()).trim();
  }

  async localStorageGet(key) {
    return this.driver.executeScript("return window.localStorage.getItem(arguments[0]);", key);
  }

  async localStorageSet(key, val) {
    await this.driver.executeScript("window.localStorage.setItem(arguments[0], arguments[1]);", key, val);
  }

  async clearSession() {
    await this.driver.executeScript("window.localStorage.clear(); window.sessionStorage.clear();");
  }

  async setViewport(width, height) {
    await this.driver.manage().window().setRect({ width, height, x: 0, y: 0 });
  }

  async hasHorizontalOverflow() {
    return this.driver.executeScript(
      "return document.documentElement.scrollWidth > document.documentElement.clientWidth + 2;"
    );
  }

  async getSevereConsoleErrors() {
    try {
      const entries = await this.driver.manage().logs().get(logging.Type.BROWSER);
      return entries
        .filter((e) => e.level === logging.Level.SEVERE && !e.message.includes("favicon.ico"))
        .map((e) => e.message);
    } catch (_) {
      return [];
    }
  }
}

module.exports = {
  buildDriver,
  WebHelper,
  By,
  Key,
  until,
};
