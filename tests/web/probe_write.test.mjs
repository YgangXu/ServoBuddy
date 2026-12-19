/**
 * Table Write value follows MCUViewer: Enter writes while the probe session is RUNNING.
 * Erase and download stay behind a stopped session and a confirmation.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {stopServer} from "./stop_server.mjs";
import {chromium} from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("Var Viewer writes a running probe value and confirms flash actions", {timeout: 60000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-write-"));
  const fake = resolve(workspace, "fake-probe.json");
  await writeFile(fake, JSON.stringify({
    kind: "STLINK", serial: "FAKE123", memory: {"0x20000000": "2a"},
  }));
  const server = spawn(process.env.SERVOBUDDY_TEST_PYTHON || "python",
    ["-m", "servobuddy.web_server", "--port", "0", "--workspace", workspace], {
      cwd: root, env: {...process.env, PYTHONPATH: resolve(root, "src"), SERVOBUDDY_FAKE_PROBE: fake},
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
    page.on("dialog", dialog => dialog.accept());
    await page.goto(`${origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByRole("button", {name: "Add variable"}).click();
    await page.getByRole("button", {name: "-new0"}).waitFor();
    await page.getByRole("button", {name: "-new0"}).click({button: "right"});
    await page.getByRole("menuitem", {name: "Properties"}).click();
    const editor = page.getByRole("dialog", {name: "Variable Edit"});
    await editor.getByLabel("base type").selectOption("uint8_t");
    await editor.getByRole("button", {name: "Done"}).click();
    await editor.waitFor({state: "hidden"});
    await page.locator(".mcu-table").getByRole("button", {name: "-new0", exact: true})
      .dragTo(page.locator(".mcu-series"));
    await page.locator(".plot-caption span").filter({hasText: "new plot0"}).dblclick();
    const plot = page.getByRole("dialog", {name: "Plot Edit"});
    await plot.getByLabel("type").selectOption("Table");
    await plot.getByRole("button", {name: "Done"}).click();
    await plot.waitFor({state: "hidden"});
    await page.getByText("Options", {exact: true}).click();
    await page.getByRole("button", {name: "Acquisition settings..."}).click();
    const settings = page.getByRole("dialog", {name: "Acquisition Settings"});
    await settings.getByLabel("Debug probe S/N").selectOption("FAKE123");
    assert.equal(await settings.getByLabel("Erase chip").isEnabled(), true);
    await settings.getByRole("button", {name: "Done"}).click();
    await page.getByRole("button", {name: "STOPPED"}).click();
    await page.getByRole("button", {name: "RUNNING"}).waitFor();
    const table = page.locator(".value-scroll table").first();
    const read = table.locator("tbody tr").filter({hasText: "-new0"}).first().locator("td").nth(2);
    await read.filter({hasText: /^42$/}).waitFor();
    const write = table.getByLabel("Write value -new0").first();
    await write.fill("7");
    await write.press("Enter");
    await read.filter({hasText: /^7$/}).waitFor();
    await page.getByRole("button", {name: "RUNNING"}).click();
    await page.getByRole("button", {name: "STOPPED"}).waitFor();
    await page.getByText("Options", {exact: true}).click();
    await page.getByRole("button", {name: "Acquisition settings..."}).click();
    await settings.getByLabel("Erase chip").click();
    await settings.getByText("Flash erased").waitFor();
    await settings.locator("input[aria-label='Firmware']").setInputFiles({
      name: "app.bin", mimeType: "application/octet-stream", buffer: Buffer.from([1, 2, 3, 4]),
    });
    await settings.getByLabel("Download firmware").click();
    await settings.getByText("Firmware downloaded").waitFor();
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(workspace, {recursive: true, force: true});
  }
});
