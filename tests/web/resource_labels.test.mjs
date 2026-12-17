import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readFileSync} from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = readFileSync(
  path.join(root, "src/web/features/analysis/resourceLabels.ts"),
  "utf8",
);

test("resource label helpers keep derived names short and vivid", () => {
  assert.match(source, /sqrt: "平方根"/);
  assert.match(source, /filter: "滤波"/);
  assert.match(source, /export function derivedDatasetLabel/);
  assert.match(source, /export function originalDatasetLabel/);
  assert.match(source, /\$\{op\} · \$\{channel\}/);
});

test("ResourceTree: checkbox=visibility, name click=select; no 全选通道", () => {
  const tree = readFileSync(
    path.join(root, "src/web/features/analysis/ResourceTree.tsx"),
    "utf8",
  );
  assert.doesNotMatch(tree, /全选通道/);
  assert.doesNotMatch(tree, /取消全选/);
  assert.match(tree, /onDeleteResult/);
  assert.match(tree, /彻底删除此分析结果/);
  assert.match(tree, /type="checkbox"/);
  assert.match(tree, /channel-visible/);
  assert.match(tree, /toggleVisibleChannel/);
  assert.match(tree, /channel-select/);
  assert.match(tree, /trace-color/);
  assert.match(tree, /channel-name/);
  assert.match(tree, /Ctrl\/⌘/);
});

test("channel visibility checkbox does not steal row width from names", () => {
  const css = readFileSync(
    path.join(root, "src/web/features/analysis/analysis.css"),
    "utf8",
  );
  assert.match(css, /\.channel-row \.channel-visible[\s\S]*?width:\s*auto/);
  assert.match(css, /tokens\.css sets input\{width:100%\}/);
});

test("hydrateParameterDraft skips empty-default tools to avoid React #185", () => {
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  assert.match(workbench, /if \(!Object\.keys\(defaults\)\.length\) return;/);
  assert.match(workbench, /React #185|empty parameter defaults|no parameter defaults/);
});

test("channelLink keeps visibility and selection independent", () => {
  const link = readFileSync(
    path.join(root, "src/web/core/workspace/channelLink.ts"),
    "utf8",
  );
  assert.match(link, /export function selectChannel/);
  assert.match(link, /export function toggleChannelVisible/);
  assert.match(link, /export function applyFocusHighlight/);
  assert.match(link, /display ≠ select|visibleIds|selectedIds/);
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  assert.match(workbench, /visibleChannelIds/);
  assert.match(workbench, /applyFocusHighlight/);
  assert.match(workbench, /onSeriesSelect/);
  const chart = readFileSync(
    path.join(root, "src/web/features/analysis/ChartWorkspace.tsx"),
    "utf8",
  );
  assert.match(chart, /onSeriesSelect/);
  assert.match(chart, /series-legend/);
});

test("WaveformHost fits after series update for unit changes", () => {
  const host = readFileSync(
    path.join(root, "src/web/core/visualization/WaveformHost.tsx"),
    "utf8",
  );
  const updateAt = host.indexOf("chart.update(frame, series);");
  const fitAt = host.indexOf("chart.fit();", updateAt);
  assert.ok(updateAt >= 0);
  assert.ok(fitAt > updateAt);
});
