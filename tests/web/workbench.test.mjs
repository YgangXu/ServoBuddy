/**
 * Smoke E2E for the React /workbench/ shell (V1.14 Strangler path).
 * Classic /analysis remains covered by analysis.test.mjs.
 */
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
    const current = Math.sin(2 * Math.PI * 50 * t);
    const voltage = 24 + 0.5 * Math.sin(2 * Math.PI * 50 * t);
    lines.push(`${t.toFixed(3)},${current.toFixed(6)},${voltage.toFixed(6)}`);
  }
  return Buffer.from(`${lines.join("\n")}\n`);
}

async function bootWorkbench() {
  const workspace = await mkdtemp(resolve(tmpdir(), "servobuddy-wb-"));
  const server = spawn(process.env.SERVOBUDDY_TEST_PYTHON || "python",
    ["-m", "servobuddy.web_server", "--port", "0", "--workspace", workspace], {
      cwd: root, env: {...process.env, PYTHONPATH: resolve(root, "src")},
    });
  let diagnostics = "";
  server.stderr.on("data", chunk => { diagnostics += chunk.toString(); });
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
  const browser = await chromium.launch({
    ...(process.env.SERVOBUDDY_TEST_BROWSER ? {executablePath: process.env.SERVOBUDDY_TEST_BROWSER} : {}),
  });
  return {workspace, server, browser, origin, diagnostics: () => diagnostics};
}

async function shutdown({browser, server, workspace}) {
  if (browser) await browser.close();
  if (server.exitCode === null && server.pid) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  await rm(workspace, {recursive: true, force: true, maxRetries: 3});
}

async function importMotorCsv(page) {
  await page.getByRole("button", {name: "导入数据"}).click();
  await page.getByRole("heading", {name: "导入数据"}).waitFor();
  await page.locator(".import-modal input[type=file]").setInputFiles({
    name: "motor.csv",
    mimeType: "text/csv",
    buffer: motorCsv(),
  });
  await page.getByRole("button", {name: "上传并探测"}).click();
  await page.getByRole("button", {name: "预览与校验"}).click();
  await page.getByText(/可导入为数据集/).waitFor();
  await page.getByRole("button", {name: "提交导入"}).click();
  await page.getByText(/导入完成/).waitFor({timeout: 30000});
  await page.getByLabel("分析工具库").waitFor();
}

test("React workbench: import, pick FFT, run analysis, see metrics", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();
    await page.getByRole("link", {name: "分析", exact: true}).waitFor();
    await page.getByRole("link", {name: "经典分析", exact: true}).waitFor();

    await importMotorCsv(page);

    await page.getByRole("heading", {name: "常用工具"}).locator("..")
      .getByRole("button", {name: "FFT 频谱分析"}).click();
    await page.getByText("当前：FFT 频谱分析").waitFor();
    await page.getByRole("button", {name: "运行分析"}).click();
    await page.waitForFunction(() => {
      const text = document.body.innerText;
      return text.includes("分析完成") || text.includes("主频") || text.includes("dominant");
    }, null, {timeout: 45000});
    await page.getByRole("tab", {name: "结果表"}).click();
    const metrics = await page.locator(".result-body").innerText();
    assert.match(metrics, /mean|rms|dominant|主频|均方根|均值|frequency|amplitude/i);
    assert.ok(await page.locator("canvas").count() > 0);
    await page.getByRole("button", {name: "适应窗口"}).click();
    await page.getByText("点击波形查看光标处数值").waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: Task Center drawer opens and closes", {timeout: 60000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByRole("button", {name: "任务中心"}).click();
    await page.getByRole("dialog", {name: "任务中心"}).waitFor();
    await page.getByText("暂无后台任务").waitFor();
    await page.getByRole("button", {name: "关闭"}).click();
    await page.waitForFunction(() => {
      const drawer = document.getElementById("task-drawer");
      return drawer?.dataset.open === "false";
    });
    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: STFT spectrogram panel smoke", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();
    await importMotorCsv(page);

    await page.getByRole("heading", {name: "频域分析"}).locator("..")
      .getByRole("button", {name: "STFT 时频分析"}).click();
    await page.getByText("当前：STFT 时频分析").waitFor();
    await page.getByRole("button", {name: "运行分析"}).click();
    await page.waitForFunction(() => {
      const text = document.body.innerText;
      return text.includes("时频图") || text.includes("分析完成") || text.includes("frame_count");
    }, null, {timeout: 45000});
    await page.getByText(/帧 × .* 频点/).waitFor({timeout: 15000});
    assert.ok(await page.getByLabel("时频图 (STFT)").count() >= 1);
    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});


test("React workbench: lowpass derived signal smoke", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();
    await importMotorCsv(page);

    await page.getByRole("heading", {name: "常用工具"}).locator("..")
      .getByRole("button", {name: "低通滤波"}).click();
    await page.getByText("当前：低通滤波").waitFor();
    await page.getByRole("button", {name: "生成派生"}).click();
    await page.waitForFunction(() => {
      const text = document.body.innerText;
      return text.includes("分析完成") || text.includes("打开派生数据集") || text.includes("派生");
    }, null, {timeout: 45000});
    await page.getByRole("button", {name: "打开派生数据集"}).click();
    await page.getByText(/派生/).first().waitFor({timeout: 15000});
    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});
