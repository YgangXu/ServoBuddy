/**
 * MCUViewer 1.1.0 export: ring order, std::map column order, iostream doubles.
 * The browser check downloads that file from a stopped Var Viewer and leaves Datasets alone.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {stopServer} from "./stop_server.mjs";
import {chromium} from "playwright";
import {formatCppDouble, plotCsv, ringIndex, samplesToPlotCsv} from "../../src/web/features/viewer/plotCsv.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("plot csv unwraps the ring and sorts series by name", () => {
  assert.equal(ringIndex(4, 2, 0), 2);
  assert.equal(ringIndex(4, 2, 1), 3);
  assert.equal(ringIndex(4, 2, 2), 0);
  assert.equal(ringIndex(4, 2, 3), 1);
  assert.equal(ringIndex(3, 3, 1), 1);
  const csv = plotCsv(
    [2, 3, 0, 1],
    [
      {name: "b", values: [20, 30, 0, 10]},
      {name: "a", values: [2, 3, 0, 1]},
    ],
    2,
  );
  assert.equal(csv, [
    "time [s],a,b,",
    "0,0,0,",
    "1,1,10,",
    "2,2,20,",
    "3,3,30,",
    "",
  ].join("\n"));
});

test("plot csv uses iostream default formatting and skips missing slots", () => {
  const expected = [0, 1, -1, 0.001, 1e-6, 1.23456789, 123456.789, 1e20, -0, 1e6, 999999.5];
  assert.deepEqual(expected.map(formatCppDouble), [
    "0", "1", "-1", "0.001", "1e-06", "1.23457", "123457", "1e+20", "-0", "1e+06", "1e+06",
  ]);
  const buffer = new ArrayBuffer(20);
  const view = new DataView(buffer);
  view.setFloat32(0, 1.5, true);
  view.setUint8(4, 0);
  view.setFloat32(5, 2.5, true);
  view.setUint8(9, 0);
  view.setFloat32(10, 0, true);
  view.setUint8(14, 1);
  view.setFloat32(15, 0, true);
  view.setUint8(19, 1);
  assert.equal(
    samplesToPlotCsv(buffer, [{name: "b"}, {name: "a"}], 0, {t0_ns: 0, period_ns: 1_000_000_000}),
    "time [s],a,b,\n0,2.5,1.5,\n",
  );
});

test("stopped Var Viewer exports the plot csv without writing a Dataset", {timeout: 60000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-csv-"));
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
    const writes = [];
    page.on("request", request => {
      if (request.method() === "POST" && /\/datasets|\/exports/.test(request.url())) writes.push(request.url());
    });
    await page.goto(`${origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    const button = page.getByRole("button", {name: "Export plot to *.csv"});
    await button.waitFor();
    assert.equal(await button.isEnabled(), false);
    const series = page.getByLabel("plot series");
    await page.locator(".mcu-table").getByRole("button", {name: "speed", exact: true}).dragTo(series);
    await page.locator(".mcu-table").getByRole("button", {name: "current", exact: true}).dragTo(series);
    await page.getByRole("button", {name: "STOPPED"}).click();
    await page.getByRole("button", {name: "RUNNING"}).waitFor();
    await series.getByText("speed").waitFor();
    // The variable catalog can arrive before the first display frame.
    await page.locator(".mcu-plot-stack[data-last-sample]").waitFor();
    await page.waitForFunction(() => {
      return [...document.querySelectorAll("button")].some(node => node.textContent === "Export plot to *.csv" && !node.disabled);
    });
    await page.getByRole("button", {name: "RUNNING"}).click();
    await page.getByRole("button", {name: "STOPPED"}).waitFor();
    await page.waitForFunction(() => {
      return [...document.querySelectorAll("button")].some(node => node.textContent === "Export plot to *.csv" && !node.disabled);
    });
    const last = Number(await page.locator(".mcu-plot-stack").getAttribute("data-last-sample"));
    const [download, samples] = await Promise.all([
      page.waitForEvent("download"),
      page.waitForRequest(request => request.url().includes("/monitor/samples?")),
      button.click(),
    ]);
    const query = new URL(samples.url()).searchParams;
    assert.equal(Number(query.get("from_sample_index")) + Number(query.get("sample_count")) - 1, last);
    assert.equal(download.suggestedFilename(), "new plot0.csv");
    const csv = await readFile(await download.path(), "utf8");
    assert.match(csv, /^time \[s\],current,speed,\n/);
    assert.match(csv, /\n0(\.0*)?,/);
    assert.equal(csv.endsWith(",\n"), true);
    assert.deepEqual(writes, []);
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});

test("two watch names share one source column without duplicating reads",()=>{
  const buffer=new ArrayBuffer(10);
  const bytes=new DataView(buffer);
  bytes.setFloat32(0,12.5,true);
  bytes.setFloat32(5,7,true);
  bytes.setUint8(9,1);
  const csv=samplesToPlotCsv(buffer,[
    {id:"watch:copy",sourceId:"speed",name:"rotor"},
    {id:"speed",name:"speed"}
  ],0,{t0_ns:0,period_ns:1000},["speed"]);
  assert.equal(csv,"time [s],rotor,speed,\n0,12.5,12.5,\n");
});
