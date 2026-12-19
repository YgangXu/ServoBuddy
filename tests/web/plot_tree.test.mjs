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
  canvasPlots, reorderPlots, resizePlots, sharePlot, plotInGroup, updatePlot, duplicatePlot,
  addGroup,
  addPlot,
  addSeries, addChannels,
  deleteGroup,
  deletePlot,
  initialPlotTree,
  removeSeries,
  renameGroup,
  renamePlot,
  selectGroup,
  seriesForPlot,
  setPlotVisible,
  visiblePlots,
} from "../../src/web/features/viewer/plotTree.ts";
import {newProject, readProject} from "../../src/web/features/viewer/project.ts";
import {moveVariables, selectVariables} from "../../src/web/features/viewer/variableSelection.ts";
import {stopServer} from "./stop_server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("shared plot definitions follow edits but placement and visibility belong to each group", () => {
  const name="new plot0", first="new group0", second="new group1";
  const shared=sharePlot(addGroup(initialPlotTree()),name,second);
  assert.equal(sharePlot(shared,name,second),shared);
  assert.equal(shared.activeGroup,second);
  const box={x:5,y:10,w:400,h:250};
  const changed=updatePlot(addSeries(shared,name,"speed"),name,{
    box, options:{mode:"Bar",grid:true,xId:""}
  });
  const hidden=setPlotVisible(changed,name,false,first);
  assert.equal(plotInGroup(hidden,name,first).visible,false);
  assert.equal(plotInGroup(hidden,name,first).box,undefined);
  assert.deepEqual(plotInGroup(hidden,name,second).box,box);
  assert.equal(plotInGroup(hidden,name,second).visible,true);
  const renamed=renamePlot(hidden,name,"Speed").tree;
  const restored=readProject(JSON.stringify({...newProject(),tree:renamed})).tree;
  for(const group of [first,second]){
    assert.deepEqual(plotInGroup(restored,"Speed",group).seriesIds,["speed"]);
    assert.equal(plotInGroup(restored,"Speed",group).options.mode,"Bar");
  }
  const copy=duplicatePlot(restored,"Speed");
  assert.equal(copy.activeGroup,second);
  assert.equal(plotInGroup(copy,copy.selectedPlot).shared,undefined);
  const removed=deletePlot(restored,"Speed");
  assert.equal(removed.selectedPlot,"");
  assert.equal(plotInGroup(removed,"Speed",first).shared,undefined);
  assert.equal(plotInGroup(removed,"Speed",second),undefined);
  assert.equal(plotInGroup(deleteGroup(restored,first),"Speed",second).shared,undefined);
});

test("project loading rejects accidental name collisions and conflicting linked contents",()=>{
  const project=newProject();
  project.tree=sharePlot(addGroup(project.tree),"new plot0","new group1");
  const other=project.tree.groups[1].plots[0];
  other.seriesIds=["unexpected"];
  assert.throws(()=>readProject(JSON.stringify(project)));
  other.seriesIds=null;
  delete other.shared;
  assert.throws(()=>readProject(JSON.stringify(project)));
  other.shared=true;
  project.tree.groups[1].plots.push({...other});
  assert.throws(()=>readProject(JSON.stringify(project)));
});

test("range selection follows filtered order; control toggles and block moves preserve order", () => {
  const ids = ["a","b","c","d"];
  assert.deepEqual(selectVariables(ids,["c"],"c","a",true,false),["a","b","c"]);
  assert.deepEqual(selectVariables(ids,["b","c"],"b","b",false,true),["c"]);
  assert.deepEqual(selectVariables(["a","d"],["a"],"a","d",true,false),["a","d"]);
  assert.deepEqual(moveVariables(ids,["b","a"],"d"),["c","d","a","b"]);
  assert.equal(moveVariables(ids,["a","b"],"b"),ids);
});

test("batch channel assignment keeps followed channels and deduplicates the new series", () => {
  const tree=addPlot(initialPlotTree());
  const result=addChannels(tree,"new plot0",["speed","current","speed"],["voltage","speed"]);
  assert.deepEqual(result.groups[0].plots[0].seriesIds,["speed","current"]);
  assert.deepEqual(result.groups[0].plots[1].seriesIds,[]);
  assert.deepEqual(tree.groups[0].plots[0].seriesIds,[]);
  const legacy=initialPlotTree();
  legacy.groups[0].plots[0].seriesIds=null;
  assert.deepEqual(addChannels(legacy,"new plot0",["current"],["voltage","speed"]).groups[0].plots[0].seriesIds,["voltage","speed","current"]);
});

test("tables precede charts until a user arranges the tiles", () => {
  const tree = addPlot(initialPlotTree());
  tree.groups[0].plots[1].options = {mode:"Table",grid:true,xId:""};
  assert.deepEqual(canvasPlots(tree).map(p=>p.name), ["new plot1","new plot0"]);
  const moved = reorderPlots(tree,"new plot1","new plot0");
  assert.deepEqual(canvasPlots(moved).map(p=>p.name), ["new plot0","new plot1"]);
});

test("canvas order keeps hidden slots and independent layout weights", () => {
  const base = addPlot(addPlot(initialPlotTree()));
  const hidden = setPlotVisible(base, "new plot1", false);
  const moved = reorderPlots(hidden, "new plot2", "new plot0");
  assert.equal(reorderPlots(hidden, "new plot1", "new plot0"), hidden);
  const restored = setPlotVisible(moved, "new plot1", true);
  assert.deepEqual(canvasPlots(restored).map(p => p.name), ["new plot2","new plot1","new plot0"]);
  assert.deepEqual(visiblePlots(restored).map(p => p.name), ["new plot0","new plot1","new plot2"]);
  const row = resizePlots(restored, "rowWeight", new Map([["new plot2", 1.3]]));
  const both = resizePlots(row, "stackWeight", new Map([["new plot2", .8]]));
  assert.equal(canvasPlots(both)[0].rowWeight, 1.3);
  assert.equal(canvasPlots(both)[0].stackWeight, .8);
});

test("plot assignments and checkbox visibility filter one shared frame independently", () => {
  const frame = [{channelId: "speed"}, {channelId: "current"}];
  const tree = addPlot(initialPlotTree());
  const [live, empty] = tree.groups[0].plots;
  assert.deepEqual(seriesForPlot(live, frame, ["current"]), []);
  assert.deepEqual(seriesForPlot({...live, seriesIds: null}, frame, ["current"]), [frame[1]]);
  assert.deepEqual(seriesForPlot(empty, frame, ["current"]), []);
  const assigned = addSeries(tree, empty.name, "speed").groups[0].plots[1];
  assert.deepEqual(seriesForPlot(assigned, frame, ["current"]), [frame[0]]);
  assert.deepEqual(seriesForPlot(assigned, frame, []), [frame[0]]);
  assert.deepEqual(seriesForPlot(live, frame, []), []);
});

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

test("group selection cannot keep a plot from another group", () => {
  const empty = addGroup(initialPlotTree());
  assert.equal(empty.selectedPlot, "");
  const populated = addPlot(empty);
  const first = selectGroup(populated, "new group0");
  assert.equal(first.selectedPlot, "new plot0");
  assert.equal(deletePlot(first, "new plot0").selectedPlot, "");
  assert.equal(deleteGroup(first, "new group0").selectedPlot, "new plot1");
  assert.equal(selectGroup(populated, "new group1").selectedPlot, "new plot1");
});

test("deleting the last group restores new group0 and drops its plots", () => {
  const tree = deleteGroup(addGroup(initialPlotTree()), "new group0");
  assert.equal(tree.activeGroup, "new group1");
  assert.equal(tree.selectedPlot, "");
  const emptied = deleteGroup(tree, "new group1");
  assert.deepEqual(emptied.groups.map(group => group.name), ["new group0"]);
  assert.equal(deletePlot(addPlot(initialPlotTree()), "new plot1").selectedPlot, "new plot0");
});

test("rename rejects a taken plot name and a drop adds one series", () => {
  const taken = renamePlot(initialPlotTree(), "new plot0", "new plot0");
  assert.equal(taken.error, null);
  const added = addPlot(initialPlotTree());
  const clash = renamePlot(added, "new plot1", "new plot0");
  assert.equal(clash.error, "Plot already exists!");
  const renamed = renamePlot(added, "new plot1", "speed plot");
  assert.equal(renamed.error, null);
  assert.equal(renamed.tree.selectedPlot, "speed plot");
  const grouped = renameGroup(addGroup(initialPlotTree()), "new group1", "new group0");
  assert.equal(grouped.error, "Group already exists!");

  const empty = addPlot(initialPlotTree());
  const once = addSeries(empty, "new plot1", "speed");
  const twice = addSeries(once, "new plot1", "speed");
  assert.deepEqual(twice.groups[0].plots[1].seriesIds, ["speed"]);
  const blank = addSeries(initialPlotTree(), "new plot0", "current", ["speed"]);
  assert.deepEqual(blank.groups[0].plots[0].seriesIds, ["current"]);
  const legacy = initialPlotTree();
  legacy.groups[0].plots[0].seriesIds = null;
  const followed = addSeries(legacy, "new plot0", "current", ["speed"]);
  assert.deepEqual(followed.groups[0].plots[0].seriesIds, ["speed", "current"]);
  assert.deepEqual(removeSeries(followed, "new plot0", "speed").groups[0].plots[0].seriesIds, ["current"]);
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
    const split = page.getByRole("separator", {name: "variable pane width"});
    const before = (await split.boundingBox()).x;
    await split.press("ArrowRight");
    assert.ok((await split.boundingBox()).x > before);
    await split.dblclick();
    assert.equal((await split.boundingBox()).x, before);
    const fold = page.getByRole("button", {name: "collapse or expand group 1"});
    await fold.click();
    assert.equal(await page.getByRole("button", {name: "new plot0"}).count(), 0);
    await page.getByLabel("new plot0", {exact: true}).waitFor();
    await fold.click();
    await page.getByRole("button", {name: "Add group"}).click();
    await page.getByRole("dialog", {name: "Group Edit"}).getByRole("button", {name: "Done"}).click();
    await page.getByRole("dialog", {name: "Group Edit"}).waitFor({state: "hidden"});
    assert.equal(await page.getByLabel("plot series", {exact: true}).count(), 0);
    await page.getByRole("button", {name: "new group1", pressed: true}).waitFor();
    await page.getByRole("button", {name: "Add plot"}).click();
    await page.getByRole("dialog", {name: "Plot Edit"}).getByRole("button", {name: "Done"}).click();
    await page.getByRole("dialog", {name: "Plot Edit"}).waitFor({state: "hidden"});
    await page.getByRole("button", {name: "new plot1", pressed: true}).waitFor();
    await page.getByLabel("new plot1", {exact: true}).waitFor();
    await page.getByLabel("new plot1 visible").uncheck();
    await page.getByLabel("new plot1", {exact: true}).waitFor({state: "detached"});
    await page.getByRole("button", {name: "new plot1", pressed: true}).click({button: "right"});
    const plotMenu = page.getByRole("menu", {name: "plot menu"});
    await plotMenu.waitFor();
    assert.deepEqual(await plotMenu.getByRole("menuitem").allTextContents(), ["New", "Delete plot", "Properties"]);
    await page.getByRole("menuitem", {name: "Delete plot"}).click();
    assert.equal(await page.getByRole("button", {name: "new plot1"}).count(), 0);
    await page.getByRole("button", {name: "new group0"}).click();
    await page.getByLabel("new plot0", {exact: true}).waitFor();
    const originalGroup=page.getByRole("group",{name:"group new group0",exact:true});
    const otherGroup=page.getByRole("group",{name:"group new group1",exact:true});
    const targetGroup=otherGroup.getByRole("button",{name:"new group1",exact:true});
    await originalGroup.getByRole("button",{name:"new plot0",exact:true}).dragTo(targetGroup);
    const linkedPlot=otherGroup.getByRole("button",{name:"new plot0",exact:true,pressed:true});
    await linkedPlot.waitFor();
    await otherGroup.getByLabel("new plot0 visible").uncheck();
    assert.equal(await originalGroup.getByLabel("new plot0 visible").isChecked(),true);
    await linkedPlot.click({button:"right"});
    await page.getByRole("menuitem",{name:"Delete plot"}).click();
    assert.equal(await linkedPlot.count(),0);
    await originalGroup.getByRole("button",{name:"new group0",exact:true}).click();
    await page.getByLabel("new plot0",{exact:true}).waitFor();
    const speed = page.locator(".mcu-table").getByRole("button", {name: "speed", exact: true});
    await speed.waitFor();
    await page.getByRole("button", {name: "Add plot"}).click();
    await page.getByRole("dialog", {name: "Plot Edit"}).getByRole("button", {name: "Done"}).click();
    await page.getByRole("dialog", {name: "Plot Edit"}).waitFor({state: "hidden"});
    await page.getByRole("button", {name: "new plot1", pressed: true}).waitFor();
    const list = page.getByLabel("plot series", {exact: true});
    const entry = list.getByRole("button", {name: "speed", exact: true});
    await speed.dragTo(list);
    await entry.waitFor({timeout: 5000});
    const visible = list.getByLabel("visible speed",{exact:true});
    await visible.uncheck();
    await list.getByLabel("color speed",{exact:true}).fill("#008877");
    assert.equal(await visible.isChecked(),false);
    await visible.check();
    assert.equal(await list.getByLabel("color speed",{exact:true}).inputValue(),"#008877");
    assert.equal(await page.locator(".mcu-table").getByLabel("color speed").inputValue(),"#008877");
    const current = page.locator(".mcu-table").getByRole("button",{name:"current",exact:true});
    const currentEntry = list.getByRole("button",{name:"current",exact:true});
    await list.evaluate(el => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", "current");
      el.dispatchEvent(new DragEvent("drop", {bubbles:true, dataTransfer}));
    });
    assert.equal(await currentEntry.count(),0);
    await speed.click();
    await current.click({modifiers:["Control"]});
    await speed.dragTo(list);
    await currentEntry.waitFor({timeout:5000});
    assert.equal(await entry.count(),1);
    await current.click({button:"right"});
    const variableMenu = page.getByRole("menu", {name: "variable menu"});
    await page.getByRole("menuitem",{name:"Properties",exact:true}).waitFor();
    assert.deepEqual(await variableMenu.getByRole("menuitem").allTextContents(), ["New","Copy","Delete","Properties"]);
    assert.equal(await variableMenu.evaluate(node => getComputedStyle(node).position), "fixed");
    assert.equal(await page.getByRole("menuitem",{name:/添加到当前图/}).count(), 0);
    assert.equal(await page.getByRole("menuitem",{name:"显示所选"}).count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await currentEntry.count(),1);
    await speed.click();
    await speed.dragTo(page.getByLabel("new plot1", {exact: true}));
    assert.equal(await entry.count(), 1);
    await entry.click({button: "right"});
    await list.getByRole("menuitem", {name: "Delete var"}).click();
    await entry.waitFor({state: "detached"});
    await speed.dragTo(page.getByRole("button", {name: "new plot1", exact: true}));
    await entry.waitFor({timeout: 5000});
    await page.getByRole("button", {name: "new plot1", pressed: true}).click({button: "right"});
    await page.getByRole("menuitem", {name: "Properties"}).click();
    const dialog = page.getByRole("dialog", {name: "Plot Edit"});
    await dialog.getByLabel("name").fill("speed plot");
    await dialog.getByRole("button", {name: "Done"}).click();
    await dialog.waitFor({state: "hidden", timeout: 3000});
    await entry.waitFor({timeout: 3000});
    await page.getByRole("button", {name: "speed plot", pressed: true}).click({button: "right"});
    await page.getByRole("menuitem", {name: "Properties"}).click();
    await dialog.getByLabel("name").fill("new plot0");
    await dialog.getByRole("button", {name: "Done"}).click();
    await dialog.getByRole("alert").waitFor();
    assert.match(await dialog.getByRole("alert").innerText(), /Plot already exists/);
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});
