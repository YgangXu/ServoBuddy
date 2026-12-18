/**
 * C0-01: the React workbench follows the existing monitor frame outlet.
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

const root = fileURLToPath(new URL("../../", import.meta.url));

test("workbench shows live simulator channels and can pause the display", {timeout: 45000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-live-"));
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
      const startup = setTimeout(() => reject(new Error("Server startup timed out: " + diagnostics)), 10000);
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
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/workbench/");
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    const stops = [];
    page.on("request", request => {
      if (request.method() === "POST" && /\/streams\/[^/]+\/stop$/.test(request.url())) stops.push(request.url());
    });
    await page.getByRole("button", {name: "开始采集"}).click();
    await page.getByText("实时连接").waitFor();
    await page.getByText(/样本 \d+/).waitFor();
    await page.getByRole("button", {name: /定位通道 speed/}).waitFor();
    await page.getByRole("button", {name: /定位通道 current/}).waitFor();
    await page.getByRole("button", {name: "暂停显示"}).click();
    await page.locator("[data-display='paused']").waitFor();
    const frozen = await page.locator("[data-last-sample]").getAttribute("data-last-sample");
    assert.ok(frozen && frozen !== "");
    await page.waitForTimeout(350);
    assert.equal(await page.locator("[data-last-sample]").getAttribute("data-last-sample"), frozen);
    await page.getByRole("button", {name: "恢复显示"}).click();
    await page.waitForFunction(previous => {
      const node = document.querySelector("[data-last-sample]");
      return node && node.getAttribute("data-last-sample") !== previous;
    }, frozen);
    await page.getByRole("button", {name: "停止监视显示"}).click();
    await page.locator("[data-display='unsubscribed']").waitFor();
    await page.locator("[data-acquisition='streaming']").waitFor();
    const held = await page.locator("[data-last-sample]").getAttribute("data-last-sample");
    await page.waitForTimeout(350);
    assert.equal(stops.length, 0);
    assert.equal(await page.locator("[data-last-sample]").getAttribute("data-last-sample"), held);
    await page.getByRole("button", {name: "开始监视显示"}).click();
    await page.locator("[data-display='following']").waitFor();
    await page.waitForFunction(previous => {
      const node = document.querySelector("[data-last-sample]");
      return node && node.getAttribute("data-last-sample") !== previous;
    }, held);
    await page.getByRole("checkbox", {name: "显示 current"}).uncheck();
    await page.getByRole("button", {name: /定位通道 current/}).waitFor({state: "detached"});
    await page.getByRole("button", {name: /定位通道 speed/}).waitFor();
    await page.reload();
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByText("实时连接").waitFor();
    await page.locator("[data-acquisition='streaming']").waitFor();
    await page.getByText(/样本 \d+–\d+/).waitFor();
    await page.getByRole("button", {name: "停止采集"}).click();
    await page.locator("[data-acquisition='stopped']").waitFor();
    assert.equal(await page.getByRole("button", {name: /HALT|RESUME|RESET/}).count(), 0);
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
