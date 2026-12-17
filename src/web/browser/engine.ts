/** Run the existing V1.5 Python algorithms in the browser with Pyodide. */

import corePy from "../../servobuddy/signal_tools/core.py?raw";
import dispatchPy from "../../servobuddy/signal_tools/dispatch.py?raw";
import filtersPy from "../../servobuddy/signal_tools/filters.py?raw";
import initPy from "../../servobuddy/signal_tools/__init__.py?raw";
import relatePy from "../../servobuddy/signal_tools/relate.py?raw";
import spectralPy from "../../servobuddy/signal_tools/spectral.py?raw";
import timePy from "../../servobuddy/signal_tools/time_domain.py?raw";
import waveformPy from "../../servobuddy/signal_tools/waveform_tools.py?raw";
import layoutPy from "../../servobuddy/import_layout.py?raw";
import matPy from "../../servobuddy/import_adapters/mat.py?raw";
import xlsxPy from "../../servobuddy/import_adapters/xlsx.py?raw";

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
  FS: {mkdirTree: (path: string) => void; writeFile: (path: string, data: string | Uint8Array) => void};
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
      pyodide.FS.mkdirTree("/work/servobuddy/import_adapters");
      for (const [name, source] of Object.entries(SOURCES)) {
        pyodide.FS.writeFile(`/work/signal_tools/${name}`, source);
      }
      pyodide.FS.writeFile("/work/servobuddy/__init__.py", "");
      pyodide.FS.writeFile("/work/servobuddy/import_layout.py", layoutPy);
      pyodide.FS.writeFile("/work/servobuddy/import_adapters/__init__.py", "");
      pyodide.FS.writeFile("/work/servobuddy/import_adapters/xlsx.py", xlsxPy);
      pyodide.FS.writeFile("/work/servobuddy/import_adapters/mat.py", matPy);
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

export async function decodeImportGrid(filename: string, bytes: Uint8Array): Promise<string[][]> {
  const pyodide = await loadEngine();
  pyodide.FS.mkdirTree("/tmp");
  pyodide.FS.writeFile("/tmp/import.bin", bytes);
  pyodide.globals.set("import_name", filename);
  const encoded = await pyodide.runPythonAsync(`
import json
from servobuddy.import_adapters.mat import read_mat_grid
from servobuddy.import_adapters.xlsx import read_xlsx_grid
raw = open("/tmp/import.bin", "rb").read()
name = str(import_name).lower()
grid = read_mat_grid(raw) if name.endswith(".mat") else read_xlsx_grid(raw, {})
json.dumps(grid)
`);
  return JSON.parse(String(encoded)) as string[][];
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
