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

    // Classic analysis remains at /analysis; primary "分析" now opens React /workbench/.
    await page.goto(`${origin}/analysis`);
    await page.getByRole("button", {name: /^数据集 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 已完成$/}).first().click();
    await page.getByRole("tab", {name: "数据集信息"}).click();
    await page.getByText("已校验完成", {exact: true}).waitFor();
    await page.getByRole("tab", {name: "原始样本"}).click();
    await page.locator("#sample-rows tr").first().waitFor();
    await page.getByLabel("样本数量").fill("16");
    await page.locator("#run-analysis").click();
    await page.getByText("rms", {exact: true}).waitFor();
    await page.getByRole("button", {name: "任务中心"}).click();
    await page.getByRole("dialog", {name: "任务中心"}).waitFor();
    await page.getByText("已成功", {exact: true}).first().waitFor();
    await page.getByRole("button", {name: "关闭", exact: true}).click();
    await page.locator("#tool").selectOption("fft");
    await page.locator("#nfft").selectOption("32");
    await page.locator("#run-analysis").click();
    await page.getByText("功率谱密度", {exact: true}).waitFor();
    const download = page.waitForEvent("download");
    await page.getByRole("button", {name: "导出 JSON"}).click();
    assert.match((await download).suggestedFilename(), /^servobuddy-.*\.json$/);
    await page.locator("#tool").selectOption("compare");
    await page.locator("#compare-channel").selectOption({label: "current (A)"});
    await page.locator("#run-analysis").click();
    await page.getByText("pearson r", {exact: true}).waitFor();
    await page.getByRole("button", {name: "关闭数据集"}).click();
    await page.getByText("尚未打开数据集", {exact: true}).waitFor();
    await page.getByRole("tab", {name: "历史"}).click();
    await page.getByRole("button", {name: /^FFT \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 已成功 · 数据集 /}).first().click();
    await page.getByText("功率谱密度", {exact: true}).waitFor();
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
