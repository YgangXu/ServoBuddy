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

function motorCsv() {
  const lines = ["t,current,voltage"];
  for (let i = 0; i < 1000; i++) {
    const t = i / 1000;
    const current = Math.sin(2 * Math.PI * 50 * t) + 0.3 * Math.sin(2 * Math.PI * 120 * t);
    const voltage = 24 + 0.5 * Math.sin(2 * Math.PI * 50 * t + 0.3);
    lines.push(`${t.toFixed(3)},${current.toFixed(6)},${voltage.toFixed(6)}`);
  }
  return Buffer.from(lines.join("\n") + "\n");
}

const cursorScript = () => {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;z-index:99999;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;" +
      "background:rgba(220,40,40,.55);border:2px solid #fff;pointer-events:none;transition:transform .05s";
    document.body.append(dot);
    addEventListener("mousemove", event => { dot.style.left = `${event.clientX}px`; dot.style.top = `${event.clientY}px`; });
  });
};

test("A4 workbench: import, spectral features, derived signals, STFT, correlation, rerun and workflow",
  {timeout: 150000}, async () => {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-a4-"));
  const server = spawn(process.env.SERVOBUDDY_TEST_PYTHON || "python",
    ["-m", "servobuddy.web_server", "--port", "0", "--workspace", workspace], {
      cwd: root, env: {...process.env, PYTHONPATH: resolve(root, "src")},
    });
  let browser, context;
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
    browser = await chromium.launch({
      ...(process.env.SERVOBUDDY_TEST_BROWSER ? {executablePath: process.env.SERVOBUDDY_TEST_BROWSER} : {}),
      slowMo: Number(process.env.SERVOBUDDY_TEST_SLOWMO || 0),
    });
    const viewport = {width: 1440, height: 900};
    context = await browser.newContext({
      viewport,
      ...(process.env.SERVOBUDDY_TEST_VIDEO_DIR
        ? {recordVideo: {dir: process.env.SERVOBUDDY_TEST_VIDEO_DIR, size: viewport}} : {}),
    });
    await context.addInitScript(cursorScript);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const shot = async name => {
      if (process.env.SERVOBUDDY_TEST_SCREENSHOTS) {
        await page.screenshot({path: resolve(process.env.SERVOBUDDY_TEST_SCREENSHOTS, `${name}.png`)});
      }
    };
    const click = async locator => { await locator.hover(); await locator.click(); };
    const run = async () => {
      const previous = await page.locator("#provenance").textContent();
      await click(page.locator("#run-analysis"));
      await page.waitForFunction(text => document.querySelector("#provenance").textContent !== text
        && document.querySelector("#provenance").textContent.startsWith("结果"), previous);
      const failure = await page.locator("#analysis-notice").textContent();
      assert.equal(failure, "", failure);
    };

    await page.goto(`${origin}/analysis`);
    await page.getByText("本地服务在线").waitFor();
    await page.getByLabel("经典分析迁移提示").waitFor();
    await page.getByRole("link", {name: "打开新工作台"}).waitFor();

    // A0 import wizard (dialog)
    await click(page.getByRole("button", {name: "导入数据"}));
    await page.locator("#import-dialog").waitFor();
    await page.locator("#import-file").setInputFiles({name: "motor_test.csv", mimeType: "text/csv", buffer: motorCsv()});
    await click(page.getByRole("button", {name: "上传并探测"}));
    await page.locator("#import-channels .import-channel").nth(2).waitFor();
    await page.getByLabel("单位 current").fill("A");
    await page.getByLabel("单位 voltage").fill("V");
    await click(page.getByRole("button", {name: "预览与校验"}));
    await page.getByText(/可导入为数据集/).waitFor();
    await click(page.getByRole("button", {name: "提交导入"}));
    await page.locator("#analysis-notice").getByText(/导入完成/).waitFor();
    await page.getByRole("tab", {name: "数据集信息"}).click();
    await page.getByText("已校验完成", {exact: true}).waitFor();
    await page.getByRole("button", {name: /^导入 .+ 已完成 · motor_test\.csv$/}).waitFor();
    await shot("01-import");

    // Analysis range defaults to the whole channel; primary channel is marked selected
    assert.equal(await page.getByLabel("样本数量").inputValue(), "1000");
    await page.locator("#range-hint").getByText(/1000 \/ 1000 样本/).waitFor();
    const selectedChannel = page.locator('#analysis-channels .selection[aria-current="true"]');
    assert.equal(await selectedChannel.count(), 1);
    await click(page.locator("#analysis-channels .selection").nth(1));
    await page.locator("#waveform-title").getByText(/voltage/).waitFor();
    assert.match(await selectedChannel.textContent(), /^voltage/);
    await click(page.locator("#analysis-channels .selection").nth(0));
    await page.locator("#waveform-title").getByText(/current/).waitFor();
    await page.locator("#first").fill("100");
    await page.locator("#first").press("Tab");
    await page.locator("#range-hint").getByText(/900 \/ 1000 样本/).waitFor();
    await click(page.getByRole("button", {name: "全部样本"}));
    await page.locator("#range-hint").getByText(/1000 \/ 1000 样本/).waitFor();
    // Multi-select: both channels can stay checked while primary is current
    await page.locator('#analysis-channels input[aria-label="显示 voltage"]').check();
    await page.locator("#waveform-title").getByText(/current \+ voltage|voltage \+ current/).waitFor();

    // A1 statistics with crest factor
    await page.getByLabel("样本数量").fill("1000");
    await page.locator("#tool").selectOption("statistics");
    await run();
    await page.getByRole("tab", {name: "结果表"}).click();
    await page.getByText("crest factor", {exact: true}).scrollIntoViewIfNeeded();
    await page.getByText("crest factor", {exact: true}).waitFor();

    // A2 spectrum with flat-top window, bands, peaks and ASD view
    await page.locator("#tool").selectOption("fft");
    await page.locator("#nfft").selectOption("1024");
    await page.locator("#window-function").selectOption("flattop");
    await page.getByLabel(/频带/).fill("0-80, 80-200");
    await run();
    await page.getByRole("tab", {name: "结果表"}).click();
    await page.getByText("snr db", {exact: true}).scrollIntoViewIfNeeded();
    await page.getByText("snr db", {exact: true}).waitFor();
    await page.getByRole("tab", {name: "频谱特征"}).click();
    await page.locator("#feature-rows tr").first().waitFor();
    assert.ok(await page.locator("#feature-rows tr").count() >= 3);
    await page.locator("#second-column").selectOption("3");
    await page.getByText("幅值谱密度", {exact: true}).waitFor();
    await page.locator("#amplitude-chart").click({position: {x: 200, y: 60}});
    await page.waitForFunction(() => document.querySelector("#cursor-readout").textContent.includes("frequency_hz"));
    await shot("02-fft-features");

    // Welch PSD
    await page.locator("#spectral-method").selectOption("welch");
    await page.locator("#nfft").selectOption("256");
    await page.getByLabel("分段长度").first().fill("256");
    await run();
    await page.getByText("segment count", {exact: true}).waitFor();

    // A3 transform -> derived dataset
    await page.locator("#tool").selectOption("transform");
    await page.locator("#operation").selectOption("filter");
    await page.getByLabel("参数 (JSON)").fill(JSON.stringify({family: "iir", kind: "lowpass", cutoff_hz: 80, order: 4, direction: "zero_phase"}));
    await page.getByLabel("输出名称").fill("current_lp80");
    await run();
    await page.locator("#waveform-title").getByText(/^原始 ·/).waitFor();
    await page.locator("#comparison-title").getByText(/派生 · 滤波 · current_lp80/).waitFor();
    await page.getByRole("button", {name: /^派生 .+ 已完成 · filter$/}).waitFor();
    await click(page.getByRole("button", {name: "打开派生数据集"}));
    await page.locator("#dataset-subtitle").getByText(/^派生 /).waitFor();
    await page.locator("#comparison-chart").waitFor({state: "visible"});
    await page.locator("#comparison-title").getByText(/派生 ·/).waitFor();
    await shot("03-derived");

    // A2 STFT on the derived signal
    await page.locator("#tool").selectOption("stft");
    await page.getByLabel("样本数量").fill("1000");
    await run();
    await page.locator("#stft-note").getByText(/帧/).waitFor();
    await page.waitForTimeout(200);
    await shot("04-stft");
    if (process.env.SERVOBUDDY_TEST_SCREENSHOTS) {
      await page.locator("#stft-panel").screenshot({path: resolve(process.env.SERVOBUDDY_TEST_SCREENSHOTS, "04-stft-panel.png")});
    }

    // A3 autocorrelation
    await page.locator("#tool").selectOption("correlation");
    await page.getByLabel("最大滞后（样本）").fill("60");
    await run();
    await page.getByText(/相关函数/).waitFor();

    // A5 rerun creates a new run from the frozen request
    await page.getByRole("tab", {name: "历史"}).click();
    const runsBefore = await page.locator("#runs .selection").count();
    await click(page.getByRole("button", {name: "重新运行"}));
    await page.waitForFunction(count => document.querySelectorAll("#runs .selection").length > count, runsBefore);

    // Long lists: filters for record type and dataset search
    assert.equal(await page.locator("#runs").getByText(/^导入 /).count(), 0);
    await page.locator("#run-filter").selectOption("io");
    await page.locator("#runs .selection").filter({hasText: /^导入 /}).first().waitFor();
    await page.locator("#run-filter").selectOption("analysis");
    await page.getByRole("tab", {name: "数据", exact: true}).click();
    await page.getByLabel("搜索数据集").fill("motor");
    assert.equal(await page.locator("#dataset-list .selection").count(), 1);
    await page.getByLabel("搜索数据集").fill("");

    // A5 workflow: derivative -> statistics, back on the imported dataset
    await click(page.getByRole("button", {name: /^导入 .+ 已完成/}));
    await page.getByRole("tab", {name: "数据集信息"}).click();
    await page.getByText("已校验完成", {exact: true}).waitFor();
    await click(page.getByText("预处理工作流", {exact: true}));
    await page.getByLabel("派生步骤 (JSON 数组)").fill(JSON.stringify([
      {operation: "detrend", parameters: {mode: "linear"}},
      {operation: "derivative", parameters: {order: 1}},
    ]));
    await page.locator("#tool").selectOption("statistics");
    await page.getByLabel("样本数量").fill("1000");
    await click(page.getByRole("button", {name: "运行工作流"}));
    await page.getByText(/工作流节点 2 · statistics/).waitFor();
    await shot("05-workflow");
    assert.equal(await page.locator("#analysis-notice").textContent(), "");

    // SB-M0-ANL-016 layout restore: collapsed/expanded panels and tool survive a reload
    await click(page.getByText("来源追溯", {exact: true}));
    await page.waitForFunction(() => localStorage.getItem("servobuddy.layout.provenance") === "0");
    await page.reload();
    await page.getByText("本地服务在线").waitFor();
    assert.equal(await page.locator("details[data-persist=workflow]").evaluate(element => element.open), true);
    assert.equal(await page.locator("details[data-persist=provenance]").evaluate(element => element.open), false);
    assert.equal(await page.locator("#tool").inputValue(), "statistics");
    await page.waitForTimeout(300);
    assert.deepEqual(errors, []);
  } finally {
    if (context) await context.close();
    if (browser) await browser.close();
    if (server.exitCode === null && server.pid) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await rm(workspace, {recursive: true, force: true, maxRetries: 3});
  }
});
