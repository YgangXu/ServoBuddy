/**
 * Lightweight Node tests for the Tool Registry catalog exported as plain data.
 * These guard the V1.14 extension contract without requiring a browser.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const catalogSource = readFileSync(
  path.join(root, "src/web/core/tool-runtime/catalog.ts"),
  "utf8",
);
const presentationSource = readFileSync(
  path.join(root, "src/web/core/tool-runtime/presentation.ts"),
  "utf8",
);

function toolBlock(id) {
  const start = catalogSource.indexOf(`id: "${id}"`);
  assert.notEqual(start, -1, `missing tool ${id}`);
  const next = catalogSource.indexOf("\n  {", start + 1);
  const end = catalogSource.indexOf("\n  transformTool(", start + 1);
  const cut = Math.min(
    ...[next, end].filter(value => value !== -1),
    catalogSource.length,
  );
  return catalogSource.slice(start, cut);
}

test("catalog registers core analysis and derived tools", () => {
  for (const id of [
    "analysis.statistics",
    "analysis.fft",
    "analysis.stft",
    "analysis.correlation",
  ]) {
    assert.match(catalogSource, new RegExp(`id: "${id}"`));
  }
  assert.match(catalogSource, /transformTool\("analysis\.filter\.lowpass"/);
  assert.match(catalogSource, /transformTool\("analysis\.derivative"/);
});

test("FFT defaults to focus presentation without derived signal", () => {
  const block = toolBlock("analysis.fft");
  assert.match(block, /defaultLayout: "focus"/);
  assert.match(block, /createDerivedSignal: false/);
});

test("STFT uses spectrogram presentation and amplitude scaling", () => {
  const block = toolBlock("analysis.stft");
  assert.match(block, /chartType: "spectrogram"/);
  assert.match(block, /defaultLayout: "focus"/);
  assert.match(catalogSource, /default: "amplitude"/);
});

test("filter defaults to stack presentation and creates derived signal", () => {
  assert.match(
    catalogSource,
    /transformTool\("analysis\.filter\.lowpass", "低通滤波", "filter"/,
  );
  assert.match(catalogSource, /defaultLayout: "stack"/);
  assert.match(catalogSource, /createDerivedSignal: true/);
});

test("presentation compatibility helper exists for overlay/stack/focus/grid/metrics", () => {
  for (const mode of ["overlay", "stack", "focus", "grid", "metrics"]) {
    assert.match(presentationSource, new RegExp(`"${mode}"`));
  }
  assert.match(presentationSource, /isPresentationCompatible/);
  assert.match(presentationSource, /resolvePresentation/);
});

test("React workbench entry and package scripts exist", () => {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.scripts.build.includes("vite build"), true);
  assert.equal(pkg.scripts.typecheck.includes("tsc"), true);
  assert.ok(readFileSync(path.join(root, "src/web/app/App.tsx"), "utf8").includes("AnalysisWorkbench"));
  assert.ok(readFileSync(path.join(root, "src/web/app/main.tsx"), "utf8").includes("createRoot"));
});
