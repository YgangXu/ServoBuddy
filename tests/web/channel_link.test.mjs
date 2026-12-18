import assert from "node:assert/strict";
import test from "node:test";
import {selectChannel, toggleChannelVisible} from "../../src/web/core/workspace/channelLink.ts";

test("name click changes analysis selection and leaves the plot checkbox alone", () => {
  const hidden = {visibleIds: ["speed"], selectedIds: []};
  const picked = selectChannel(hidden, "current", false);
  assert.deepEqual(picked.visibleIds, ["speed"]);
  assert.deepEqual(picked.selectedIds, ["current"]);
  const cleared = selectChannel(picked, "current", false);
  assert.deepEqual(cleared.visibleIds, ["speed"]);
  assert.deepEqual(cleared.selectedIds, []);
  const both = selectChannel(selectChannel(cleared, "speed", true), "current", true);
  assert.deepEqual(both.visibleIds, ["speed"]);
  assert.deepEqual(both.selectedIds, ["speed", "current"]);
});

test("plot checkbox does not change analysis selection", () => {
  const state = {visibleIds: ["speed", "current"], selectedIds: ["speed"]};
  const hidden = toggleChannelVisible(state, "current");
  assert.deepEqual(hidden.visibleIds, ["speed"]);
  assert.deepEqual(hidden.selectedIds, ["speed"]);
  const shown = toggleChannelVisible(hidden, "current");
  assert.deepEqual(shown.visibleIds, ["speed", "current"]);
  assert.deepEqual(shown.selectedIds, ["speed"]);
});
