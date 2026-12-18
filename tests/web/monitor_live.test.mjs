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
    const recordings = [];
    page.on("request", request => {
      if (request.method() === "POST" && /\/streams\/[^/]+\/stop$/.test(request.url())) stops.push(request.url());
      if (request.method() === "POST" && /\/projects\/[^/]+\/datasets$/.test(request.url())) {
        recordings.push(request.postData() || "");
      }
    });
    assert.equal(await page.getByRole("button", {name: "开始录制"}).isDisabled(), true);
    await page.getByRole("button", {name: "开始采集"}).click();
    await page.getByText("实时连接").waitFor();
    await page.getByText(/样本 \d+/).waitFor();
    await page.getByRole("button", {name: /定位通道 speed/}).waitFor();
    await page.getByRole("button", {name: /定位通道 current/}).waitFor();
    const directory = page.locator(".variable-directory");
    const directoryText = await directory.innerText();
    assert.match(directoryText, /speed/);
    assert.match(directoryText, /rad\/s · Simulator/);
    assert.match(directoryText, /current/);
    assert.match(directoryText, /A · Simulator/);
    assert.doesNotMatch(directoryText, /ELF|DWARF|0x/);
    const speedName = directory.getByRole("button", {name: "speed", exact: true});
    const speedBox = page.getByRole("checkbox", {name: "显示 speed"});
    assert.equal(await speedBox.isChecked(), true);
    await speedName.click();
    assert.equal(await speedName.getAttribute("aria-pressed"), "true");
    assert.equal(await speedBox.isChecked(), true);
    await speedName.click();
    assert.equal(await speedName.getAttribute("aria-pressed"), "false");
    assert.equal(await speedBox.isChecked(), true);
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
    const canvas = page.locator('.chart-panel[data-panel-id="live-monitor"] canvas');
    assert.equal(await page.getByRole("checkbox", {name: "x0 marker"}).isDisabled(), true);
    assert.equal(await page.getByRole("checkbox", {name: "x1 marker"}).isDisabled(), true);
    await canvas.hover();
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(400);
    assert.equal(await canvas.getAttribute("data-view"), "follow");
    assert.equal(await canvas.getAttribute("data-zoom"), "1");
    await page.getByRole("button", {name: "暂停显示"}).click();
    await page.locator("[data-display='paused']").waitFor();
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && node.getAttribute("data-view") === "inspect";
    });
    const plot = await canvas.boundingBox();
    assert.ok(plot);
    assert.equal(await page.getByRole("checkbox", {name: "x0 marker"}).isDisabled(), false);
    await page.getByRole("checkbox", {name: "x0 marker"}).check();
    await page.getByRole("checkbox", {name: "x1 marker"}).check();
    await page.waitForFunction(() => {
      const text = document.querySelector(".cursor-readout")?.getAttribute("data-cursor") || "";
      return text.includes("x0 ") && text.includes("x1 ") && text.includes("x1-x0 ");
    });
    const readout = await page.locator(".cursor-readout").getAttribute("data-cursor");
    assert.match(readout, /x0 \d+\.\d{5} s/);
    assert.match(readout, /speed/);
    assert.match(readout, /x1-x0 -?\d+\.\d{5} s/);
    const beforeX0 = await canvas.getAttribute("data-marker-x0");
    assert.ok(beforeX0);
    const x0px = 52 + (plot.width - 65) / 3;
    await page.mouse.move(plot.x + x0px, plot.y + plot.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(plot.x + x0px + 48, plot.y + plot.height * 0.5);
    await page.mouse.up();
    assert.notEqual(await canvas.getAttribute("data-marker-x0"), beforeX0);
    await page.getByRole("checkbox", {name: "x0 marker"}).uncheck();
    await page.getByRole("checkbox", {name: "x1 marker"}).uncheck();
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && node.getAttribute("data-marker-x0") === "" && node.getAttribute("data-marker-x1") === "";
    });
    await page.mouse.move(plot.x + plot.width * 0.5, plot.y + plot.height * 0.45);
    await page.mouse.wheel(0, -240);
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && Number(node.getAttribute("data-zoom")) > 1;
    });
    const zoomed = await canvas.getAttribute("data-zoom");
    await page.waitForTimeout(400);
    assert.equal(await canvas.getAttribute("data-zoom"), zoomed);
    await page.mouse.move(plot.x + plot.width * 0.4, plot.y + plot.height * 0.45);
    await page.mouse.down();
    await page.mouse.move(plot.x + plot.width * 0.7, plot.y + plot.height * 0.45);
    await page.mouse.up();
    assert.ok(Number(await canvas.getAttribute("data-offset")) > 0);
    await page.getByRole("checkbox", {name: "显示 current"}).uncheck();
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && node.getAttribute("data-zoom") === "1" && node.getAttribute("data-offset") === "0";
    });
    await page.getByRole("checkbox", {name: "显示 current"}).check();
    await page.mouse.move(plot.x + plot.width * 0.5, plot.y + plot.height * 0.45);
    await page.mouse.wheel(0, -240);
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && Number(node.getAttribute("data-zoom")) > 1;
    });
    await canvas.dblclick({position: {x: plot.width * 0.45, y: plot.height * 0.4}});
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && node.getAttribute("data-zoom") === "1";
    });
    await page.mouse.move(plot.x + plot.width * 0.5, plot.y + plot.height * 0.45);
    await page.mouse.wheel(0, -240);
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && Number(node.getAttribute("data-zoom")) > 1;
    });
    await page.getByRole("tab", {name: "图形"}).click();
    await page.getByRole("button", {name: "适应窗口"}).click();
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && node.getAttribute("data-zoom") === "1" && node.getAttribute("data-offset") === "0";
    });
    await page.getByRole("button", {name: "恢复显示"}).click();
    await page.locator("[data-display='following']").waitFor();
    await page.waitForFunction(() => {
      const node = document.querySelector('.chart-panel[data-panel-id="live-monitor"] canvas');
      return node && node.getAttribute("data-view") === "follow" && node.getAttribute("data-zoom") === "1";
    });
    await page.getByRole("checkbox", {name: "显示 current"}).uncheck();
    await page.getByRole("button", {name: /定位通道 current/}).waitFor({state: "detached"});
    await page.getByRole("button", {name: /定位通道 speed/}).waitFor();
    assert.equal(await page.getByRole("checkbox", {name: "显示 speed"}).isChecked(), true);
    await page.getByRole("button", {name: "开始录制"}).click();
    await page.locator("[data-recording='recording']").waitFor();
    assert.equal(await page.getByRole("checkbox", {name: "显示 current"}).isChecked(), false);
    assert.equal(recordings.length, 1);
    assert.equal(JSON.parse(recordings[0]).channel_ids, undefined);
    await page.getByRole("button", {name: "停止录制"}).click();
    await page.locator("[data-recording='idle']").waitFor();
    await page.locator("[data-acquisition='streaming']").waitFor();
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
