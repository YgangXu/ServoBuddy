/** MCUViewer 1.1.0 .cfg projects open as ServoBuddy projects. */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {readMcuConfig, readProjectFile} from "../../src/web/features/viewer/mcuConfig.ts";

const here = dirname(fileURLToPath(import.meta.url));

test("MCUViewer cfg keeps variables, plots, groups, and Trace settings", () => {
  const text = readFileSync(resolve(here, "fixtures/mcuviewer_sample.cfg"), "utf8");
  const project = readMcuConfig(text, "sample.cfg");
  assert.equal(project.name, "sample");
  assert.equal(project.elfName, "demo.elf");
  assert.equal(project.acquisition.sampleHz, 500);
  assert.equal(project.acquisition.maxPoints, 800);
  assert.equal(project.acquisition.probe, "JLINK");
  assert.equal(project.acquisition.probeMode, "HSS");
  assert.equal(project.acquisition.swdKHz, 4000);
  assert.equal(project.symbols.length, 2);
  assert.equal(project.symbols[0].name, "motor.speed");
  assert.equal(project.symbols[0].address, "0x20000000");
  assert.equal(project.symbols[0].type, "uint32_t");
  const speed = project.variables[project.order[0]];
  assert.equal(speed.alias, "speed");
  assert.equal(speed.shift, 2);
  assert.equal(speed.mask, "0x000000ff");
  assert.equal(speed.format, "dec");
  assert.equal(speed.color, "#fff000");
  const angle = project.variables[project.order[1]];
  assert.equal(angle.updateFromElf, false);
  assert.equal(angle.baseType, "float");
  assert.deepEqual(project.tree.groups.map(group => group.name), ["main", "second"]);
  const curve = project.tree.groups[0].plots.find(plot => plot.name === "curve0");
  assert.equal(curve.shared, true);
  assert.equal(curve.options.mode, "Curve");
  assert.equal(curve.options.curves.find(item => item.id === project.order[1]).hidden, true);
  assert.equal(project.tree.groups[1].plots[0].visible, false);
  const xy = project.tree.groups[0].plots.find(plot => plot.name === "xy0");
  assert.equal(xy.options.mode, "XY");
  assert.equal(xy.options.xId, project.order[1]);
  assert.equal(project.trace.coreKHz, 150000);
  assert.equal(project.trace.triggerLevel, 0.5);
  assert.equal(project.trace.channels[0].alias, "motor");
  assert.equal(project.trace.channels[0].domain, "analog");
  assert.equal(project.trace.channels[0].type, "float");
  assert.equal(project.trace.channels[0].visible, true);
  assert.equal(readProjectFile("work.servo.json", JSON.stringify(project)).name, "sample");
});

test("a JSON project is not treated as an MCUViewer cfg", () => {
  assert.throws(() => readProjectFile("broken.json", "{"));
});
