import assert from "node:assert/strict";
import { chromium } from "playwright";

const demo = process.env.DEMO_URL ?? "http://127.0.0.1:3177/demo/";
const site = new URL("../", demo).href;
const types = [
  ["line", "Lines"], ["area", "Areas"], ["bar", "Bars"],
  ["gauge", "Gauges"], ["stat", "Value cards"], ["histogram", "Histogram"],
];
async function checkChart(scope, type) {
  const chart = scope.locator(`[data-visualization="${type}"]`);
  await chart.waitFor();
  if (type === "line" || type === "area") await chart.locator(".uplot canvas").first().waitFor();
  if (type === "bar") assert.equal(await chart.locator(".comparison-row").count(), 3);
  if (type === "gauge") assert.equal(await chart.locator("svg.gauge").count(), 3);
  if (type === "stat") assert.equal(await chart.locator(".value-card").count(), 3);
  if (type === "histogram") {
    const counts = await chart.locator(".histogram-bin").evaluateAll(bins => bins.map(bin => Number(bin.dataset.count)));
    assert.equal(counts.length, 10);
    assert.equal(counts.reduce((sum, count) => sum + count, 0), 723);
  }
}
const browser = await chromium.launch();
try {
  for (const width of [1360, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: "dark" });
    const errors = [];
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(demo).origin || url.pathname.includes("/api/")) {
        errors.push(`Unexpected request: ${url.pathname}`);
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(site);
    await page.locator("#panel-examples").scrollIntoViewIfNeeded();
    const frame = page.frameLocator("#panel-examples");
    for (const [type, label] of types) {
      await frame.getByRole("tab", { name: label, exact: true }).click();
      await checkChart(frame, type);
      assert.equal(await frame.getByRole("tab", { name: label, exact: true }).getAttribute("aria-selected"), "true");
    }
    await frame.getByRole("tab", { name: "Histogram", exact: true }).press("Home");
    await frame.getByRole("tab", { name: "Lines", exact: true }).waitFor({ state: "visible" });
    assert.equal(await frame.getByRole("tab", { name: "Lines", exact: true }).getAttribute("aria-selected"), "true");
    await page.locator("#theme-toggle").click();
    await page.waitForFunction(() => document.querySelector("#panel-examples").contentDocument.documentElement.dataset.theme === "light");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await frame.locator("body").evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.evaluate(() => localStorage.getItem("kubegraph-panels-v1")), null);
    if (width === 1360) {
      await page.goto(demo);
      const cpu = page.getByRole("region", { name: "Panel CPU by namespace", exact: true });
      await checkChart(cpu, "line");
      const expression = await cpu.locator("pre").textContent();
      assert.ok(expression);
      await page.evaluate(expression => localStorage.setItem("kubegraph-panels-v1", JSON.stringify([
        { id: "legacy", title: "CPU by namespace", expression, unit: "cores", legend: "{{namespace}}" },
      ])), expression);
      await page.reload();
      await checkChart(cpu, "line");
      for (const [type] of types) {
        await page.getByRole("button", { name: "Edit CPU by namespace", exact: true }).click();
        await page.getByLabel("Visualization").selectOption(type);
        if (type === "gauge") {
          await page.getByLabel("Gauge maximum", { exact: true }).fill("0");
          await page.getByRole("button", { name: "Run preview · 1h", exact: true }).click();
          assert.match(await page.locator(".panel-editor .error-banner").innerText(), /greater/);
          await page.getByLabel("Gauge maximum", { exact: true }).fill("1");
        }
        await page.getByRole("button", { name: "Run preview · 1h", exact: true }).click();
        await checkChart(page.locator(".panel-editor"), type);
        await page.getByRole("button", { name: "Save panel", exact: true }).click();
        await checkChart(cpu, type);
        if (type === "gauge") assert.match(await cpu.innerText(), /Outside configured range/);
        await page.reload();
        await checkChart(cpu, type);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("kubegraph-panels-v1"))[0].visualization), type);
      }
    }
    const saved = await page.evaluate(() => localStorage.getItem("kubegraph-panels-v1"));
    await page.goto(site);
    await page.getByRole("link", { name: "Docs", exact: true }).click();
    assert.match(page.url(), /\/guide\/$/);
    await page.getByRole("heading", { name: "KubeGraph Docs.", exact: true }).waitFor();
    const links = await page.locator(".docs-sidebar nav a").evaluateAll(links => links.map(link => link.getAttribute("href")));
    for (const link of links) assert.equal(await page.locator(link).count(), 1);
    await page.locator('.docs-sidebar a[href="#quickstart"]').click();
    assert.equal(new URL(page.url()).hash, "#quickstart");
    await page.locator("#panel-examples").scrollIntoViewIfNeeded();
    const docsFrame = page.frameLocator("#panel-examples");
    await docsFrame.getByRole("tab", { name: "Bars", exact: true }).click();
    await checkChart(docsFrame, "bar");
    await page.locator("#theme-toggle").click();
    const expectedTheme = await page.locator("html").getAttribute("data-theme");
    await page.waitForFunction(theme => document.querySelector("#panel-examples").contentDocument.documentElement.dataset.theme === theme, expectedTheme);
    assert.equal(await page.evaluate(() => localStorage.getItem("kubegraph-panels-v1")), saved);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`${width}px: six working examples, keyboard tabs, theme sync, offline isolation, expanded Docs/navigation${width === 1360 ? ", migration and saved visualizations" : ""}`);
  }
} finally {
  await browser.close();
}
