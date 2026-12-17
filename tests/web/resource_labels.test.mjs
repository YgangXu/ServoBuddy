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

test("ResourceTree no longer exposes 全选通道 and supports delete", () => {
  const tree = readFileSync(
    path.join(root, "src/web/features/analysis/ResourceTree.tsx"),
    "utf8",
  );
  assert.doesNotMatch(tree, /全选通道/);
  assert.doesNotMatch(tree, /取消全选/);
  assert.match(tree, /onDeleteResult/);
  assert.match(tree, /彻底删除此分析结果/);
  assert.doesNotMatch(tree, /type="checkbox"/);
  assert.match(tree, /trace-color/);
  assert.match(tree, /channel-name/);
  assert.match(tree, /Ctrl\/⌘/);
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
