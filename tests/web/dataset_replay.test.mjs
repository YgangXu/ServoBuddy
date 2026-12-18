/**
 * Dataset replay uses the observe plot: a time slider moves the cursor,
 * and a recording longer than the cap slides the fetched window.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {chromium} from "playwright";
import {replayWindow} from "../../src/web/features/analysis/replayWindow.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("replay cursor stays inside the dataset and only slides a window past the cap", () => {
  assert.deepEqual(replayWindow(10, 10, 4), {start: 10, count: 0, cursor: 10});
  assert.deepEqual(replayWindow(0, 1000, 400), {start: 0, count: 1000, cursor: 400});
  assert.deepEqual(replayWindow(0, 1000, 5000), {start: 0, count: 1000, cursor: 999});
  assert.deepEqual(replayWindow(0, 100000, 1000, 65536), {start: 1000, count: 65536, cursor: 1000});
  assert.deepEqual(
    replayWindow(0, 100000, 90000, 65536),
    {start: 34464, count: 65536, cursor: 90000},
  );
});

function motorCsv() {
  const lines = ["t,current,voltage"];
  for (let i = 0; i < 1000; i++) {
    const t = i / 1000;
    lines.push(`${t.toFixed(3)},${Math.sin(t).toFixed(6)},${(24 + t).toFixed(6)}`);
  }
  return Buffer.from(`${lines.join("\n")}\n`);
}

test("imported dataset is marked as replay and the time slider moves the playhead", {timeout: 90000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-replay-"));
  const server = spawn(process.env.SERVOBUDDY_TEST_PYTHON || "python",
    ["-m", "servobuddy.web_server", "--port", "0", "--workspace", workspace], {
      cwd: root, env: {...process.env, PYTHONPATH: resolve(root, "src")},
    });
  let browser;
  let diagnostics = "";
  server.stderr.on("data", chunk => { diagnostics += chunk.toString(); });
  try {
    const origin = await new Promise((resolveOrigin, reject) => {
      let output = "";
      const startup = setTimeout(() => reject(new Error(`Server startup timed out: ${diagnostics}`)), 10000);
      server.on("error", error => { clearTimeout(startup); reject(error); });
      server.on("exit", code => { clearTimeout(startup); reject(new Error(`Server exited ${code}: ${diagnostics}`)); });
      server.stdout.on("data", chunk => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(startup); resolveOrigin(match[0]); }
      });
    });
    browser = await chromium.launch(process.env.SERVOBUDDY_TEST_BROWSER
      ? {executablePath: process.env.SERVOBUDDY_TEST_BROWSER} : {});
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    const writes = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (request.method() !== "GET" && request.method() !== "HEAD") writes.push(`${request.method()} ${request.url()}`);
    });
    await page.goto(`${origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByRole("button", {name: "导入数据"}).click();
    await page.locator(".import-modal input[type=file]").setInputFiles({
      name: "motor_test.csv",
      mimeType: "text/csv",
      buffer: motorCsv(),
    });
    await page.getByRole("button", {name: "上传并探测"}).click();
    await page.getByRole("button", {name: "预览与校验"}).click();
    await page.getByText(/可导入为数据集/).waitFor();
    await page.getByRole("button", {name: "提交导入"}).click();
    await page.getByText(/导入完成/).waitFor({timeout: 30000});
    const replay = page.locator("article[data-source='replay']");
    await replay.waitFor();
    await page.getByText(/^回放 · /).first().waitFor();
    const slider = page.getByLabel("回放时间");
    assert.equal(await slider.getAttribute("min"), "0");
    assert.equal(await slider.getAttribute("max"), "999");
    writes.length = 0;
    await slider.fill("400");
    await page.locator("canvas[data-playhead='400']").waitFor();
    assert.equal(writes.some(item => /\/datasets\/[^/]+$/.test(item) && item.startsWith("POST")), false);
    await page.getByRole("checkbox", {name: "x0 marker"}).check();
    const marker = await page.locator("canvas[data-playhead='400']").getAttribute("data-marker-x0");
    assert.ok(marker && marker !== "");
    await page.getByRole("tab", {name: "监视"}).click();
    await page.locator("[data-source='live']").waitFor();
    assert.equal(await page.getByLabel("回放时间").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.pid) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await rm(workspace, {recursive: true, force: true, maxRetries: 3});
  }
});
