import { chromium } from "playwright";
import { mkdtemp, mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const url = process.env.DEMO_URL ?? "http://127.0.0.1:3177/demo/";
const media = fileURLToPath(new URL("../../docs/media/", import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), "kubegraph-recording-"));
await mkdir(media, { recursive: true });
let browser;
try {
  browser = await chromium.launch();
  for (const theme of ["dark", "light"]) {
    const suffix = theme === "dark" ? "" : "-light";
    const context = await browser.newContext({
      viewport: { width: 1200, height: 800 }, colorScheme: theme,
      recordVideo: { dir: temporary, size: { width: 1200, height: 800 } },
    });
    await context.addInitScript(theme => {
      localStorage.setItem("kubegraph-theme", theme);
    }, theme);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const request = new URL(route.request().url());
      if (request.origin !== new URL(url).origin || request.pathname.startsWith("/api/")) {
        errors.push(`Unexpected network request: ${request.pathname}`);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(url);
    await page.locator(".dashboard-grid .uplot canvas").first().waitFor();
    await page.screenshot({ path: join(media, `panels-demo${suffix}.png`) });
    await page.waitForTimeout(1000);
    await page.getByRole("button", { name: "New panel", exact: true }).click();
    await page.getByLabel("Start from a query template").selectOption({ label: "Pod inventory by namespace" });
    await page.getByLabel("Panel title", { exact: true }).fill("");
    await page.getByLabel("Panel title", { exact: true }).pressSequentially("Pods by namespace", { delay: 65 });
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Run preview · 1h", exact: true }).click();
    await page.locator(".panel-editor .uplot canvas").waitFor();
    await page.waitForTimeout(1700);
    await page.getByRole("button", { name: "Save panel", exact: true }).click();
    await page.getByRole("region", { name: "Panel Pods by namespace", exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(1600);
    await page.getByRole("button", { name: "7d", exact: true }).click();
    await page.waitForTimeout(1300);
    await page.reload();
    await page.getByRole("region", { name: "Panel Pods by namespace", exact: true }).waitFor();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("kubegraph-panels-v1")));
    if (saved.length !== 3 || !saved.some(p => p.title === "Pods by namespace")) throw new Error("Created panel did not survive reload");
    await page.getByRole("button", { name: "Edit Pods by namespace", exact: true }).click();
    await page.getByLabel("Panel title", { exact: true }).fill("Pod count");
    await page.getByRole("button", { name: "Save panel", exact: true }).click();
    await page.getByRole("button", { name: "Delete Pod count", exact: true }).click();
    await page.getByRole("button", { name: "Delete panel", exact: true }).click();
    const remaining = await page.evaluate(() => JSON.parse(localStorage.getItem("kubegraph-panels-v1")));
    if (remaining.length !== 2) throw new Error("Panel delete failed");
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await page.getByRole("button", { name: "Inspect payment-worker-7c8f9d-ax2kt", exact: true }).click();
    await page.locator(".detail-drawer .uplot canvas").first().waitFor();
    await page.waitForTimeout(1700);
    await page.getByRole("button", { name: "Close pod detail", exact: true }).click();
    await page.getByRole("button", { name: "My dashboard", exact: true }).click();
    await page.locator(".dashboard-grid .uplot canvas").first().waitFor();
    await page.waitForTimeout(1400);
    if (errors.length) throw new Error(errors.join("\n"));
    const video = page.video();
    await context.close();
    const input = await video.path();
    const output = join(media, `panels-demo${suffix}.gif`);
    const encode = (fps, colors) => {
      const filter = `fps=${fps},scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;
      const result = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", input, "-filter_complex", filter, "-loop", "0", output], { stdio: "inherit" });
      if (result.status !== 0) throw new Error("GIF encoding failed; ffmpeg is required");
    };
    encode(10, 128);
    if ((await stat(output)).size > 5 * 1024 ** 2) encode(6, 96);
    const bytes = (await stat(output)).size;
    if (bytes > 5 * 1024 ** 2) throw new Error("GIF exceeds the 5 MiB website budget");
    console.log(`${theme}: recorded create/preview/save/reload/edit/delete and pod inspection; GIF ${(bytes / 1024 ** 2).toFixed(2)} MiB`);
  }
} finally {
  await browser?.close();
  await rm(temporary, { recursive: true, force: true });
}
