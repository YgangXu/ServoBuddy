/**
 * MCUViewer 1.1.0 analog statistics: held-sample index, whole buffer when
 * the indices match, and population stddev. The observe chart reads raw samples.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {stopServer} from "./stop_server.mjs";
import {openAnalysisPage} from "./pages.mjs";
import {chromium} from "playwright";
import {analogInterval, indexFromTime, readSampleValues} from "../../src/web/features/analysis/intervalStats.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("index lookup uses the last sample once the search reaches the end", () => {
  assert.equal(indexFromTime([], 1), 0);
  assert.equal(indexFromTime([0, 1, 2], -1), 2);
  assert.equal(indexFromTime([0, 1, 2], 0.5), 0);
  assert.equal(indexFromTime([0, 1, 2], 2), 2);
  assert.equal(indexFromTime([0, 1, 2], 9), 2);
});

test("analog statistics use the held sample and the whole buffer when the range is off", () => {
  const samples = [
    {time: 0, value: 1},
    {time: 1, value: 2},
    {time: 2, value: 3},
    {time: 3, value: 6},
  ];
  const whole = analogInterval(samples, 0, 0, false);
  assert.equal(whole.min, 1);
  assert.equal(whole.max, 6);
  assert.equal(whole.mean, 3);
  assert.equal(whole.stddev, Math.sqrt(3.5));
  assert.equal(whole.count, 4);
  assert.equal(whole.t0, 0);
  assert.equal(whole.t1, 3);

  const slice = analogInterval(samples, 0.5, 2.5, true);
  assert.deepEqual([slice.min, slice.max, slice.mean, slice.stddev, slice.count], [2, 3, 2.5, 0.5, 2]);
  assert.equal(slice.t0, 0.5);
  assert.equal(slice.t1, 2.5);

  const collapsed = analogInterval(
    [{time: 0, value: 4}, {time: 1, value: 5}, {time: 2, value: 6}],
    0.1,
    0.2,
    true,
  );
  assert.equal(collapsed.count, 3);
  assert.equal(collapsed.mean, 5);

  assert.deepEqual(analogInterval([], 1, 2, true), {
    t0: 1, t1: 2, dt: 1, min: 0, max: 0, mean: 0, stddev: 0, count: 0,
  });
});

test("sample pages drop quality codes the plot does not show", async () => {
  const buffer = new ArrayBuffer(10);
  const view = new DataView(buffer);
  view.setFloat32(0, 1.5, true);
  view.setUint8(4, 0);
  view.setFloat32(5, 9, true);
  view.setUint8(9, 1);
  const samples = await readSampleValues(async () => buffer, 4, 2, {t0_ns: 0, period_ns: 1_000_000}, [0]);
  assert.deepEqual(samples, [{time: 0.004, value: 1.5}]);
});

function motorCsv() {
  const lines = ["t,current,voltage"];
  for (let i = 0; i < 1000; i++) {
    const t = i / 1000;
    lines.push(`${t.toFixed(3)},${Math.sin(t).toFixed(6)},${(24 + t).toFixed(6)}`);
  }
  return Buffer.from(`${lines.join("\n")}\n`);
}

function float32(value) {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value, true);
  return view.getFloat32(0, true);
}

test("replay chart reports raw interval statistics and a draggable range", {timeout: 90000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-stats-"));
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
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/workbench/`);
    await openAnalysisPage(page);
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
    await page.locator("article[data-source='replay']").waitFor();
    const series = page.getByRole("combobox", {name: "统计"});
    await page.waitForFunction(() => {
      const select = document.querySelector("select[aria-label='统计']");
      return Boolean(select && [...select.options].some(option => option.text.startsWith("current")));
    });
    await series.selectOption({label: "current"});
    const readout = page.locator("[data-interval-stats]");
    await readout.waitFor();
    const values = Array.from({length: 1000}, (_, index) => float32(Number(Math.sin(index / 1000).toFixed(6))));
    const stats = analogInterval(values.map(value => ({time: 0, value})), 0, 0, false);
    const text = await readout.innerText();
    for (const label of ["min", "max", "mean", "stddev"]) {
      const rendered = `${label} ${stats[label].toPrecision(6)}`;
      assert.match(text, new RegExp(rendered.replace(".", "\\.")), text);
    }
    await page.getByRole("checkbox", {name: "选择区间"}).check();
    const canvas = page.locator("article[data-source='replay'] canvas");
    await page.waitForFunction(() => {
      const node = document.querySelector("article[data-source='replay'] canvas");
      return Boolean(node && node.dataset.statsX0 && node.dataset.statsX1);
    });
    const before = await canvas.getAttribute("data-stats-x0");
    const box = await canvas.boundingBox();
    assert.ok(box);
    const x = box.x + 52 + (box.width - 65) * 0.5;
    const y = box.y + 48;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 36, y);
    await page.mouse.up();
    await page.waitForFunction(previous => {
      const node = document.querySelector("article[data-source='replay'] canvas");
      return Boolean(node && node.dataset.statsX0 && node.dataset.statsX0 !== previous);
    }, before);
    const ranged = await readout.innerText();
    assert.match(ranged, /t1-t0 /);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});
