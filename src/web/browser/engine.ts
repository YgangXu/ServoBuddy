/** Run the existing V1.5 Python algorithms in the browser with Pyodide. */

import corePy from "../../servobuddy/signal_tools/core.py?raw";
import dispatchPy from "../../servobuddy/signal_tools/dispatch.py?raw";
import filtersPy from "../../servobuddy/signal_tools/filters.py?raw";
import initPy from "../../servobuddy/signal_tools/__init__.py?raw";
import relatePy from "../../servobuddy/signal_tools/relate.py?raw";
import spectralPy from "../../servobuddy/signal_tools/spectral.py?raw";
import timePy from "../../servobuddy/signal_tools/time_domain.py?raw";
import waveformPy from "../../servobuddy/signal_tools/waveform_tools.py?raw";

const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";

const SOURCES: Record<string, string> = {
  "__init__.py": initPy,
  "core.py": corePy,
  "dispatch.py": dispatchPy,
  "filters.py": filtersPy,
  "relate.py": relatePy,
  "spectral.py": spectralPy,
  "time_domain.py": timePy,
  "waveform_tools.py": waveformPy,
};

type PyodideApi = {
  FS: {mkdirTree: (path: string) => void; writeFile: (path: string, data: string) => void};
  globals: {set: (name: string, value: unknown) => void};
  loadPackage: (names: string | string[]) => Promise<void>;
  runPythonAsync: (code: string) => Promise<unknown>;
};

export interface BrowserSignal {
  values: Array<number | null>;
  sample_rate_hz: number | null;
  t0_seconds: number;
  unit: string;
  name: string;
  signal_id: string;
}

export interface EngineSuccess {
  ok: true;
  result: Record<string, unknown>;
}

export interface EngineFailure {
  ok: false;
  code: string;
  message: string;
}

let loading: Promise<PyodideApi> | null = null;

async function loadEngine(): Promise<PyodideApi> {
  if (!loading) {
    loading = (async () => {
      const module = await import(/* @vite-ignore */ `${PYODIDE_INDEX}pyodide.mjs`) as {
        loadPyodide: (options: {indexURL: string}) => Promise<PyodideApi>;
      };
      const pyodide = await module.loadPyodide({indexURL: PYODIDE_INDEX});
      await pyodide.loadPackage(["numpy", "scipy"]);
      pyodide.FS.mkdirTree("/work/signal_tools");
      for (const [name, source] of Object.entries(SOURCES)) {
        pyodide.FS.writeFile(`/work/signal_tools/${name}`, source);
      }
      await pyodide.runPythonAsync(`
import json, sys
sys.path.insert(0, "/work")
import numpy as np
from signal_tools import execute
from signal_tools.core import Signal, ToolFailure

def run_pack(payload):
    data = json.loads(payload)
    signals = []
    for item in data["signals"]:
        values = np.array([np.nan if value is None else float(value) for value in item["values"]], dtype=np.float64)
        signals.append(Signal(
            values,
            item.get("sample_rate_hz"),
            float(item.get("t0_seconds") or 0),
            item.get("unit") or "1",
            item.get("name") or "signal",
            item.get("signal_id") or "signal",
        ))
    try:
        return json.dumps({"ok": True, "result": execute(data["algorithm"], signals, data.get("parameters") or {})})
    except ToolFailure as exc:
        return json.dumps({"ok": False, "code": exc.code, "message": exc.message})
`);
      return pyodide;
    })();
  }
  return loading;
}

export async function runAlgorithm(
  algorithm: string,
  signals: BrowserSignal[],
  parameters: Record<string, unknown>,
): Promise<EngineSuccess | EngineFailure> {
  const pyodide = await loadEngine();
  pyodide.globals.set("payload_json", JSON.stringify({algorithm, signals, parameters}));
  const encoded = await pyodide.runPythonAsync("run_pack(payload_json)");
  return JSON.parse(String(encoded)) as EngineSuccess | EngineFailure;
}
