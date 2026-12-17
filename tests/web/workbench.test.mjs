/**
 * React /workbench/ E2E — smoke + classic A0–A5 parity coverage.
 * Classic /analysis is removed; analysis.test.mjs only checks the redirect.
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
    const current = Math.sin(2 * Math.PI * 50 * t) + 0.3 * Math.sin(2 * Math.PI * 120 * t);
    const voltage = 24 + 0.5 * Math.sin(2 * Math.PI * 50 * t + 0.3);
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

async function setCanvasLayout(page, layout) {
  await page.getByRole("tab", {name: "图形"}).click();
  await page.getByLabel("画布布局").selectOption(layout);
}

async function importMotorCsv(page, {units = false} = {}) {
  await page.getByRole("button", {name: "导入数据"}).click();
  await page.getByRole("heading", {name: "导入数据"}).waitFor();
  await page.locator(".import-modal input[type=file]").setInputFiles({
    name: "motor_test.csv",
    mimeType: "text/csv",
    buffer: motorCsv(),
  });
  await page.getByRole("button", {name: "上传并探测"}).click();
  if (units) {
    const currentUnit = page.getByLabel(/单位.*current|current.*单位/i).first();
    const voltageUnit = page.getByLabel(/单位.*voltage|voltage.*单位/i).first();
    if (await currentUnit.count()) await currentUnit.fill("A");
    if (await voltageUnit.count()) await voltageUnit.fill("V");
  }
  await page.getByRole("button", {name: "预览与校验"}).click();
  await page.getByText(/可导入为数据集/).waitFor();
  await page.getByRole("button", {name: "提交导入"}).click();
  await page.getByText(/导入完成/).waitFor({timeout: 30000});
  await page.getByLabel("分析工具库").waitFor();
  // Ensure analysis selection is on (click again would clear a light-blue selection).
  const channel = page.locator(".channel-list").getByRole("button", {name: "current", exact: true});
  await channel.waitFor({timeout: 15000});
  if (await channel.getAttribute("aria-pressed") !== "true") {
    await channel.click();
  }
  assert.equal(await channel.getAttribute("aria-pressed"), "true");
}

async function selectChannel(page, name, {multi = false} = {}) {
  const channel = page.locator(".channel-list").getByRole("button", {name, exact: true});
  await channel.waitFor({timeout: 15000});
  if (multi) {
    await channel.click({modifiers: ["ControlOrMeta"]});
    return;
  }
  // Plain select is idempotent — a second click clears light-blue selection.
  if (await channel.getAttribute("aria-pressed") !== "true") {
    await channel.click();
  }
  assert.equal(await channel.getAttribute("aria-pressed"), "true");
}

async function expectCurrentTool(page, label) {
  // Status strip and inspector both show "当前：…"; prefer the inspector object line.
  await page.locator(".inspector-object").filter({hasText: `当前：${label}`}).first().waitFor();
}

async function toolControl(page, categoryLabel, toolName) {
  const menu = page.getByRole("menu", {name: categoryLabel});
  if (!(await menu.count())) {
    await page.getByRole("button", {name: categoryLabel, exact: true}).click();
  }
  return page.getByRole("menu", {name: categoryLabel})
    .getByRole("menuitem", {name: toolName, exact: true});
}

async function pickTool(page, categoryLabel, toolName) {
  await (await toolControl(page, categoryLabel, toolName)).click();
}

async function openChromeMore(page) {
  const menu = page.getByRole("menu", {name: "更多"});
  if (!(await menu.count())) {
    await page.getByRole("button", {name: "更多", exact: true}).click();
  }
  return page.getByRole("menu", {name: "更多"});
}

async function openPanelMore(page, panelTitle) {
  const label = `${panelTitle} 更多操作`;
  const menu = page.getByRole("menu", {name: label});
  if (!(await menu.count())) {
    await page.getByRole("button", {name: label}).click();
  }
  return page.getByRole("menu", {name: label});
}

async function clickRunAndWait(page, buttonName = "运行分析", {doneText = "分析完成"} = {}) {
  let button = page.getByRole("button", {name: buttonName});
  if (buttonName === "重新运行" || buttonName === "导出 JSON") {
    await openChromeMore(page);
    button = page.getByRole("menu", {name: "更多"}).getByRole("menuitem", {name: buttonName});
  }
  const beforeBody = await page.locator(".result-body").innerText().catch(() => "");
  const responsePromise = page.waitForResponse(response => {
    if (response.request().method() !== "POST") return false;
    const url = response.url();
    return /\/analysis-runs(?:\/[^/]+\/rerun)?$/.test(url)
      || /\/analysis-workflows$/.test(url);
  }, {timeout: 45000});
  await button.click();
  const response = await responsePromise;
  if (!response.ok()) {
    throw new Error(`analysis HTTP ${response.status()}: ${await response.text()}`);
  }
  await page.waitForFunction(({done}) => {
    const status = document.querySelector("[data-testid='run-messages']")?.textContent || "";
    if (/失败|错误|Error|ANALYSIS_/.test(status) && !status.includes(done) && !/派生数据已生成/.test(status)) {
      return true;
    }
    if (/运行中/.test(status)) return false;
    return status.includes(done)
      || status.includes("工作流完成")
      || status.includes("重新运行完成")
      || status.includes("派生数据已生成");
  }, {done: doneText}, {timeout: 45000});
  const status = await page.locator("[data-testid='run-messages']").textContent() || "";
  if (/失败|错误|Error|ANALYSIS_/.test(status)
    && !status.includes(doneText)
    && !status.includes("派生数据已生成")) {
    throw new Error(`analysis failed: ${status}`);
  }
  // Analysis completion leaves 关键指标 selected; ensure metrics are visible for follow-up asserts.
  const metricsTab = page.getByRole("tab", {name: "关键指标"});
  if (await metricsTab.count()) {
    await metricsTab.click();
  }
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
    await page.getByRole("navigation", {name: "主导航"}).getByRole("link", {name: "分析", exact: true}).waitFor();
    assert.equal(await page.locator(".sample-plot").count(), 0);
    assert.equal(
      await page.getByRole("navigation", {name: "主导航"}).getByRole("link", {name: "经典分析"}).count(),
      0,
    );
    await openChromeMore(page);
    assert.equal(await page.getByRole("menuitem", {name: "经典分析"}).count(), 0);

    let autoRuns=0;
    page.on("request",r=>{if (r.method()==="POST" && r.url().endsWith("/analysis-runs")) autoRuns++;});
    await importMotorCsv(page);
    const dataset=page.getByRole("button",{name:"motor_test",exact:true});
    assert.ok(await dataset.getAttribute("title"));
    const current=page.locator(".channel-list").getByRole("button",{name:"current",exact:true});
    const voltage=page.locator(".channel-list").getByRole("button",{name:"voltage",exact:true});
    await current.click();
    const trace=page.locator('.chart-panel[data-panel-id="time"] strong');
    await trace.filter({hasText:"current"}).waitFor();
    assert.equal(await page.locator(".chart-panel").count(),1);
    await voltage.click();
    await trace.filter({hasText:"voltage"}).waitFor();
    assert.equal(await current.getAttribute("aria-pressed"),"false");
    await current.click();
    await trace.filter({hasText:"current"}).waitFor();
    assert.equal(autoRuns,0);
    await page.getByRole("button",{name:"综合分析",exact:true}).click();
    await page.locator('canvas[data-mode="scatter"][data-count="1000"]').waitFor();
    await page.locator('canvas[data-mode="bode"]').waitFor();
    assert.equal(await page.locator(".chart-panel").count(), 4);
    assert.equal(await current.getAttribute("aria-pressed"),"true");
    await voltage.click({modifiers:["ControlOrMeta"]});
    await page.locator('.chart-panel[data-panel-id="board-0"] strong').filter({hasText:"voltage"}).waitFor();
    await current.click({modifiers:["ControlOrMeta"]});
    assert.equal(
      await page.locator(".channel-select[aria-current=true] .channel-name").innerText(),
      "voltage",
    );
    assert.equal(await voltage.getAttribute("aria-pressed"),"true");
    // Legend reverse-selects the channel as analysis input.
    const legendCurrent = page.getByRole("button", {name: "定位通道 current"});
    await legendCurrent.waitFor({timeout: 10000});
    await legendCurrent.click();
    assert.equal(await current.getAttribute("aria-pressed"), "true");
    assert.equal(
      await page.locator(".channel-select[aria-current=true] .channel-name").innerText(),
      "current",
    );
    // Sole selected channel: click again clears analysis selection.
    await current.click();
    assert.equal(await current.getAttribute("aria-pressed"), "false");
    assert.equal(await voltage.getAttribute("aria-pressed"), "false");
    await current.click();
    assert.equal(await current.getAttribute("aria-pressed"), "true");
    await page.getByLabel("当前图表").selectOption("1");
    await page.locator(".result-body").getByText("主频", {exact:true}).waitFor();
    const frequency=await page.locator(".result-body tr").filter({has:page.getByText("主频",{exact:true})}).locator("td").nth(1).innerText();
    assert.ok(Math.abs(Number(frequency)-50)<1, "Expected 50 Hz, received "+frequency);
    let requests=0;
    page.on("request",r=>{if (r.method()==="POST" && r.url().endsWith("/analysis-runs")) requests++;});
    await page.getByRole("button",{name:"显示 PSD"}).click();
    await page.getByLabel("当前图表").selectOption("2");
    await page.getByRole("button",{name:"显示 Nyquist"}).click();
    await page.locator('canvas[data-mode="nyquist"]').waitFor();
    assert.equal(requests,0);
    await page.getByLabel("当前图表").selectOption("3");
    await page.getByLabel("样本数量").fill("500");
    await clickRunAndWait(page,"仅运行当前图表");
    await page.locator('canvas[data-mode="scatter"][data-count="500"]').waitFor();
    assert.equal(requests,1);
    await page.getByLabel("样本数量").fill("1000");
    await page.getByText(/请运行分析更新指标/).waitFor();

    await pickTool(page, "频域分析", "FFT 频谱分析");
    assert.equal(await page.locator(".chart-panel").count(),4);
    await expectCurrentTool(page, "FFT 频谱分析");
    await clickRunAndWait(page);
    await page.getByRole("tab", {name: "关键指标"}).click();
    const metrics = await page.locator(".result-body").innerText();
    assert.match(metrics, /mean|rms|dominant|主频|均方根|均值|frequency|amplitude/i);
    assert.ok(await page.locator("canvas").count() > 0);
    await page.getByLabel("起始样本").fill("100");
    await page.getByRole("tab",{name:"数据信息"}).click();
    await page.locator(".sample-table tbody tr").first().waitFor();
    assert.equal(await page.locator(".sample-table tbody tr").first().locator("td").first().innerText(),"0");
    await page.getByRole("tab",{name:"关键指标"}).click();
    await page.getByRole("tablist", {name: "分析页签"}).getByRole("tab").nth(1).waitFor();
    await page.getByRole("tab", {name: "图形"}).click();
    await page.getByRole("button", {name: "适应窗口"}).click();
    await page.getByText("点击波形查看光标处数值").waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: category menus list tools without search/favorites rails", {timeout: 90000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();
    assert.equal(await page.getByLabel("搜索分析工具").count(), 0);
    assert.equal(await page.getByRole("heading", {name: "常用工具"}).count(), 0);
    assert.equal(await page.getByRole("heading", {name: "最近使用"}).count(), 0);

    const chrome = page.locator(".chrome-row");
    assert.equal(await chrome.locator(".tool-library").count(), 1);
    assert.equal(await chrome.locator(".run-actions").count(), 1);
    const aligned = await chrome.evaluate(node => {
      const tools = node.querySelector(".tool-menu-trigger");
      const action = node.querySelector(".run-actions > button, .run-actions .task-entry button");
      if (!tools || !action) return {ok: false, reason: "missing"};
      const a = tools.getBoundingClientRect();
      const b = action.getBoundingClientRect();
      return {
        ok: Math.abs(a.top - b.top) <= 2 && Math.abs(a.height - b.height) <= 4,
        tool: {top: a.top, height: a.height, text: tools.textContent},
        action: {top: b.top, height: b.height, text: action.textContent},
      };
    });
    assert.equal(aligned.ok, true, JSON.stringify(aligned));

    assert.equal(await page.locator(".range-strip .overview-wrap").count(), 1);
    const rangeHeight = await page.locator(".range-strip").evaluate(node=>node.clientHeight);
    assert.ok(rangeHeight<=74, "Sample toolbar should remain compact");

    await pickTool(page, "时频分析", "短时傅里叶 STFT");
    await expectCurrentTool(page, "短时傅里叶 STFT");

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: PID calculator runs via unified client tool path", {timeout: 90000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();

    await pickTool(page, "工程计算", "PID 参数计算器");
    await expectCurrentTool(page, "PID 参数计算器");
    await page.getByLabel("极限增益 Ku").fill("2");
    await page.getByLabel("振荡周期 Pu").fill("1");
    const runButton = page.locator(".run-actions button.primary");
    await runButton.waitFor();
    assert.match(await runButton.innerText(), /计算/);
    await runButton.click();
    await page.getByText("计算完成").waitFor();
    await page.getByRole("tab", {name: "关键指标"}).click();
    const metrics = await page.locator(".result-body").innerText();
    assert.match(metrics, /Kp/i);
    assert.match(metrics, /1\.2|1\.200/);

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: undo and redo view layout changes", {timeout: 90000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();

    assert.equal(await page.getByRole("button", {name: "撤销"}).isDisabled(), true);
    await setCanvasLayout(page, "split");
    assert.ok(await page.locator(".chart-grid").evaluate(node => node.classList.contains("layout-split")));
    assert.equal(await page.getByRole("button", {name: "撤销"}).isDisabled(), false);

    await page.getByRole("button", {name: "撤销"}).click();
    assert.ok(await page.locator(".chart-grid").evaluate(node => !node.classList.contains("layout-split")));
    assert.equal(await page.getByRole("button", {name: "重做"}).isDisabled(), false);

    await page.getByRole("button", {name: "重做"}).click();
    assert.ok(await page.locator(".chart-grid").evaluate(node => node.classList.contains("layout-split")));

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: chart panel reorder with move buttons", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await importMotorCsv(page);
    await pickTool(page, "频域分析", "FFT 频谱分析");
    await clickRunAndWait(page);
    await setCanvasLayout(page, "split");
    await page.locator('.chart-panel[data-panel-id="amplitude"]').waitFor();
    await page.locator('.chart-panel[data-panel-id="psd"]').waitFor();

    const before = await page.locator(".chart-panel").evaluateAll(
      nodes => nodes.map(node => node.getAttribute("data-panel-id")),
    );
    assert.ok(before.includes("amplitude") && before.includes("psd"));

    await openPanelMore(page, "幅度谱");
    await page.getByRole("menuitem", {name: "下移 幅度谱"}).click();
    const after = await page.locator(".chart-panel").evaluateAll(
      nodes => nodes.map(node => node.getAttribute("data-panel-id")),
    );
    assert.ok(after.indexOf("amplitude") > after.indexOf("psd"));

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: chart panel maximize copy close and layout templates", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await importMotorCsv(page);

    await pickTool(page, "频域分析", "FFT 频谱分析");
    await clickRunAndWait(page);
    await page.locator('.chart-panel[data-panel-id="amplitude"]').waitFor();

    await setCanvasLayout(page, "split");
    assert.ok(await page.locator(".chart-grid").evaluate(node => node.classList.contains("layout-split")));

    await page.getByRole("button", {name: "最大化 幅度谱"}).evaluate(node => node.click());
    assert.ok(await page.locator(".chart-grid").evaluate(node => node.classList.contains("is-maximized")));
    await page.getByRole("button", {name: "还原分屏"}).click();
    assert.equal(
      await page.locator(".chart-grid").evaluate(node => node.classList.contains("is-maximized")),
      false,
    );

    await openPanelMore(page, "幅度谱");
    await page.getByRole("menuitem", {name: "复制 幅度谱"}).click();
    await page.getByText("幅度谱（副本）").waitFor();

    await setCanvasLayout(page, "single");
    await page.getByText(/另有 \d+ 个图表面板未显示/).waitFor();
    await page.getByRole("button", {name: "切换布局以显示全部"}).click();
    await page.getByText("幅度谱（副本）").waitFor();

    await openPanelMore(page, "幅度谱（副本）");
    await page.getByRole("menuitem", {name: "关闭 幅度谱（副本）"}).click();
    assert.equal(await page.getByText("幅度谱（副本）").count(), 0);
    await page.getByRole("button", {name: /恢复已关闭面板/}).waitFor();

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: Schema Inspector advanced fold and Welch conditions", {timeout: 90000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();

    await pickTool(page, "频域分析", "FFT 频谱分析");
    await expectCurrentTool(page, "FFT 频谱分析");
    await page.getByLabel("算法参数表单").waitFor();
    assert.equal(await page.getByLabel("频谱范围").count(), 0);
    await page.getByRole("button", {name: "展开高级参数"}).click();
    await page.getByLabel("频谱范围").waitFor();
    await page.getByRole("button", {name: "收起高级参数"}).click();
    assert.equal(await page.getByLabel("频谱范围").count(), 0);

    await pickTool(page, "频域分析", "功率谱密度 PSD");
    await page.getByLabel("估计方法").selectOption("periodogram");
    assert.equal(await page.getByLabel("段长").count(), 0);
    await page.getByLabel("估计方法").selectOption("welch");
    await page.getByLabel("段长").waitFor();
    await page.getByLabel("重叠率").waitFor();
    await page.getByText("参数可用").waitFor();

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: chart tabs open on successive runs and close back to live", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();
    await importMotorCsv(page);

    await pickTool(page, "时域分析", "基础统计测量");
    await clickRunAndWait(page);
    await page.getByRole("tablist", {name: "分析页签"}).getByRole("tab").nth(1).waitFor();

    await pickTool(page, "频域分析", "FFT 频谱分析");
    await clickRunAndWait(page);
    const tabs = page.getByRole("tablist", {name: "分析页签"}).getByRole("tab");
    assert.ok(await tabs.count() >= 3); // dataset canvas + statistics + fft
    // Dataset / observe canvas (live placeholder is dropped once a dataset opens).
    await tabs.first().click();
    assert.equal(await page.getByRole("button", {name: "仅计算指标"}).count(), 0);
    await page.getByLabel("结果检查器").waitFor();
    await page.getByLabel("分析页签").getByRole("button", {name: /关闭/}).first().click();
    assert.ok(await tabs.count() >= 2);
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
    await page.getByRole("dialog", {name: "任务中心"}).getByRole("button", {name: "关闭", exact: true}).click();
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

    await pickTool(page, "时频分析", "短时傅里叶 STFT");
    await expectCurrentTool(page, "短时傅里叶 STFT");
    await clickRunAndWait(page);
    await page.getByLabel("时频图 (STFT)").first().waitFor({timeout: 15000});
    await page.locator(".spectrogram-note").getByText(/帧/).waitFor({state: "attached", timeout: 15000});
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

    await pickTool(page, "信号处理", "数字滤波器");
    await expectCurrentTool(page, "数字滤波器");
    await page.getByLabel("截止频率").waitFor();
    await page.getByLabel("设计方法").selectOption("butterworth");
    assert.equal(await page.getByLabel("运算参数").count(), 0);
    await clickRunAndWait(page, "生成派生");
    // Transform auto-opens the derived dataset for the observe → analyze lineage.
    await page.getByRole("heading", {name: "派生信号"}).waitFor({timeout: 15000});
    await page.locator(".channel-list .channel-select").first().waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench A0–A5 parity: range, stats, FFT features, derived, STFT, correlation, rerun",
  {timeout: 180000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();

    // A0 import + dataset info
    await importMotorCsv(page, {units: true});
    await page.getByRole("tab", {name: "数据信息"}).click();
    await page.getByText(/原始数据|派生数据/).first().waitFor();
    await page.getByText(/1000/).first().waitFor();

    // A1 range defaults to full span
    const countInput = page.getByLabel("样本数量");
    assert.equal(await countInput.inputValue(), "1000");
    await page.getByText(/1000\/1000/).waitFor();
    await page.getByLabel("起始样本").fill("100");
    await page.getByLabel("起始样本").press("Tab");
    await page.getByText(/900\/1000/).waitFor();
    await page.getByRole("button", {name: "全部", exact: true}).click();
    await page.getByText(/1000\/1000/).waitFor();

    // Channel linkage: name click = analysis selection; checkbox = observe visibility.
    assert.equal(await page.getByRole("button", {name: "全选通道"}).count(), 0);
    assert.ok(await page.locator(".channel-list input[type=checkbox]").count() >= 2);
    await selectChannel(page, "voltage", {multi: true});
    const currentBtn = page.locator(".channel-list").getByRole("button", {name: "current", exact: true});
    const voltageBtn = page.locator(".channel-list").getByRole("button", {name: "voltage", exact: true});
    assert.equal(await currentBtn.getAttribute("aria-pressed"), "true");
    assert.equal(await voltageBtn.getAttribute("aria-pressed"), "true");
    await page.getByText(/voltage|时域/).first().waitFor();
    const currentVisible = page.getByRole("checkbox", {name: "显示 current"});
    assert.equal(await currentVisible.isChecked(), true);
    await currentVisible.uncheck();
    assert.equal(await currentVisible.isChecked(), false);
    // Hiding does not clear analysis selection.
    assert.equal(await currentBtn.getAttribute("aria-pressed"), "true");
    await currentVisible.check();
    await selectChannel(page, "current", {multi: true});
    assert.equal(await currentBtn.getAttribute("aria-pressed"), "false");
    await selectChannel(page, "current", {multi: true});
    assert.equal(await currentBtn.getAttribute("aria-pressed"), "true");
    assert.equal(await voltageBtn.getAttribute("aria-pressed"), "true");

    // A1 statistics, then crest factor on the feature tool
    await pickTool(page, "时域分析", "基础统计测量");
    await expectCurrentTool(page, "基础统计测量");
    await clickRunAndWait(page);
    await page.locator(".result-body").getByText("标准差", {exact: true}).waitFor();
    await pickTool(page, "统计特征", "时域特征");
    await clickRunAndWait(page);
    await page.locator(".result-body").getByText("峰值因数", {exact: true}).waitFor();

    // A2 FFT peak metrics and ASD column
    await pickTool(page, "频域分析", "FFT 频谱分析");
    await expectCurrentTool(page, "FFT 频谱分析");
    await page.getByLabel("变换长度").fill("1024");
    await page.getByLabel("窗函数").selectOption("hann");
    await page.getByRole("tab", {name: "关键指标"}).click();
    await clickRunAndWait(page);
    await page.locator(".result-body").getByText("主频", {exact: true}).waitFor();
    // presentArtifact opens 来源; spectrum display controls live under 图形.
    await page.getByRole("tab", {name: "图形"}).click();
    await page.getByLabel("第二频谱列").selectOption("3");
    await page.getByRole("group", {name: "展示模式"}).getByRole("button", {name: "主图切换"}).click();
    await page.locator(".chart-panel-head strong", {hasText: "幅值谱密度"}).waitFor();
    // Range strip can intercept Playwright hit-testing; dispatch a canvas click directly.
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas[aria-label="幅度谱"]');
      if (!canvas) throw new Error("missing amplitude canvas");
      const rect = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new MouseEvent("click", {
        bubbles: true,
        clientX: rect.left + 200,
        clientY: rect.top + 40,
        view: window,
      }));
    });
    await page.waitForFunction(() => {
      const text = document.querySelector(".cursor-readout")?.textContent || "";
      return /#\d+/.test(text) && /Hz|amplitude|通道/.test(text);
    });

    // Welch PSD is its own tool
    await pickTool(page, "频域分析", "功率谱密度 PSD");
    await expectCurrentTool(page, "功率谱密度 PSD");
    await page.getByRole("tab", {name: "参数"}).click();
    await page.getByLabel("段长").fill("256");
    await page.getByRole("tab", {name: "关键指标"}).click();
    await clickRunAndWait(page);
    await page.locator(".result-body").getByText("分段数", {exact: true}).waitFor();

    // A3 derived filter
    await pickTool(page, "信号处理", "数字滤波器");
    await expectCurrentTool(page, "数字滤波器");
    await page.getByLabel("截止频率").waitFor();
    await page.getByLabel("输出名称").fill("current_lp80");
    await clickRunAndWait(page, "生成派生");
    await page.getByRole("heading", {name: "派生信号"}).waitFor({timeout: 15000});
    await page.locator(".channel-list .channel-select").first().click();

    // A2 STFT on derived
    await pickTool(page, "时频分析", "短时傅里叶 STFT");
    await page.getByLabel("样本数量").fill("1000");
    await clickRunAndWait(page);
    await page.getByLabel("时频图 (STFT)").first().waitFor({timeout: 15000});
    await page.locator(".spectrogram-note").getByText(/帧/).waitFor({state: "attached", timeout: 15000});

    // A3 autocorrelation
    await pickTool(page, "数据比较", "自相关");
    await page.getByLabel("最大滞后").fill("60");
    await page.getByRole("tab", {name: "关键指标"}).click();
    await clickRunAndWait(page);
    await page.locator(".result-body").getByText(/最佳滞后|best_lag/i).first().waitFor();

    // A5 rerun
    await clickRunAndWait(page, "重新运行", {doneText: "重新运行完成"});

    // Workflow JSON panel is parked pending product decision; backend A5 remains in test_a5_workflow.py.
    await page.getByRole("tab", {name: "资源"}).click();
    await page.locator(".resource-group").filter({hasText: "原始数据"})
      .locator("button.resource-item").first().click();
    await selectChannel(page, "current");
    await page.getByRole("tab", {name: "数据信息"}).click();
    await page.getByText(/原始数据|派生数据/).first().waitFor();
    await pickTool(page, "时域分析", "基础统计测量");
    await page.getByLabel("样本数量").fill("1000");
    await page.getByRole("tab", {name: "关键指标"}).click();
    await clickRunAndWait(page);
    await page.locator(".result-body").getByText("均值", {exact: true}).waitFor();
    assert.equal(await page.getByLabel("预处理工作流").count(), 0);

    // Export available when a result is present (low-frequency action lives in 更多)
    await openChromeMore(page);
    assert.equal(await page.getByRole("menuitem", {name: "导出 JSON"}).isEnabled(), true);

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: resource tree multi-select, history results, short dataset tooltip", {timeout: 90000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await importMotorCsv(page);

    // 资源 tab keeps data assets only — analysis results stay under 历史
    assert.equal(await page.locator(".nav-dock").getByRole("heading", {name: "原始数据"}).count(), 1);
    assert.equal(await page.locator(".nav-dock").getByRole("heading", {name: "分析结果"}).count(), 0);

    const datasetButton = page.locator(".resource-item").first();
    const title = await datasetButton.getAttribute("title");
    assert.ok(title);
    assert.match(title, /\n/);
    assert.equal(title.split("\n").length, 2);
    assert.doesNotMatch(title, /a08fdef8-|complete|T\d{2}:\d{2}:\d{2}/);

    await pickTool(page, "时域分析", "基础统计测量");
    await clickRunAndWait(page);

    // After run, results still do not dump into 资源; open 历史 intentionally
    assert.equal(await page.locator(".nav-dock").getByRole("heading", {name: "分析结果"}).count(), 0);
    await page.getByRole("tab", {name: "历史"}).click();
    await page.getByRole("heading", {name: "分析结果"}).waitFor();
    assert.ok(await page.locator(".resource-item").count() >= 1);

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});

test("React workbench: foldable docks and viewport geometry", {timeout: 120000}, async () => {
  const ctx = await bootWorkbench();
  try {
    const page = await ctx.browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    await page.goto(`${ctx.origin}/workbench/`);
    await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
    await page.getByLabel("分析工具库").waitFor();

    const geometryOk = async () => page.evaluate(() => {
      const shell = document.querySelector(".workbench-shell");
      const canvas = document.querySelector(".chart-workspace");
      if (!shell || !canvas) return {ok: false, reason: "missing shell/canvas"};
      const shellBox = shell.getBoundingClientRect();
      const canvasBox = canvas.getBoundingClientRect();
      const overflowX = shell.scrollWidth > shell.clientWidth + 1;
      const overlapButtons = [...document.querySelectorAll(".chart-panel-head")].some(head => {
        const title = head.querySelector(".chart-panel-title");
        const actions = head.querySelector(".chart-panel-actions");
        if (!title || !actions) return false;
        const a = title.getBoundingClientRect();
        const b = actions.getBoundingClientRect();
        return a.right > b.left + 2 && a.bottom > b.top + 2 && b.bottom > a.top + 2;
      });
      return {
        ok: !overflowX && canvasBox.width >= 280 && canvasBox.height >= 160 && !overlapButtons,
        overflowX,
        canvasWidth: canvasBox.width,
        canvasHeight: canvasBox.height,
        shellWidth: shellBox.width,
        overlapButtons,
      };
    });

    let report = await geometryOk();
    assert.equal(report.ok, true, JSON.stringify(report));

    await page.getByRole("button", {name: "折叠资源区"}).click();
    await page.getByRole("button", {name: "展开资源区"}).waitFor();
    report = await geometryOk();
    assert.equal(report.ok, true, JSON.stringify(report));
    await page.getByRole("button", {name: "展开资源区"}).click();

    await page.getByRole("button", {name: "折叠属性区"}).click();
    await page.getByRole("button", {name: "展开属性区"}).waitFor();
    report = await geometryOk();
    assert.equal(report.ok, true, JSON.stringify(report));
    await page.getByRole("button", {name: "展开属性区"}).click();

    await page.getByRole("button", {name: "折叠结果区"}).click();
    assert.equal(await page.locator(".result-inspector.is-collapsed").count(), 1);
    report = await geometryOk();
    assert.equal(report.ok, true, JSON.stringify(report));
    await page.getByRole("button", {name: "展开结果区"}).click();

    for (const viewport of [
      {width: 1920, height: 1080},
      {width: 1440, height: 900},
      {width: 1366, height: 768},
      {width: 1280, height: 800},
      {width: 1024, height: 768},
    ]) {
      await page.setViewportSize(viewport);
      report = await geometryOk();
      assert.equal(report.ok, true, `${viewport.width}x${viewport.height} ${JSON.stringify(report)}`);
    }

    assert.deepEqual(errors, []);
  } finally {
    await shutdown(ctx);
  }
});
