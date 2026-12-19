/**
 * MCUViewer 1.1.0 statistics combo on a stopped Var Viewer plot.
 * RUNNING clears it back to OFF. The numbers use the analog interval already
 * shared with the analysis page.
 */
import {digital} from "../../src/web/features/analysis/digitalInterval.ts";
import {decodeColumns} from "../../src/web/features/monitor/decodeColumns.ts";
import {pairs, switchMode, xyPath} from "../../src/web/features/viewer/plotData.ts";
import {removeWatches,watchColumns} from "../../src/web/features/viewer/watchList.ts";
import {newProject,readProject} from "../../src/web/features/viewer/project.ts";
import {applySymbols,planSymbols,symbolId} from "../../src/web/features/viewer/symbolUpdate.ts";
import {clampBits,transformSample,transformColumns} from "../../src/web/features/viewer/postprocess.ts";
import {probeSampleVars} from "../../src/web/features/viewer/sampleList.ts";
import {formatValue} from "../../src/web/features/viewer/formatValue.ts";
import {copyVariableName} from "../../src/web/features/viewer/variableCopy.ts";
import {traceChannelColor} from "../../src/web/features/viewer/traceColors.ts";
import {readObjects} from "../../src/web/features/firmware/elf.ts";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {stopServer} from "./stop_server.mjs";
import {chromium} from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("Var Viewer measures stopped samples, switches four modes and lays out multiple plots", {timeout: 60000}, async () => {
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
    await page.goto(`${origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    const elf = page.getByLabel("ELF file",{exact:true});
    const preview = page.getByRole("dialog",{name:"Import Variables"});
    assert.equal(await page.getByRole("button",{name:"Import variables from *.elf"}).isDisabled(), true);
    assert.equal(await page.getByRole("button",{name:"Update variable addresses"}).isDisabled(), true);
    await page.getByText("Options",{exact:true}).click();
    await page.getByRole("button",{name:"Acquisition settings..."}).click();
    await elf.setInputFiles({name:"demo.elf",mimeType:"application/octet-stream",buffer:Buffer.from(elfFixture())});
    await page.waitForFunction(() => document.querySelector('[aria-label="*.elf file"]')?.value === "demo.elf");
    await page.getByRole("dialog",{name:"Acquisition Settings"}).getByRole("button",{name:"Done"}).click();
    assert.equal(await page.getByRole("button",{name:"Import variables from *.elf"}).isEnabled(), true);
    assert.equal(await page.getByRole("button",{name:"Update variable addresses"}).isEnabled(), true);
    await page.getByRole("button",{name:"Import variables from *.elf"}).click();
    await preview.getByRole("button",{name:"Refresh"}).waitFor();
    await preview.getByLabel("search").fill("speed");
    await preview.getByRole("cell",{name:"speed",exact:true}).waitFor();
    await preview.getByRole("columnheader",{name:"Address"}).waitFor();
    await preview.getByRole("button",{name:"Done"}).click();
    await preview.waitFor({state:"detached"});
    assert.equal(await page.getByRole("button",{name:"Update variable addresses"}).isEnabled(), true);
    const statistics = page.getByLabel("statistics");
    await statistics.waitFor();
    assert.equal(await statistics.inputValue(), "");
    const series = page.getByLabel("plot series");
    await page.locator(".mcu-table").getByRole("button", {name: "speed", exact: true}).dragTo(series);
    await page.locator(".mcu-table").getByRole("button", {name: "current", exact: true}).dragTo(series);
    await page.locator(".plot-caption span").filter({hasText:"new plot0"}).dblclick();
    const beforeStart = page.getByRole("dialog", {name:"Plot Edit"});
    await beforeStart.getByLabel("type").selectOption("Table");
    await beforeStart.getByRole("button", {name:"Done"}).click();
    await page.locator(".value-scroll table tbody td").nth(2).filter({hasText:"-"}).waitFor();
    await page.locator(".plot-caption span").filter({hasText:"new plot0"}).dblclick();
    await beforeStart.getByLabel("type").selectOption("Curve");
    await beforeStart.getByRole("button", {name:"Done"}).click();
    await page.getByRole("button", {name: "STOPPED"}).click();
    await page.getByRole("button", {name: "RUNNING"}).waitFor();
    assert.equal(await statistics.isDisabled(), true);
    await series.getByText("current").waitFor();
    await page.locator(".mcu-plot-stack[data-last-sample]").waitFor();
    await page.getByRole("button", {name: "RUNNING"}).click();
    await page.getByRole("button", {name: "STOPPED"}).waitFor();
    assert.equal(await statistics.isEnabled(), true);
    const filter = page.locator(".mcu-side input[type='search']");
    const speed = page.locator(".mcu-table tr").filter({hasText:"speed"});
    const color = () => speed.getByLabel("color speed").inputValue();
    const before = await color();
    const variableDialog = page.getByRole("dialog",{name:"Variable Edit"});
    await speed.getByRole("button",{name:"speed",exact:true}).click({button:"right"});
    await page.getByRole("menuitem",{name:"Copy",exact:true}).click();
    const clone = page.locator(".mcu-table").getByRole("button",{name:"speed_copy_0",exact:true});
    await clone.waitFor();
    await clone.click({button:"right"});
    await page.getByRole("menuitem",{name:"Copy",exact:true}).click();
    const again = page.locator(".mcu-table").getByRole("button",{name:"speed_copy_1",exact:true});
    await again.waitFor();
    await again.click({button:"right"});
    await page.getByRole("menuitem",{name:"Delete",exact:true}).click();
    await again.waitFor({state:"detached"});
    await clone.dblclick();
    await variableDialog.getByLabel("name", {exact:true}).fill("SpeedClone");
    await variableDialog.getByRole("button",{name:"Done"}).click();
    await page.locator("dialog.variable-editor").waitFor({state:"detached"});
    const renamed = page.locator(".mcu-table").getByRole("button",{name:"SpeedClone",exact:true});
    await renamed.waitFor();
    await renamed.click({button:"right"});
    await page.getByRole("menuitem",{name:"Delete",exact:true}).click();
    await renamed.waitFor({state:"detached"});
    await speed.waitFor();
    await filter.fill("speed");
    assert.equal(await color(), before);
    await filter.fill("");
    await statistics.selectOption({label: "current"});
    const panel = page.getByLabel("Statistics");
    await panel.getByText("min:", {exact: false}).waitFor();
    await panel.getByText("stddev:", {exact: false}).waitFor();
    await panel.getByText("t1-t0:", {exact: false}).waitFor();
    await panel.getByText("t0: 0.00000", {exact: true}).waitFor();
    await panel.getByLabel("select range").check();
    assert.equal(await panel.getByLabel("select range").isChecked(), true);
    const legend = page.getByRole("group", {name:"legend"});
    const curve = legend.getByRole("button", {name:/^show series /}).first();
    await curve.click();
    assert.equal(await curve.getAttribute("aria-pressed"), "false");
    await panel.getByText("stddev:", {exact:false}).waitFor();
    await curve.click();
    assert.equal(await curve.getAttribute("aria-pressed"), "true");
    await curve.click({button:"right"});
    const editor = page.getByRole("group", {name:"Curve style"});
    await editor.getByLabel("curve line").selectOption("dash");
    await editor.getByLabel("curve color").fill("#13579b");
    await editor.getByRole("button", {name:"Done"}).click();
    assert.equal(await curve.locator("i").evaluate(i => i.style.borderTopStyle), "dashed");
    const canvas = page.locator(".curve-body canvas");
    await page.waitForFunction(() => document.querySelector(".curve-body canvas")?.dataset.statsX0);
    await panel.getByLabel("select range").uncheck();
    await panel.getByText("t0: 0.00000", {exact: true}).waitFor();
    await page.getByLabel("x0 marker").check();
    await page.getByLabel("x1 marker").check();
    await page.locator(".plot-delta").waitFor();
    await page.getByLabel("cursor values").getByText(/current.*Δ -?[0-9]/).waitFor();
    await canvas.hover();
    const hoverCard = page.getByLabel("hover readout");
    await hoverCard.getByText(/^#\d+ · /).waitFor();
    await hoverCard.getByText(/current.*-?\d/).waitFor();
    await page.mouse.move(1, 1);
    await hoverCard.waitFor({state:"detached"});
    await canvas.hover();
    await page.mouse.wheel(0, -120);
    await page.waitForFunction(() => Number(document.querySelector(".curve-body canvas")?.dataset.zoom) > 1);
    await canvas.dblclick();
    await page.waitForFunction(() => document.querySelector(".curve-body canvas")?.dataset.zoom === "1");
    const box = await canvas.boundingBox();
    const marker = await canvas.getAttribute("data-marker-x0");
    assert.ok(marker && Number.isInteger(Number(marker)));
    const dragTime = async (from, to, cancel = false) => {
      const x = f => box.x + 52 + (box.width - 65) * f;
      const y = box.y + box.height / 2;
      await page.keyboard.down("Shift");
      await page.mouse.move(x(from), y);
      await page.mouse.down();
      await page.mouse.move(x(to), y, {steps: 5});
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.keyboard.up("Shift");
    };
    await dragTime(.25, .75, true);
    assert.equal(await canvas.getAttribute("data-zoom"), "1");
    await dragTime(.75, .25);
    await page.waitForFunction(() => Math.abs(Number(document.querySelector(".curve-body canvas")?.dataset.zoom) - 2) < .05);
    await canvas.dblclick();
    for (const mode of ["Bar", "Table", "XY", "Curve"]) {
      await page.locator(".plot-caption span").filter({hasText:"new plot0"}).dblclick();
      const dialog = page.getByRole("dialog", {name:"Plot Edit"});
      await dialog.getByLabel("type").selectOption(mode);
      if (mode === "XY") {
        await dialog.getByRole("button",{name:"select...",exact:true}).click();
        const picker = page.getByRole("dialog",{name:"Select Variables"});
        await picker.getByRole("searchbox").fill("CURRENT");
        await picker.getByRole("button",{name:"current",exact:true}).dblclick();
        await picker.waitFor({state:"hidden"});
        assert.equal(await dialog.getByLabel("X-axis variable").inputValue(),"current");
      }
      await dialog.getByRole("button", {name:"Done"}).click();
      await dialog.waitFor({state:"hidden"});
      if (mode === "Bar") {
        const bar = page.locator(".bar-chart svg");
        await bar.waitFor();
        assert.equal(await bar.getAttribute("data-y-label"), "Value");
        await page.locator(".bar-chart .bar-value").first().filter({hasText:/^-?\d+\.\d{5}$/}).waitFor();
        assert.ok(await page.locator(".bar-chart rect").count() > 0);
      }
      if (mode === "Table") {
        const table = page.locator(".value-scroll table");
        await table.getByRole("columnheader",{name:"Read value"}).waitFor();
        await table.locator("tbody td").nth(2).filter({hasText:/[0-9]/}).waitFor();
        assert.match(await table.locator("tbody td").nth(1).innerText(), /^0x2000100[04]$/);
        assert.equal(await table.locator("tbody input[aria-label^='Write value']").count() > 0, true);
        assert.equal(await table.locator("tbody td").nth(3).locator("input").count(), 1);
      }
      if (mode === "XY") {
        await page.locator(".value-xy [data-pairs]").first().waitFor({state:"attached"});
        const xy = page.locator(".value-xy > svg");
        await xy.hover();
        await page.mouse.wheel(0,-120);
        await page.waitForFunction(() => Number(document.querySelector(".value-xy > svg")?.getAttribute("data-zoom")) === 1.25);
        assert.match(await xy.getAttribute("data-x-label") || "", /^current/);
        await xy.dblclick();
        await page.waitForFunction(() => Number(document.querySelector(".value-xy > svg")?.getAttribute("data-zoom")) === 1);
      }
      if (mode === "Curve") await canvas.waitFor();
    }
    await page.getByRole("button", {name:"Add plot"}).click();
    await page.getByRole("dialog", {name:"Plot Edit"}).getByRole("button", {name:"Done"}).click();
    await page.getByRole("dialog", {name:"Plot Edit"}).waitFor({state:"hidden"});
    const tiles = page.locator(".mcu-plot-stack > .plot-canvas");
    assert.equal(await tiles.count(), 2);
    const stacked = await tiles.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().y));
    assert.ok(stacked[1] > stacked[0]);
    assert.equal(await page.locator(".mcu-plot-stack").getAttribute("data-layout"), "stack");
    assert.equal(await page.getByRole("button",{name:"最大化"}).count(), 0);
    assert.equal(await page.getByRole("button",{name:"图形菜单"}).count(), 0);
    await page.locator(".mcu-table").getByRole("button",{name:"speed",exact:true}).dblclick();
    await page.getByRole("dialog",{name:"Variable Edit"}).getByLabel("name", {exact:true}).fill("Rotor");
    await page.getByRole("dialog",{name:"Variable Edit"}).getByRole("button",{name:"Done"}).click();
    await page.getByRole("dialog",{name:"Variable Edit"}).waitFor({state:"hidden"});
    await page.getByText("File",{exact:true}).first().click();
    const [saved] = await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Save",exact:true}).click()]);
    assert.match(saved.suggestedFilename(),/servo\.json$/);
    await page.getByLabel("Open project file").setInputFiles(await saved.path());
    await page.locator(".mcu-table").getByText("Rotor",{exact:true}).waitFor();
    assert.equal(await page.locator(".mcu-plot-stack").getAttribute("data-layout"), "stack");
    assert.equal(await tiles.count(), 2);
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});

test("digital pulse limits exclude partial pulses and do not cross quality gaps", () => {
  const samples = [0,1,1,0,0,0,1,1,0].map((value,time) => ({value,time}));
  const result = digital(samples, 1, 0.5);
  assert.deepEqual(result, {high:[2,2], low:[3,3], hz:[0.2,0.2], rising:2, falling:2});
  assert.deepEqual(digital(samples.filter(s => s.time !== 4),1,0.5).hz, []);
  assert.deepEqual(digital(samples,1,0.5,[8,3]).high,[2,2]);
  assert.deepEqual(digital(samples,1,1).high,[]);
});

test("XY retains row alignment when one channel has bad quality", () => {
  const bytes = new ArrayBuffer(30);
  const view = new DataView(bytes);
  [1,10,2,20,3,30].forEach((v,i) => view.setFloat32(i*5,v,true));
  view.setUint8(14,1);
  const columns = decodeColumns(bytes,["a","b"],3);
  assert.deepEqual(pairs(columns.get("a"),columns.get("b")),[[1,10],[3,30]]);
  assert.throws(() => decodeColumns(bytes,["a"],3));
});

test("Trace channel colors follow MCUViewer init and cfg load", () => {
  assert.equal(traceChannelColor(0, false), "#00ffff");
  assert.equal(traceChannelColor(9, false), "#e61aff");
  assert.equal(traceChannelColor(0, true), "#ff00ff");
  assert.equal(traceChannelColor(9, true), "#1ae6ff");
});

test("curve overrides survive project reload and reject invalid styles", () => {
  const project = newProject();
  const curve = {id:"speed", hidden:true, width:2, color:"#13579b", dash:true};
  const options = {mode:"Curve", grid:true, xId:"", curves:[curve]};
  project.tree.groups[0].plots[0].options = options;
  assert.deepEqual(readProject(JSON.stringify(project)), project);
  for (const invalid of [[curve, curve], [{...curve, width:9}], [{...curve, color:"red"}], [{...curve, hidden:1}]]) {
    options.curves = invalid;
    assert.throws(() => readProject(JSON.stringify(project)));
  }
});

test("older projects without Trace settings load MCUViewer defaults", () => {
  const project = newProject();
  const {trace, ...legacy} = project;
  assert.equal(trace.coreKHz, 160000);
  assert.deepEqual(readProject(JSON.stringify(legacy)).trace, project.trace);
  assert.throws(() => readProject(JSON.stringify({...project, trace: {...project.trace, channels: []}})));
});

test("project version and bad axes fail closed without replacing defaults",()=>{
  const p=newProject();
  assert.deepEqual(readProject(JSON.stringify(p)),p);
  assert.throws(()=>readProject(JSON.stringify({...p,version:99})));
  const tile = p.tree.groups[0].plots[0];
  Object.assign(tile, {position:0, stackWeight:.75, rowWeight:1.25});
  assert.deepEqual(readProject(JSON.stringify(p)), p);
  tile.rowWeight = -1;
  assert.throws(()=>readProject(JSON.stringify(p)));
  delete tile.rowWeight;
  p.tree.groups[0].plots[0].options={mode:"Curve",grid:true,xId:"",yRange:[2,1]};
  assert.throws(()=>readProject(JSON.stringify(p)));
});

function elfFixture(){
  const bytes=new Uint8Array(240), d=new DataView(bytes.buffer);
  bytes.set([127,69,76,70,1,1,1]);
  const word=(at,value)=>d.setUint32(at,value,true);
  word(32,52);d.setUint16(46,40,true);d.setUint16(48,3,true);
  word(96,2);word(108,172);word(112,32);word(116,2);word(128,16);
  word(136,3);word(148,204);word(152,8);
  word(188,1);word(192,4096);word(196,4);bytes[200]=17;bytes[202]=1;
  bytes.set(new TextEncoder().encode("speed"),205);
  return bytes;
}

test("ELF32 object reader ignores undefined symbols and rejects truncated tables",()=>{
  const bytes=elfFixture();
  assert.deepEqual(readObjects(bytes.buffer),[{name:"speed",address:"0x1000",size:4}]);
  assert.throws(()=>readObjects(bytes.buffer.slice(0,193)));
});

test("DWARF import keeps MCUViewer types and expands struct members",()=>{
  const bytes = Buffer.from(readFileSync(new URL("./dwarf_demo.b64", import.meta.url), "utf8"), "base64");
  const objects = readObjects(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const picked = Object.fromEntries(objects.filter(item => ["mode","torque","motor.speed","motor.current","motor.flags"].includes(item.name)).map(item => [item.name, item]));
  assert.equal(picked.mode.type, "uint8_t");
  assert.equal(picked.torque.type, "int16_t");
  assert.equal(picked["motor.speed"].type, "int32_t");
  assert.equal(picked["motor.current"].type, "float");
  assert.equal(picked["motor.flags"].type, "uint16_t");
  assert.equal(picked["motor.current"].address, "0x404014");
  assert.equal(picked["motor.flags"].size, 2);
});

test("probe sampling follows visible MCUViewer plot series",()=>{
  const project = newProject();
  const rows = [
    {id:"speed",sourceId:"speed",name:"speed",original:"speed",address:"0x1000",type:"int32_t",found:true,config:{}},
    {id:"current",sourceId:"current",name:"current",original:"current",address:"0x1004",type:"float",found:true,config:{}},
    {id:"base",sourceId:"base",name:"base",original:"base",address:"0x1008",type:"uint16_t",found:true,config:{}},
    {id:"frac",sourceId:"frac",name:"frac",original:"frac",address:"0x100a",type:"int16_t",found:true,
      config:{highLevel:"signed fixed point", base:"base"}},
  ];
  project.tree.groups[0].plots[0].seriesIds = ["speed","current"];
  project.tree.groups[0].plots[0].options = {mode:"Curve", grid:true, xRange:[0,5], width:1.5, curves:[{id:"current", hidden:true}]};
  assert.deepEqual(probeSampleVars(rows, project.tree, []).map(item => item.id), ["speed","base"]);
  project.tree.groups[0].plots[0].options = {mode:"XY", grid:true, xId:"current", xRange:[-4,4]};
  assert.deepEqual(probeSampleVars(rows, project.tree, []).map(item => item.id), ["speed","current","base"]);
  project.tree.groups[0].plots[0].visible = false;
  assert.deepEqual(probeSampleVars(rows, project.tree, []).map(item => item.id), ["base"]);
});

test("table values follow MCUViewer dec hex and bin strings",()=>{
  assert.equal(formatValue(2.5, {}, "float"), "2.500000");
  assert.equal(formatValue(-2, {format:"hex"}, "int32_t"), "0xfffffffffffffffe");
  assert.equal(formatValue(255, {format:"hex"}, "uint8_t"), "0xff");
  assert.equal(formatValue(5, {format:"bin"}, "uint8_t"), "0b00000101");
  assert.equal(formatValue(-2, {}, "int16_t"), "-2");
});

test("switching plot types stores XY axes separately from time bounds", () => {
  const curve = {mode:"Curve", grid:true, xId:"", xRange:[0,5], width:1.5};
  const xy = switchMode(curve,"XY");
  assert.equal(xy.xRange, undefined);
  const bar = switchMode({...xy,xRange:[-4,4],trajectory:true,grid:false},"Bar");
  const table = switchMode({...bar,barExtent:10},"Table");
  const restored = switchMode(table,"Curve");
  assert.deepEqual(restored.xRange,[0,5]);
  assert.equal(restored.width,1.5);
  const project = newProject();
  project.tree.groups[0].plots[0].options=restored;
  const saved = readProject(JSON.stringify(project)).tree.groups[0].plots[0].options;
  const again = switchMode(saved,"XY");
  assert.deepEqual(again.xRange,[-4,4]);
  assert.equal(again.grid,false);
  assert.equal(again.trajectory,true);
  assert.equal(again.barExtent,10);
  restored.barExtent = 0;
  assert.throws(()=>readProject(JSON.stringify(project)));
});

test("XY lines never bridge a missing sample in either channel", () => {
  const path = xyPath([1,2,NaN,4,5,6],[2,3,4,5,NaN,7],n=>n,n=>n,true);
  assert.equal(path,"M1 2h0.01L2 3M4 5h0.01M6 7h0.01");
});

test("deleting a watch cleans plot bindings without deleting the source or its samples",()=>{
  const id="watch:af119f16-0557-47de-9889-45e79241c944";
  const p=newProject();
  p.variables[id]={sourceId:"speed",alias:"RPM"};
  p.order=["speed",id];
  const plot=p.tree.groups[0].plots[0];
  plot.seriesIds=["speed",id];
  plot.options={mode:"XY",grid:true,xId:id,curves:[{id,hidden:true}]};
  const samples=[1,2];
  const mapped=watchColumns([{id,sourceId:"speed"},{id:"speed",sourceId:"speed"}],new Map([["speed",samples]]));
  assert.equal(mapped.get(id),samples);
  const loaded=readProject(JSON.stringify(p));
  assert.equal(loaded.variables[id].sourceId,"speed");
  const updated=removeWatches(loaded,[id]);
  const result=updated.tree.groups[0].plots[0];
  assert.deepEqual(result.seriesIds,["speed"]);
  assert.equal(result.options.xId,"");
  assert.deepEqual(result.options.curves,[]);
  assert.deepEqual(updated.order,["speed"]);
  assert.equal(updated.variables[id],undefined);
  assert.deepEqual(plot.seriesIds,["speed",id]);
  const removed=removeWatches(loaded,["speed"]);
  assert.equal(removed.variables.speed.removed,true);
  assert.equal(removed.variables[id].sourceId,"speed");
  loaded.variables.current = {trackedName:"speed", base:"speed"};
  const repaired = removeWatches(loaded, ["speed"], ["speed"]);
  assert.equal(repaired.variables.current.trackedName, undefined);
  assert.equal(repaired.variables.current.base, "1");
});

test("confirmed offline moves retain aliases, watch references and order",()=>{
  const project=newProject();
  const before={name:"speed",address:"0x1000",size:4};
  const after={...before,address:"0x2000"};
  const watch="watch:af119f16-0557-47de-9889-45e79241c944";
  project.symbols=[before];
  project.order=["speed",symbolId(before),watch];
  project.variables[symbolId(before)]={alias:"RPM",group:"offline"};
  project.variables[watch]={sourceId:symbolId(before),alias:"backup"};
  const plan=planSymbols(project,[after],true,false);
  assert.equal(plan[0].allowed,true);
  const next=readProject(JSON.stringify({...project,...applySymbols(project,plan)}));
  assert.equal(next.variables[watch].sourceId,symbolId(after));
  assert.equal(next.variables[symbolId(after)].alias,"RPM");
  assert.equal(next.variables[symbolId(before)],undefined);
  assert.deepEqual(next.order,["speed",symbolId(after),watch]);
  assert.equal(project.symbols[0].address,"0x1000");
  assert.equal(planSymbols(project,[after],false,false)[0].reason,"added");
  assert.equal(planSymbols(project,[before],false,false)[0].allowed,false);
});

test("missing symbols become not found; ambiguous, resized, truncated and conflicting symbols stay",()=>{
  const project=newProject();
  const before={name:"speed",address:"0x1000",size:4};
  const after={...before,address:"0x2000"};
  project.symbols=[before];
  const missing=planSymbols(project,[],true,false);
  assert.equal(missing[0].allowed,true);
  assert.equal(missing[0].reason,"missing");
  assert.deepEqual(applySymbols(project,missing).symbols,[{...before,found:false}]);
  for (const [incoming,truncated] of [[[after,{...after,address:"0x3000"}],false],
    [[{...after,size:8}],false],[[after],true]]) {
    const plan=planSymbols(project,incoming,true,truncated);
    assert.equal(plan[0].allowed,false);
    assert.deepEqual(applySymbols(project,plan).symbols,[before]);
  }
  project.variables[symbolId(after)]={alias:"reserved"};
  assert.equal(planSymbols(project,[after],true,false)[0].allowed,false);
});

test("copy names follow MCUViewer _copy_N", () => {
  assert.equal(copyVariableName("speed", new Set(["speed"])), "speed_copy_0");
  assert.equal(copyVariableName("speed_copy_0", new Set(["speed", "speed_copy_0"])), "speed_copy_1");
  assert.equal(copyVariableName("speed", new Set(["speed", "speed0"])), "speed_copy_1");
});

test("MCUViewer postprocessing shifts, masks and interprets fixed-point samples", () => {
  const row = {id:"speed", name:"speed", type:"float", config:{}};
  assert.equal(transformSample(1.5, row), 1.5);
  const shifted = transformSample(16, {id:"n", name:"n", type:"uint32_t", config:{shift:4, mask:"0x0000000F", baseType:"uint32_t"}});
  assert.equal(shifted, 1);
  assert.equal(transformSample(0x80, {id:"u", name:"u", type:"uint8_t", config:{shift:7, mask:"0xFF", baseType:"uint8_t"}}), 1);
  assert.equal(clampBits(20, "uint8_t"), 7);
  assert.equal(clampBits(20, "unknown"), 7);
  assert.equal(clampBits(20, "uint16_t"), 15);
  const frac = transformSample(0x00018000, {id:"q", name:"q", type:"int32_t",
    config:{baseType:"int32_t", highLevel:"signed fixed point", fractionalBits:15, base:"2"}});
  assert.equal(frac, 6);
  const columns = transformColumns(
    [{id:"q", name:"q", type:"int32_t", config:{baseType:"int32_t", highLevel:"unsigned fixed point", fractionalBits:1, base:"speed"}},
     {id:"speed", name:"speed", type:"float", config:{}}],
    new Map([["q",[2]],["speed",[4]]]),
  );
  assert.equal(columns.get("q")[0], 4);
});

test("update from elf off keeps the previous address when the symbol moves", () => {
  const project = newProject();
  const before = {name:"speed", address:"0x1000", size:4};
  const after = {...before, address:"0x2000"};
  project.symbols = [before];
  project.variables[symbolId(before)] = {updateFromElf:false, address:"0x1000"};
  const plan = planSymbols(project, [after], true, false);
  const next = applySymbols(project, plan);
  assert.deepEqual(next.symbols, [before, after]);
  assert.equal(next.variables[symbolId(before)].address, "0x1000");
  assert.equal(next.variables[symbolId(after)], undefined);
});
