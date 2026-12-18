/**
 * MCUViewer 1.1.0 plot groups: unique names, the active group receives new
 * plots, and a hidden plot leaves the active group's drawing list.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {chromium} from "playwright";
import {
  addGroup,
  addPlot,
  deleteGroup,
  deletePlot,
  initialPlotTree,
  selectGroup,
  setPlotVisible,
  visiblePlots,
} from "../../src/web/features/viewer/plotTree.ts";
import {stopServer} from "./stop_server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("new plots join the active group under the next free name", () => {
  const first = addPlot(initialPlotTree());
  assert.equal(first.selectedPlot, "new plot1");
  assert.deepEqual(first.groups[0].plots.map(plot => plot.name), ["new plot0", "new plot1"]);
  assert.deepEqual(first.groups[0].plots[1].seriesIds, []);

  const secondGroup = addGroup(first);
  assert.equal(secondGroup.activeGroup, "new group1");
  const moved = addPlot(secondGroup);
  assert.equal(moved.groups[0].plots.length, 2);
  assert.deepEqual(moved.groups[1].plots.map(plot => plot.name), ["new plot2"]);

  const hidden = setPlotVisible(moved, "new plot2", false);
  assert.deepEqual(visiblePlots(hidden).map(plot => plot.name), []);
  assert.deepEqual(visiblePlots(selectGroup(hidden, "new group0")).map(plot => plot.name), ["new plot0", "new plot1"]);
});

test("deleting the last group restores new group0 and drops its plots", () => {
  const tree = deleteGroup(addGroup(initialPlotTree()), "new group0");
  assert.equal(tree.activeGroup, "new group1");
  assert.equal(tree.selectedPlot, "");
  const emptied = deleteGroup(tree, "new group1");
  assert.deepEqual(emptied.groups.map(group => group.name), ["new group0"]);
  assert.equal(deletePlot(addPlot(initialPlotTree()), "new plot1").selectedPlot, "new plot0");
});

test("Var Viewer plot tree selects the plot it just added", {timeout: 60000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-plots-"));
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
    await page.goto(`${origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByRole("button", {name: "Add group"}).click();
    await page.getByRole("button", {name: "new group1", pressed: true}).waitFor();
    await page.getByRole("button", {name: "Add plot"}).click();
    await page.getByRole("button", {name: "new plot1", pressed: true}).waitFor();
    await page.getByLabel("new plot1", {exact: true}).waitFor();
    await page.getByLabel("new plot1 visible").uncheck();
    await page.getByLabel("new plot1", {exact: true}).waitFor({state: "detached"});
    await page.getByRole("button", {name: "new plot1", pressed: true}).click({button: "right"});
    await page.getByRole("menuitem", {name: "Delete plot"}).click();
    assert.equal(await page.getByRole("button", {name: "new plot1"}).count(), 0);
    await page.getByRole("button", {name: "new group0"}).click();
    await page.getByLabel("new plot0", {exact: true}).waitFor();
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});
