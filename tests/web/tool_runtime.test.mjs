/**
 * Tool runtime unit tests — schema validation, execution entry, PID client tool.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);

// Vite/TS modules are not directly importable here — exercise via compiled snippets
 // and Python contract snapshot + source contracts.

test("Python tool_contract snapshot exposes shared limits", () => {
  const script = `
from servobuddy.tool_contract import contract_snapshot
import json
print(json.dumps(contract_snapshot()))
`;
  const result = spawnSync(
    process.env.SERVOBUDDY_TEST_PYTHON || "python3",
    ["-c", script],
    {cwd: root, env: {...process.env, PYTHONPATH: path.join(root, "src")}, encoding: "utf8"},
  );
  assert.equal(result.status, 0, result.stderr);
  const snap = JSON.parse(result.stdout);
  assert.equal(snap.max_nfft, 8192);
  assert.deepEqual(snap.iir_orders, [2, 4, 6, 8]);
  assert.equal(snap.max_fir_taps, 255);
  assert.ok(snap.filter_directions.includes("causal"));
  assert.ok(snap.filter_directions.includes("zero_phase"));
  assert.ok(!snap.filter_directions.includes("forward"));
});

test("catalog filter direction uses causal not forward", () => {
  const fs = require("fs");
  const catalog = fs.readFileSync(
    path.join(root, "src/web/core/tool-runtime/catalog.ts"),
    "utf8",
  );
  assert.match(catalog, /value: "causal"/);
  assert.doesNotMatch(catalog, /value: "forward"/);
  assert.match(catalog, /powerOfTwo: true/);
  assert.match(catalog, /odd: true/);
  assert.match(catalog, /execution: \{mode: "server"/);
});

test("engineering catalog registers PID client tool", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(root, "src/web/core/tool-runtime/engineeringCatalog.ts"),
    "utf8",
  );
  assert.match(source, /id: "engineering\.pid_gains"/);
  assert.match(source, /mode: "client"/);
  assert.match(source, /handler: "engineering\.pid_gains"/);
});

test("PID gain formulas match Ziegler–Nichols expectations", () => {
  // Mirror clientExecutors.computePidGains without TS import.
  function compute(ku, pu, rule) {
    let kp = 0, ti = null, td = null;
    if (rule === "zn_pi") { kp = 0.45 * ku; ti = pu / 1.2; }
    else if (rule === "zn_pid") { kp = 0.6 * ku; ti = pu / 2; td = pu / 8; }
    else throw new Error(rule);
    return {kp, ki: ti ? kp / ti : 0, kd: td ? kp * td : 0, ti, td};
  }
  const zn = compute(2, 1, "zn_pid");
  assert.ok(Math.abs(zn.kp - 1.2) < 1e-9);
  assert.ok(Math.abs(zn.ti - 0.5) < 1e-9);
  assert.ok(Math.abs(zn.td - 0.125) < 1e-9);
  const pi = compute(2, 1.2, "zn_pi");
  assert.ok(Math.abs(pi.kp - 0.9) < 1e-9);
  assert.equal(pi.td, null);
});

test("canvasMode derives board visibility from a single mode", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(root, "src/web/features/analysis/canvasMode.ts"),
    "utf8",
  );
  assert.match(source, /WorkbenchCanvasMode/);
  assert.match(source, /deriveBoardVisible/);
  assert.match(source, /"observe" \| "board" \| "composite"/);
});

test("execution module exposes unified executeTool entry", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(root, "src/web/core/tool-runtime/execution.ts"),
    "utf8",
  );
  assert.match(source, /export async function executeTool/);
  assert.match(source, /mode === "client"/);
  assert.match(source, /TOOL_VALIDATION/);
});

test("WorkflowPanel default JSON uses direction not phase", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(root, "src/web/features/analysis/WorkflowPanel.tsx"),
    "utf8",
  );
  assert.match(source, /"direction": "zero_phase"/);
  assert.doesNotMatch(source, /"phase": "zero_phase"/);
});

test("filter collect forces band IIR order 2", () => {
  const fs = require("fs");
  const catalog = fs.readFileSync(
    path.join(root, "src/web/core/tool-runtime/catalog.ts"),
    "utf8",
  );
  assert.match(catalog, /kind === "bandpass" \|\| kind === "bandstop"/);
  assert.match(catalog, /parameters\.order = 2/);
  assert.match(catalog, /zero_pad: Boolean\(values\.zero_pad\)/);
  assert.match(catalog, /value: "notch"/);
  assert.match(catalog, /kind === "notch"/);
  assert.match(catalog, /analysis\.time_shift/);
  assert.match(catalog, /parameters\.shift_ns = Math\.trunc/);
});

test("composite board builds requests from the tool catalog", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(root, "src/web/features/analysis/SampleDesk.tsx"),
    "utf8",
  );
  assert.match(source, /getTool\(toolId\)/);
  assert.match(source, /analysis\.bode/);
  assert.match(source, /analysis\.psd/);
  assert.doesNotMatch(source, /tool:"fft"/);
  assert.doesNotMatch(source, /tool:"statistics"/);
});

test("workbench process chain posts the existing workflow task", () => {
  const fs = require("fs");
  const chain = fs.readFileSync(
    path.join(root, "src/web/features/analysis/ProcessChain.tsx"),
    "utf8",
  );
  const execution = fs.readFileSync(
    path.join(root, "src/web/features/analysis/hooks/useAnalysisExecution.ts"),
    "utf8",
  );
  assert.match(chain, /aria-label="处理链"/);
  assert.doesNotMatch(chain, /预处理工作流/);
  assert.match(execution, /createAnalysisWorkflow/);
  assert.match(execution, /direction: "zero_phase"/);
});
