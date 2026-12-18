import assert from "node:assert/strict";
import test from "node:test";

import {parseCsv, timeColumnIndex} from "../../src/web/browser/csv.ts";
import {browserApi, browserSampleBytes} from "../../src/web/browser/session.ts";

test("csv preamble keeps the header above the first numeric row", () => {
  const table = parseCsv("说明\n不要删\nt_ms,current(A)\n0,1\n1,2\n");
  assert.deepEqual(table.headers, ["t_ms", "current(A)"]);
  assert.equal(table.headerRow, 2);
  assert.equal(table.dataStart, 3);
  assert.equal(table.rows.length, 2);
  assert.equal(timeColumnIndex(table.headers, 2), 0);
});

test("csv keeps a time column and numeric channels", () => {
  const table = parseCsv("time,current\n0,1.5\n0.001,2.5\n0.002,3.5\n");
  assert.equal(table.delimiter, ",");
  assert.deepEqual(table.headers, ["time", "current"]);
  assert.equal(timeColumnIndex(table.headers, 2), 0);
  assert.equal(table.rows.length, 3);
});

test("browser import stores samples that charts can read", async () => {
  const text = "time,current\n0,1.25\n0.001,2.5\n0.002,3.5\n";
  const encoded = Buffer.from(text, "utf8").toString("base64");
  const source = await browserApi("/api/v1/projects/browser/imports/sources", {
    method: "POST",
    body: {filename: "bench.csv", content_base64: encoded},
  });
  const sourceId = source.source_id;
  const preview = await browserApi(`/api/v1/projects/browser/imports/sources/${sourceId}/preview`, {
    method: "POST",
    body: {},
  });
  const report = await browserApi(`/api/v1/projects/browser/imports/sources/${sourceId}/validate`, {
    method: "POST",
    body: {mapping: preview.mapping},
  });
  assert.equal(report.ok_for_dataset, true);
  assert.ok(report.suggested_sample_rate_hz > 900);
  const accepted = await browserApi(`/api/v1/projects/browser/imports/sources/${sourceId}/commit`, {
    method: "POST",
    body: {mapping: preview.mapping},
  });
  const task = await browserApi(`/api/v1/tasks/${accepted.task_id}`);
  assert.equal(task.status, "succeeded");
  const artifact = await browserApi(`/api/v1/artifacts/${task.artifact_id}/content`);
  const inspection = await browserApi(`/api/v1/datasets/${artifact.dataset_id}/inspection`);
  assert.equal(inspection.end, 3);
  assert.equal(inspection.channels.length, 1);
  const bytes = browserSampleBytes(artifact.dataset_id, inspection.channels[0].channel_id, 0, 3);
  const view = new DataView(bytes);
  assert.equal(view.getFloat32(0, true), 1.25);
  assert.equal(view.getUint8(4), 0);
});

test("published preview keeps a bounded simulator window", async () => {
  await assert.rejects(
    () => browserApi("/api/v1/projects/browser/datasets", {method: "POST", body: {channel_ids: ["speed"]}}),
    /请先开始数据流/,
  );
  const status = await browserApi("/api/v1/monitor/status");
  const source = `/api/v1/datasources/${status.source_id}`;
  await browserApi(`${source}/connect`, {method: "POST", body: {}});
  const started = await browserApi(`${source}/streams`, {method: "POST", body: {}});
  assert.equal(started.stream, "streaming");
  const variables = await browserApi(`${source}/variables`);
  assert.deepEqual(variables.map(item => item.name), ["speed", "current"]);
  await new Promise(resolve => setTimeout(resolve, 40));
  const frame = await browserApi("/api/v1/monitor/frame");
  assert.ok(frame.values_ref);
  assert.ok(frame.decimation.source_samples <= 2048);
  assert.ok(frame.decimation.display_points <= 128);
  const envelopes = await browserApi(`/api/v1/monitor/buffers/${frame.values_ref}`);
  assert.equal(envelopes.length, 2);
  assert.equal(envelopes[0].points[0].min, 0);
  const recorded = await browserApi("/api/v1/projects/browser/datasets", {
    method: "POST",
    body: {channel_ids: ["speed"]},
  });
  assert.equal(recorded.recording, "recording");
  assert.equal(recorded.stream, "streaming");
  assert.equal(frame.channel_ids.length, 2);
  const released = await browserApi(`/api/v1/datasets/${recorded.dataset_id}/stop`, {method: "POST", body: {}});
  assert.equal(released.recording, "idle");
  assert.equal(released.stream, "streaming");
  const stopped = await browserApi(`/api/v1/streams/${frame.stream_id}/stop`, {method: "POST", body: {}});
  assert.equal(stopped.stream, "stopped");
  assert.equal(stopped.recording, "idle");
});
