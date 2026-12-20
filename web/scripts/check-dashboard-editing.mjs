import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const url = process.env.DEMO_URL ?? "http://127.0.0.1:3177/demo/";
const key = "kubegraph-panels-v1";
const browser = await chromium.launch();
try {
  for (const width of [1360, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const errors = [];
    await context.route("**/*", route => {
      const request = new URL(route.request().url());
      if (request.origin !== new URL(url).origin || request.pathname.includes("/api/")) {
        errors.push(`Unexpected request: ${request.pathname}`); return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(url);
    await page.locator(".dashboard-grid .uplot canvas").first().waitFor();
    const stored = () => page.evaluate(key => localStorage.getItem(key), key);
    const download = async () => {
      const ready = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export JSON", exact: true }).click();
      const file = await ready;
      assert.equal(file.suggestedFilename(), "kubegraph-dashboard.json");
      const path = await file.path();
      assert.ok(path);
      return JSON.parse(await readFile(path, "utf8"));
    };
    const original = await download();
    assert.equal(original.panels.length, 2);
    assert.equal(await stored(), null);
    const fileInput = page.getByLabel("Dashboard JSON file", { exact: true });
    const upload = data => fileInput.setInputFiles({ name: "dashboard.json", mimeType: "application/json", buffer: Buffer.from(typeof data === "string" ? data : JSON.stringify(data)) });
    const confirm = async () => {
      await page.getByRole("button", { name: "Replace dashboard", exact: true }).click();
      await page.getByRole("dialog", { name: "Import dashboard", exact: true }).waitFor({ state: "hidden" });
    };
    await page.getByRole("button", { name: "New panel", exact: true }).click();
    await page.getByLabel("Panel title", { exact: true }).fill("Completion test");
    const query = page.getByLabel("PromQL query", { exact: true });
    await query.fill("container_cp");
    await page.getByRole("listbox", { name: "PromQL suggestions" }).waitFor();
    await query.press("ArrowDown");
    await query.press("Enter");
    assert.equal(await query.inputValue(), "container_cpu_usage_seconds_total");
    await page.waitForFunction(() => {
      const input = document.querySelector("#promql-query");
      return input.selectionStart === input.value.length;
    });
    await query.fill("sum(container_cpu_typo)");
    await query.evaluate(input => {
      const caret = "sum(container_cpu".length;
      input.setSelectionRange(caret, caret);
    });
    await query.press("ArrowLeft");
    await page.getByRole("listbox", { name: "PromQL suggestions" }).waitFor();
    await query.press("Tab");
    assert.equal(await query.inputValue(), "sum(container_cpu_usage_seconds_total)");
    await page.waitForFunction(() => {
      const input = document.querySelector("#promql-query");
      return input.selectionStart === "sum(container_cpu_usage_seconds_total".length;
    });
    await query.fill("rate(");
    await query.press("Control+Enter");
    assert.match(await page.locator(".panel-editor .error-banner").innerText(), /Unclosed.*line 1, column 5/);
    await page.getByRole("button", { name: "Save panel", exact: true }).click();
    assert.equal(await stored(), null);
    await query.fill("container_me");
    await page.getByRole("listbox", { name: "PromQL suggestions" }).waitFor();
    await query.press("Escape");
    await page.getByRole("listbox").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("dialog", { name: "Panel editor" }).count(), 1);
    await query.press("Escape");
    await page.getByRole("dialog", { name: "Panel editor" }).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "New panel", exact: true }).click();
    await page.getByLabel("Start from a query template").selectOption({ label: "Memory by namespace" });
    await page.getByLabel("Panel title", { exact: true }).fill("Memory test");
    await query.press("Control+Enter");
    await page.locator(".panel-editor .uplot canvas").first().waitFor();
    await page.getByRole("button", { name: "Save panel", exact: true }).click();
    await page.getByRole("dialog", { name: "Panel editor" }).waitFor({ state: "hidden" });
    const before = await stored();
    assert.equal(JSON.parse(before).length, 3);
    await upload("{");
    await page.getByRole("alert").filter({ hasText: "Could not import dashboard" }).waitFor();
    assert.equal(await stored(), before);
    await upload(" ".repeat(512 * 1024 + 1));
    await page.getByRole("alert").filter({ hasText: "512 KiB" }).waitFor();
    assert.equal(await stored(), before);
    const incoming = { ...original, panels: [{ ...original.panels[0], id: "imported", title: "Imported CPU", visualization: "gauge", gaugeMin: 0, gaugeMax: 6 }] };
    await upload(incoming);
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    assert.equal(await stored(), before);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.textContent.includes("Import JSON"));
    assert.equal(await stored(), before);
    await upload(incoming);
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    await confirm();
    await page.getByRole("region", { name: "Panel Imported CPU" }).locator("svg.gauge").first().waitFor();
    await page.reload();
    await page.getByRole("region", { name: "Panel Imported CPU" }).locator("svg.gauge").first().waitFor();
    assert.deepEqual((await download()).panels, incoming.panels);
    const imported = await stored();
    await upload({ ...incoming, version: 2 });
    await page.getByRole("alert").filter({ hasText: "Unsupported dashboard version" }).waitFor();
    assert.equal(await stored(), imported);
    await upload(incoming);
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    await page.evaluate(key => localStorage.setItem(key, "[]"), key);
    await page.getByRole("button", { name: "Replace dashboard", exact: true }).click();
    await page.getByRole("dialog", { name: "Import dashboard" }).getByRole("alert").waitFor();
    assert.equal(await stored(), "[]");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.reload();
    await upload({ ...incoming, panels: [] });
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    await confirm();
    assert.equal(await stored(), "[]");
    await page.evaluate(key => localStorage.setItem(key, "broken-json"), key);
    await page.reload();
    assert.equal(await page.getByRole("button", { name: "New panel", exact: true }).isDisabled(), true);
    await upload("{");
    await page.getByRole("alert").filter({ hasText: "Could not import dashboard" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "New panel", exact: true }).isDisabled(), true);
    assert.equal(await stored(), "broken-json");
    await upload(incoming);
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await stored(), "broken-json");
    await upload(incoming);
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    await confirm();
    assert.equal(await page.getByRole("button", { name: "New panel", exact: true }).isEnabled(), true);
    const restored = await stored();
    await page.evaluate(key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(name, value) {
        if (name === key) throw new DOMException("Storage full", "QuotaExceededError");
        return original.call(this, name, value);
      };
    }, key);
    await upload({ ...incoming, panels: [] });
    await page.getByRole("dialog", { name: "Import dashboard" }).waitFor();
    await page.getByRole("button", { name: "Replace dashboard", exact: true }).click();
    await page.getByRole("dialog", { name: "Import dashboard" }).getByRole("alert").waitFor();
    assert.equal(await stored(), restored);
    assert.equal(await page.locator(".dashboard-panel").count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`${width}px: completion, syntax diagnostics, keyboard preview, JSON downloads, validated imports/cancellation, persistence, corrupt storage, concurrency and quota failures`);
  }
} finally {
  await browser.close();
}
