/**
 * MCUViewer 1.1.0 contributes two pages. Analysis stays its own page.
 */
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

test("Var Viewer and Trace Viewer are separate from analysis", {timeout: 60000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-pages-"));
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
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    const pages = page.getByRole("navigation", {name: "页面"});
    await pages.getByRole("tab", {name: "Var Viewer", selected: true}).waitFor();
    await page.getByRole("button", {name: "STOPPED"}).waitFor();
    for (const [width, height] of [[1024, 720], [1280, 800], [1440, 900]]) {
      await page.setViewportSize({width, height});
      const menuRows = await page.locator(".mcu-menu > details > summary").evaluateAll(items =>
        items.map(item => Math.round(item.getBoundingClientRect().top)));
      assert.ok(menuRows.length >= 3);
      assert.equal(new Set(menuRows).size, 1, "Viewer menus must share one row");
      const sidebar = await page.locator(".var-layout .mcu-side").boundingBox();
      const plots = await page.locator(".var-layout .mcu-plots").boundingBox();
      assert.equal(sidebar.y, plots.y);
      assert.ok(plots.width >= width / 2 && plots.height >= height / 2);
      assert.ok(plots.x + plots.width <= width + 1 && plots.y + plots.height <= height + 1);
      const plotsBlock = await page.locator(".var-layout .plots-block").boundingBox();
      const csv = await page.getByRole("button", {name: "Export plot to *.csv"}).boundingBox();
      assert.ok(plotsBlock.y + plotsBlock.height >= sidebar.y + sidebar.height - 8);
      assert.ok(csv.y + csv.height <= height + 1);
      assert.ok(csv.y + csv.height >= plotsBlock.y + plotsBlock.height - 12);
    }
    await page.getByRole("columnheader", {name: "Name"}).waitFor();
    await page.getByRole("columnheader", {name: "Address"}).waitFor();
    await page.getByRole("columnheader", {name: "Type"}).waitFor();
    await page.getByRole("button", {name: "Add variable"}).click();
    await page.getByRole("button", {name: "-new0"}).waitFor();
    await page.getByRole("cell", {name: "0x20000000"}).waitFor();
    await page.getByRole("cell", {name: "0x20001000"}).waitFor();
    assert.equal(await page.getByText("NOT FOUND!").count(), 0);
    await page.getByRole("button", {name: "Add plot"}).waitFor();
    assert.equal(await page.getByLabel("分析工具库").count(), 0);

    assert.equal(await page.getByRole("region", {name: "Trace Viewer"}).count(), 0);
    assert.equal(await page.getByLabel("触发阈值").count(), 0);
    const fileMenu = page.locator(".mcu-menu summary").filter({hasText:"File"});
    await fileMenu.click();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator(":focus").innerText(),"New");
    await page.keyboard.press("ArrowRight");
    await page.getByRole("button",{name:"Acquisition settings..."}).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".mcu-menu details[open]").count(),0);
    await page.getByText("Options",{exact:true}).click();
    await page.getByRole("button",{name:"Acquisition settings..."}).click();
    const settings = page.getByRole("dialog",{name:"Acquisition Settings"});
    await settings.getByLabel("*.elf file").waitFor();
    await settings.getByLabel("Sampling [Hz]").waitFor();
    await settings.getByLabel("Max points").waitFor();
    await settings.getByLabel("Debug probe S/N").waitFor();
    await settings.getByLabel("GDB command").waitFor();
    assert.equal(await settings.getByLabel("Max points").inputValue(),"2048");
    assert.equal(await settings.getByLabel("Sampling [Hz]").isEditable(), true);
    assert.equal(await settings.getByLabel("Debug probe", {exact:true}).isEnabled(), true);
    assert.equal(await settings.getByLabel("GDB command").isEnabled(), true);
    assert.equal(await settings.getByLabel("Log to file").isEnabled(), true);
    await settings.getByLabel("Debug probe S/N").waitFor();
    assert.match(await settings.getByLabel("Debug probe S/N").innerText(), /No debug probes found!/);
    await settings.getByRole("button",{name:"Done"}).click();
    await page.keyboard.press("Escape");
    await page.getByText("Options",{exact:true}).click();
    assert.equal(await page.getByRole("button",{name:"Freeze window"}).count(), 0);
    await page.getByRole("button",{name:"Acquisition settings..."}).click();
    await settings.getByLabel("Max view points").waitFor();
    await settings.getByRole("button",{name:"Done"}).click();
    await page.getByText("Window",{exact:true}).click();
    assert.equal(await page.getByRole("button",{name:"Preferences",exact:true}).count(), 1);
    assert.equal(await page.getByLabel("多图布局").count(), 0);
    await page.keyboard.press("Escape");
    await page.getByText("Help", {exact: true}).click();
    await page.getByRole("button", {name: "About"}).click();
    const about = page.getByRole("dialog", {name: "About"});
    await about.getByText("ServoBuddy", {exact: true}).waitFor();
    assert.equal(await about.getByText("version: 0.1.0").count(), 1);
    await about.getByRole("button", {name: "copy"}).waitFor();
    assert.equal(await about.getByRole("link", {name: "Releases"}).getAttribute("href"), "https://github.com/YgangXu/ServoBuddy/releases");
    await about.getByRole("button", {name: "Done"}).click();
    await about.waitFor({state: "detached"});
    assert.equal(await page.getByLabel("曲线刷新周期").count(), 0);
    assert.equal(await page.getByRole("button",{name:"Freeze window"}).count(), 0);
    assert.equal(await page.getByRole("button",{name:"Start recording"}).count(), 0);
    await page.locator(".curve-body canvas").first().focus();
    const [download] = await Promise.all([page.waitForEvent("download"),page.keyboard.press("Control+s")]);
    assert.match(download.suggestedFilename(),/\.servo\.json$/);
    await page.locator(".curve-body canvas").first().focus();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"),page.keyboard.press("Control+o")]);
    await chooser.setFiles([]);
    const search = page.getByRole("searchbox");
    await search.fill("two");
    await search.press("Space");
    assert.equal(await search.inputValue(),"two ");
    await search.fill("");
    await page.getByRole("button",{name:"STOPPED"}).click({trial:true});
    await page.locator(".curve-body canvas").first().focus();
    await page.keyboard.press("Space");
    await page.getByRole("button",{name:"RUNNING"}).click({trial:true});
    await page.keyboard.press("Space");
    await page.getByRole("button",{name:"STOPPED"}).waitFor();
    const preferences = page.getByRole("dialog",{name:"Preferences"});
    async function showPreferences() {
      await page.getByText("Window",{exact:true}).click();
      await page.getByRole("button",{name:"Preferences",exact:true}).click();
      await preferences.waitFor();
    }
    await showPreferences();
    assert.equal(await preferences.getByRole("slider").getAttribute("step"), "0.005");
    await preferences.getByRole("slider").press("End");
    await preferences.getByText("200%",{exact:true}).waitFor();
    await preferences.getByText("2.00",{exact:true}).waitFor();
    await preferences.getByRole("button",{name:"Done"}).click();
    await pages.getByRole("tab", {name: "Trace Viewer"}).click();
    assert.equal(await page.getByRole("region", {name: "Var Viewer"}).count(), 0);
    assert.equal(await page.getByRole("button", {name: "Add plot"}).count(), 0);
    await page.locator(".mcu-menu summary").filter({hasText:"File"}).click();
    assert.deepEqual(await page.locator(".mcu-menu details[open] button").allTextContents(),
      ["New","Open Ctrl+O","Save Ctrl+S","Save As..","Quit"]);
    await page.keyboard.press("Escape");
    assert.equal(await page.getByLabel("trigger level").isDisabled(), false);
    assert.equal(await page.getByRole("button", {name: "STOPPED"}).isDisabled(), true);
    await page.getByLabel("core frequency").waitFor();
    await page.getByLabel("trace prescaler").waitFor();
    await page.getByText("frames total:", {exact: true}).waitFor();
    await page.getByRole("region", {name: "Trace Plots"}).waitFor();
    assert.equal(await page.getByLabel("statistics").inputValue(), "");
    assert.equal(await page.getByLabel("statistics").isEnabled(), true);
    assert.equal(await page.getByLabel("分析工具库").count(), 0);
    assert.equal(await page.getByLabel("trace CH0").isChecked(), true);
    assert.equal(await page.locator(".trace-plot").count(), 10);
    await page.getByLabel("alias").fill("motor");
    await page.getByLabel("domain").selectOption("analog");
    assert.equal(await page.getByLabel("type").inputValue(), "float");
    await page.getByLabel("type").selectOption("uint16_t");
    await page.getByLabel("core frequency").fill("168000");
    await pages.getByRole("tab", {name: "Var Viewer"}).click();
    await pages.getByRole("tab", {name: "Trace Viewer"}).click();
    await page.getByLabel("alias").waitFor();
    assert.equal(await page.getByLabel("alias").inputValue(), "motor");
    assert.equal(await page.getByLabel("domain").inputValue(), "analog");
    assert.equal(await page.getByLabel("type").inputValue(), "uint16_t");
    assert.equal(await page.getByLabel("core frequency").inputValue(), "168000");
    assert.equal(await page.getByLabel("trace CH0").isChecked(), true);
    await page.reload();
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await pages.getByRole("tab", {name: "Trace Viewer"}).click();
    await page.getByLabel("alias").waitFor();
    assert.equal(await page.getByLabel("alias").inputValue(), "motor");
    assert.equal(await page.getByLabel("core frequency").inputValue(), "168000");

    await pages.getByRole("tab", {name: "Var Viewer"}).click();
    await page.getByRole("button", {name: "Add plot"}).waitFor();
    assert.equal(await page.getByRole("region", {name: "Trace Plots"}).count(), 0);
    await showPreferences();
    assert.equal(await preferences.getByRole("slider").inputValue(),"2");
    await preferences.getByRole("button",{name:"Reset"}).click();
    await preferences.getByRole("button",{name:"Done"}).click();
    await fileMenu.click();
    assert.deepEqual(await page.locator(".mcu-menu details[open] button").allTextContents(),
      ["New","Open Ctrl+O","Save Ctrl+S","Save As..","Quit"]);
    await page.getByRole("button",{name:"New",exact:true}).click();
    const saveAsk = page.getByRole("dialog", {name: "Save?"});
    await saveAsk.waitFor();
    await saveAsk.getByRole("button", {name: "Cancel"}).click();
    await saveAsk.waitFor({state: "detached"});
    assert.equal(await page.locator(".project-title").innerText(), "Servo_Demo");
    await page.locator(".mcu-menu summary").filter({hasText:"File"}).click();
    await page.getByRole("button",{name:"New",exact:true}).click();
    await page.getByRole("dialog", {name: "Save?"}).getByRole("button", {name: "No"}).click();
    await page.locator(".project-title").filter({hasText:"Untitled"}).waitFor();
    await pages.getByRole("tab", {name: "分析", exact: true}).click();
    await page.getByLabel("分析工具库").waitFor();
    assert.equal(await page.getByRole("button", {name: "STOPPED"}).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});
