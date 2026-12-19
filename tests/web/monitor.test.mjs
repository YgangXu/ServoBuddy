import {projectFrame, projectRuns} from "../../src/web/waveformProjection.js";
import {refreshDelay, sameFrame} from "../../src/web/features/monitor/refresh.ts";
import {crossing, windowOf} from "../../src/web/features/viewer/capture.ts";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {openAnalysisPage} from "./pages.mjs";
import {chromium} from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("browser records, replays, and redirects classic /analysis to /workbench/", {timeout: 45000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-web-"));
  const server = spawn(process.env.SERVOBUDDY_TEST_PYTHON || "python",
    ["-m", "servobuddy.web_server", "--port", "0", "--workspace", workspace], {
      cwd: root, env: {...process.env, PYTHONPATH: resolve(root, "src")},
    });
  let browser;
  let diagnostics = "";
  server.stderr.on("data", chunk => { diagnostics += chunk.toString(); });
  try {
    const origin = await new Promise((resolve, reject) => {
      let output = "";
      const startup = setTimeout(() => reject(new Error("Server startup timed out: " + diagnostics)), 10000);
      server.on("error", error => { clearTimeout(startup); reject(error); });
      server.on("exit", code => { clearTimeout(startup); reject(new Error(`Server exited ${code}: ${diagnostics}`)); });
      server.stdout.on("data", chunk => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(startup); resolve(match[0]); }
      });
    });
    browser = await chromium.launch(process.env.SERVOBUDDY_TEST_BROWSER
      ? {executablePath: process.env.SERVOBUDDY_TEST_BROWSER} : {});
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    const paints = await page.evaluate(async () => {
      const {Waveform} = await import("/waveform.js");
      const chart = new Waveform(document.createElement("canvas"), () => {});
      const seen = [];
      chart.paint = () => seen.push(chart.frame.last_sample_index);
      for (let i = 1; i <= 10; i++) chart.update({last_sample_index:i}, []);
      await new Promise(requestAnimationFrame);
      chart.update({last_sample_index:11}, []);
      chart.close();
      await new Promise(requestAnimationFrame);
      return seen;
    });
    assert.deepEqual(paints, [10]);
    await page.getByText("本地服务在线").waitFor();
    await page.getByRole("button", {name: "连接模拟器"}).click();
    await page.getByRole("button", {name: "开始数据流"}).click();
    await page.getByText(/样本 \d+/).waitFor();
    assert.equal(await page.locator("#legend span").count(), 2);

    await page.getByRole("searchbox").fill("current");
    assert.equal(await page.locator("#variables .variable").count(), 1);
    await page.getByRole("button", {name: "移除 current"}).click();
    assert.equal(await page.locator("#legend span").count(), 1);
    await page.getByRole("button", {name: "添加 current"}).click();
    assert.equal(await page.locator("#legend span").count(), 2);
    await page.getByRole("checkbox", {name: "current"}).uncheck();
    assert.equal(await page.locator("#legend span").count(), 1);
    await page.getByRole("checkbox", {name: "current"}).check();
    await page.getByRole("button", {name: "暂停显示"}).click();
    await page.getByRole("button", {name: "恢复显示"}).waitFor();
    const frozen = await page.locator("#frame-info").textContent();
    await page.waitForTimeout(250);
    assert.equal(await page.locator("#frame-info").textContent(), frozen);
    await page.getByRole("button", {name: "恢复显示"}).click();
    await page.waitForFunction(previous => document.querySelector("#frame-info").textContent !== previous, frozen);
    const canvas = page.locator("canvas");
    await canvas.click({position: {x: 120, y: 80}});
    await page.waitForFunction(() => document.querySelector("#cursor").textContent.startsWith("#"));
    await canvas.hover();
    await page.mouse.wheel(0, -120);
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + 180, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 240, box.y + 100);
    await page.mouse.up();
    await page.getByRole("button", {name: "适应窗口", exact: true}).click();

    await page.getByRole("button", {name: "开始录制"}).click();
    await page.getByRole("button", {name: "停止录制"}).waitFor();
    await page.reload();
    await page.getByRole("button", {name: "停止录制"}).waitFor();
    await page.getByRole("button", {name: "停止数据流", exact: true}).waitFor();
    await page.getByRole("button", {name: "停止录制"}).click();
    await page.getByText(/数据集 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 已完成/).waitFor();
    await page.getByRole("button", {name: "打开", exact: true}).click();
    await page.getByText("回放", {exact: true}).waitFor();
    await page.waitForFunction(() => document.querySelector("#frame-info").textContent.startsWith("样本"));
    await page.locator("#speed").selectOption(".5");
    await page.locator("#seek").fill(await page.locator("#seek").getAttribute("min"));
    await page.getByRole("button", {name: "返回实时"}).click();
    await page.locator("#mode").getByText("实时", {exact: true}).waitFor();
    await page.getByRole("button", {name: "停止数据流", exact: true}).click();
    await page.getByRole("button", {name: "开始数据流", exact: true}).waitFor();


    // Classic /analysis is removed; bookmarks redirect to the React workbench.
    const redirected = await page.goto(`${origin}/analysis`);
    assert.ok(redirected);
    assert.match(page.url(), /\/workbench\/?$/);
    await openAnalysisPage(page);
    await page.getByLabel("分析工具库").waitFor();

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

test("SB-M0-MON-001 pixel projection preserves peak order and breaks at invalid samples", () => {
  const points = [0, 12, -7, 2, 1, null, 8, 9].map((value, sample_index) =>
    ({sample_index, min:value, max:value}));
  points.push({sample_index:11, min:1, max:6});
  const runs = projectRuns(points, 0, 11, 1, 1);
  assert.deepEqual(runs.map(run => run.map(p => p.sample_index)), [[0,1,2,4],[6,7],[11]]);
  const frame = projectFrame([{points}], 0, 11, 1, 1);
  assert.equal(frame.min, -7);
  assert.equal(frame.max, 12);
  const waveform = Array.from({length:2048}, (_, i) => ({sample_index:i, min:-i, max:i}));
  const [compressed] = projectRuns(waveform, 0, 2047, 100, 1);
  assert.ok(compressed.length <= 404);
  assert.deepEqual(projectRuns(waveform, 100, 105, 400, 1)[0], waveform.slice(99,107));
});

test("refresh skips missed deadlines and distinguishes streams with equal frame ids", () => {
  assert.equal(refreshDelay(10, 30, 100), 80);
  assert.equal(refreshDelay(10, 360, 100), 50);
  const current = {stream_id:"a", frame_id:2};
  assert.equal(sameFrame(current, {...current}), true);
  assert.equal(sameFrame(current, {stream_id:"b", frame_id:2}), false);
  assert.equal(sameFrame(current, {stream_id:"a", frame_id:3}), false);
  assert.equal(sameFrame(undefined, current), false);
});

test("trigger ignores prior crossings and quality gaps, history moves every channel together", () => {
  const trigger = {id:"a", edge:"rising", level:0, after:11};
  const a = [-2,1,-1,NaN,2,-2,1];
  assert.equal(crossing(a,10,trigger),16);
  assert.equal(crossing(a,10,{...trigger,edge:"falling"}),12);
  const frame = {first_sample_index:10,last_sample_index:16,time_start_ns:100,time_end_ns:160};
  const view = windowOf({frame, data:new Map([["a",a],["b",a.map(x => 2*x)]]),hit:16}, 99, 2);
  assert.deepEqual(view.data.get("b"),[-4,2]);
  assert.equal(view.frame.time_start_ns,150);
  assert.equal(view.frame.last_sample_index,16);
});
