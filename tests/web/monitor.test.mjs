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

test("browser records, replays, inspects, analyzes and reopens a saved result", {timeout: 45000}, async () => {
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
    await page.getByText("Local service online").waitFor();
    await page.getByRole("button", {name: "Connect Simulator"}).click();
    await page.getByRole("button", {name: "Start Stream"}).click();
    await page.getByText(/Samples \d+/).waitFor();
    assert.equal(await page.locator("#legend span").count(), 2);

    await page.getByRole("searchbox").fill("current");
    assert.equal(await page.locator("#variables .variable").count(), 1);
    await page.getByRole("button", {name: "Remove current"}).click();
    assert.equal(await page.locator("#legend span").count(), 1);
    await page.getByRole("button", {name: "Add current"}).click();
    assert.equal(await page.locator("#legend span").count(), 2);
    await page.getByRole("checkbox", {name: "current"}).uncheck();
    assert.equal(await page.locator("#legend span").count(), 1);
    await page.getByRole("checkbox", {name: "current"}).check();
    await page.getByRole("button", {name: "Pause display"}).click();
    await page.getByRole("button", {name: "Resume display"}).waitFor();
    const frozen = await page.locator("#frame-info").textContent();
    await page.waitForTimeout(250);
    assert.equal(await page.locator("#frame-info").textContent(), frozen);
    await page.getByRole("button", {name: "Resume display"}).click();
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
    await page.getByRole("button", {name: "Fit", exact: true}).click();

    await page.getByRole("button", {name: "Start recording"}).click();
    await page.getByRole("button", {name: "Stop recording"}).waitFor();
    await page.reload();
    await page.getByRole("button", {name: "Stop recording"}).waitFor();
    await page.getByRole("button", {name: "Stop Stream", exact: true}).waitFor();
    await page.getByRole("button", {name: "Stop recording"}).click();
    await page.getByText(/Dataset .* complete/).waitFor();
    await page.getByRole("button", {name: "Open", exact: true}).click();
    await page.getByText("REPLAY", {exact: true}).waitFor();
    await page.waitForFunction(() => document.querySelector("#frame-info").textContent.startsWith("Samples"));
    await page.locator("#speed").selectOption(".5");
    await page.locator("#seek").fill(await page.locator("#seek").getAttribute("min"));
    await page.getByRole("button", {name: "Return to Live"}).click();
    await page.getByText("LIVE", {exact: true}).waitFor();
    await page.getByRole("button", {name: "Stop Stream", exact: true}).click();
    await page.getByRole("button", {name: "Start Stream", exact: true}).waitFor();

    await page.getByRole("link", {name: "Analysis", exact: true}).click();
    await page.getByRole("button", {name: /^Dataset [a-f0-9]+ complete$/}).first().click();
    await page.getByText("Verified complete", {exact: true}).waitFor();
    await page.locator("#sample-rows tr").first().waitFor();
    await page.getByLabel("Sample count").fill("16");
    await page.getByRole("button", {name: "Run analysis"}).click();
    await page.getByText("rms", {exact: true}).waitFor();
    await page.locator("#tool").selectOption("fft");
    await page.locator("#nfft").selectOption("32");
    await page.getByRole("button", {name: "Run analysis"}).click();
    await page.getByText("Power spectral density", {exact: true}).waitFor();
    const download = page.waitForEvent("download");
    await page.getByRole("button", {name: "Export JSON"}).click();
    assert.match((await download).suggestedFilename(), /^servobuddy-.*\.json$/);
    await page.locator("#tool").selectOption("compare");
    await page.locator("#compare-channel").selectOption({label: "current (A)"});
    await page.getByRole("button", {name: "Run analysis"}).click();
    await page.getByText("pearson r", {exact: true}).waitFor();
    await page.getByRole("button", {name: "Close Dataset"}).click();
    await page.getByText("No dataset open", {exact: true}).waitFor();
    await page.getByRole("button", {name: /^FFT [a-f0-9]+ succeeded$/}).first().click();
    await page.getByText("Power spectral density", {exact: true}).waitFor();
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
