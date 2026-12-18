/** MCUViewer 1.1.0 pages: Var Viewer and Trace Viewer. Analysis stays a separate page. */

import {useEffect, useRef, useState, type DragEvent} from "react";
import {WaveformHost, type WaveformHostHandle} from "@/core/visualization/WaveformHost";
import {COLORS} from "@/services/api/samples";
import {analogInterval} from "@/features/analysis/intervalStats";
import {loadLiveStatSamples, timeBaseFromFrame} from "@/features/analysis/statSamples";
import {fetchFrame} from "@/features/monitor/api";
import {useLiveMonitor} from "@/features/monitor/useLiveMonitor";
import {getAuthToken} from "@/services/api/client";
import {samplesToPlotCsv} from "./plotCsv";
import {
  addGroup,
  addPlot,
  addSeries,
  deleteGroup,
  deletePlot,
  initialPlotTree,
  orderedGroups,
  removeSeries,
  renameGroup,
  renamePlot,
  selectGroup,
  selectPlot,
  setPlotVisible,
  visiblePlots,
  seriesForPlot,
} from "./plotTree";
import {defaults, digital, type Mode} from "./plotData";
import {ValuePlot, useColumns, numberText} from "./ValuePlot";
import "./viewer.css";

async function readStoppedPlot(
  first: number,
  count: number,
  channels: readonly {id: string; name: string}[],
): Promise<string> {
  const pageSize = 2048;
  const parts: ArrayBuffer[] = [];
  let timeBase = {t0_ns: 0, period_ns: 1_000_000};
  for (let offset = 0; offset < count; offset += pageSize) {
    const pageCount = Math.min(pageSize, count - offset);
    const response = await fetch(
      `/api/v1/monitor/samples?from_sample_index=${first + offset}`
      + `&sample_count=${pageCount}`
      + `&channel_ids=${encodeURIComponent(channels.map(item => item.id).join(","))}`,
      {headers: getAuthToken() ? {Authorization: `Bearer ${getAuthToken()}`} : {}},
    );
    if (!response.ok) {
      const problem = await response.json().catch(() => ({} as {error?: {message?: string}}));
      throw new Error(problem.error?.message || `读取样本失败 (${response.status})`);
    }
    const parsed = JSON.parse(response.headers.get("X-Time-Base") || "{}") as {t0_ns?: number; period_ns?: number};
    timeBase = {t0_ns: parsed.t0_ns ?? 0, period_ns: parsed.period_ns ?? 1_000_000};
    parts.push(await response.arrayBuffer());
  }
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let cursor = 0;
  for (const part of parts) {
    bytes.set(new Uint8Array(part), cursor);
    cursor += part.byteLength;
  }
  return samplesToPlotCsv(bytes.buffer, channels, first, timeBase);
}

function indexSeconds(frame: {first_sample_index: number; last_sample_index: number; time_start_ns: number; time_end_ns: number}, index: number): number {
  const span = Math.max(1, frame.last_sample_index - frame.first_sample_index);
  const rate = (frame.time_end_ns - frame.time_start_ns) / span;
  return (frame.time_start_ns + (index - frame.first_sample_index) * rate) / 1e9;
}


function downloadText(filename: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], {type: "text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}


const TRACE_CHANNELS = ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7", "CH8", "CH9"];
const TRACE_TYPES = ["uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"];

function ViewerMenu({sampling}: {sampling: string}) {
  const [fontScale, setFontScale] = useState(1);
  const aboutRef = useRef<HTMLDialogElement>(null);
  const acquisitionRef = useRef<HTMLDialogElement>(null);
  const preferencesRef = useRef<HTMLDialogElement>(null);

  return (
    <div className="mcu-menu">
      <details>
        <summary>File</summary>
        <div className="mcu-menu-panel">
          <button type="button" disabled>New</button>
          <button type="button" disabled>Open</button>
          <button type="button" disabled>Save</button>
          <button type="button" disabled>Save As..</button>
          <button type="button" disabled>Quit</button>
        </div>
      </details>
      <details>
        <summary>Options</summary>
        <div className="mcu-menu-panel">
          <button type="button" onClick={() => acquisitionRef.current?.showModal()}>
            Acquisition settings...
          </button>
        </div>
      </details>
      <details>
        <summary>Window</summary>
        <div className="mcu-menu-panel">
          <button type="button" onClick={() => preferencesRef.current?.showModal()}>Preferences</button>
        </div>
      </details>
      <details>
        <summary>Help</summary>
        <div className="mcu-menu-panel">
          <button type="button" onClick={() => aboutRef.current?.showModal()}>About</button>
        </div>
      </details>
      <span className="mcu-sampling">sampling: {sampling}</span>

      <dialog className="mcu-dialog" ref={acquisitionRef}>
        <form method="dialog">
          <h2>Acqusition Settings</h2>
          <p className="mcu-field"><span>elf file</span><input disabled defaultValue="" placeholder="未选择 *.elf" /></p>
          <p className="mcu-field">
            <span>debug probe</span>
            <select disabled defaultValue="stlink">
              <option value="stlink">STLink</option>
              <option value="jlink">JLink</option>
            </select>
          </p>
          <p>当前采集走仿真器，不连接探针。</p>
          <button type="submit">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog" ref={preferencesRef}>
        <form method="dialog">
          <h2>Preferences</h2>
          <label className="mcu-field">
            font size
            <input
              type="range"
              min="0.8"
              max="1.6"
              step="0.05"
              value={fontScale}
              onChange={event => {
                const next = Number(event.target.value);
                setFontScale(next);
                document.documentElement.style.setProperty("--mcu-font", String(next));
              }}
            />
          </label>
          <button type="submit">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog" ref={aboutRef}>
        <form method="dialog">
          <h2>About</h2>
          <p>Var Viewer 与 Trace Viewer 按 MCUViewer 1.1.0 的两页布局。分析是 ServoBuddy 自己的页面。</p>
          <button type="submit">Done</button>
        </form>
      </dialog>
    </div>
  );
}

export function VarViewer() {
  const monitor = useLiveMonitor(true, "all");
  const hostRef = useRef<WaveformHostHandle>(null);
  const editRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [tree, setTree] = useState(initialPlotTree);
  const [menu, setMenu] = useState<{kind: "group" | "plot"; name: string} | null>(null);
  const [editor, setEditor] = useState<{kind: "group" | "plot"; from: string} | null>(null);
  const [draft, setDraft] = useState("");
  const [nameError, setNameError] = useState("");
  const [seriesMenu, setSeriesMenu] = useState<string | null>(null);
  const [markerOn, setMarkerOn] = useState<Record<string, {x0: boolean; x1: boolean}>>({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [statSeries, setStatSeries] = useState("");
  const [selectRange, setSelectRange] = useState(false);
  const [statEdges, setStatEdges] = useState<{x0: number; x1: number} | null>(null);
  const [statSamples, setStatSamples] = useState<Awaited<ReturnType<typeof loadLiveStatSamples>> | null>(null);
  const [statError, setStatError] = useState("");
  const streaming = monitor.status?.stream === "streaming";
  const follow = Boolean(monitor.subscribed && !monitor.paused && streaming);
  const rate = monitor.status ? `${monitor.status.rate_hz.toFixed(2)} Hz` : "— Hz";
  const shown = monitor.variables.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const groups = orderedGroups(tree);
  const drawn = visiblePlots(tree);
  const selected = tree.groups.flatMap(group => group.plots).find(plot => plot.name === tree.selectedPlot);
  const plotVariables = monitor.variables.filter(item => (
    selected?.seriesIds == null
      ? monitor.visibleIds.includes(item.id)
      : selected.seriesIds.includes(item.id)
  ));
  const statOptions = [...plotVariables].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  const [layout, setLayout] = useState("stack");
  const [options, setOptions] = useState(defaults);
  const [threshold, setThreshold] = useState("0");
  const [isDigital, setDigital] = useState(false);
  const [cursors, setCursors] = useState<{x0: number | null; x1: number | null}>({x0:null, x1:null});
  const mode = selected?.options?.mode ?? "Curve";
  const valueIds = drawn.flatMap(plot => plot.options && plot.options.mode !== "Curve"
    ? seriesForPlot(plot, monitor.series, monitor.visibleIds).map(s => s.channelId || "") : []);
  const marks = markerOn[tree.selectedPlot] ?? {x0: false, x1: false};

  const measuring = !streaming && mode === "Curve" && (marks.x0 || marks.x1);
  if (measuring) valueIds.push(...statOptions.map(item => item.id));
  const columns = useColumns(monitor.frame, [...new Set(valueIds.filter(Boolean))], streaming);
  const firstSample = monitor.frame?.first_sample_index ?? 0;
  const plotSeries = (plot: NonNullable<typeof selected>) => {
    const series = seriesForPlot(plot, monitor.series, monitor.visibleIds);
    if (!measuring || selected?.name !== plot.name) return series;
    return series.map(item => {
      const values = columns.data.get(item.channelId || "");
      if (!values) return item;
      return {...item, points:values.map((n,i) => {
        const value = Number.isFinite(n) ? n : null;
        return {sample_index:firstSample + i, min:value, max:value};
      })};
    });
  };

  useEffect(() => {
    if (editor) editRef.current?.showModal();
  }, [editor]);

  const openEditor = (kind: "group" | "plot", name: string) => {
    setMenu(null);
    setSeriesMenu(null);
    setOptions(tree.groups.flatMap(g => g.plots).find(p => p.name === name)?.options ?? defaults);
    setDraft(name);
    setNameError("");
    setEditor({kind, from: name});
  };

  const commitName = () => {
    if (!editor) return false;
    const applied = editor.kind === "plot"
      ? renamePlot(tree, editor.from, draft)
      : renameGroup(tree, editor.from, draft);
    if (applied.error) {
      setNameError(applied.error);
      return false;
    }
    const target = draft || editor.from;
    setTree(editor.kind === "group" ? applied.tree : {
      ...applied.tree,
      groups: applied.tree.groups.map(g => ({...g, plots:g.plots.map(p =>
        p.name === target ? {...p, options} : p)})),
    });
    if (editor.kind === "plot" && draft && draft !== editor.from) {
      setMarkerOn(current => {
        if (!current[editor.from]) return current;
        const next = {...current, [draft]: current[editor.from]};
        delete next[editor.from];
        return next;
      });
    }
    setNameError("");
    return true;
  };

  const draggedChannel = useRef<string | null>(null);
  const dropSeries = (plotName: string, event: DragEvent) => {
    event.preventDefault();
    const channelId = event.dataTransfer.getData("text/plain") || draggedChannel.current;
    draggedChannel.current = null;
    if (!plotName || !channelId || !monitor.variables.some(item => item.id === channelId)) return;
    setSeriesMenu(null);
    setTree(current => addSeries(selectPlot(current, plotName), plotName, channelId, monitor.visibleIds));
  };

  useEffect(() => {
    setStatSeries("");
    setSelectRange(false);
    setStatEdges(null);
    setCursors({x0:null, x1:null});
  }, [tree.selectedPlot, mode]);

  useEffect(() => {
    if (!streaming) return;
    setStatSeries("");
    setSelectRange(false);
    setStatEdges(null);
    setMarkerOn(current => ({...current, [tree.selectedPlot]: {x0: false, x1: false}}));
  }, [streaming, tree.selectedPlot]);

  useEffect(() => {
    hostRef.current?.setMarker("x0", marks.x0);
  }, [marks.x0, tree.selectedPlot, selected?.visible, mode]);
  useEffect(() => {
    hostRef.current?.setMarker("x1", marks.x1);
  }, [marks.x1, tree.selectedPlot, selected?.visible, mode]);

  useEffect(() => {
    setStatSamples(null);
    setStatError("");
    if (streaming || !statSeries || !monitor.frame) {
      setStatSamples(null);
      return;
    }
    const frame = monitor.frame;
    const count = frame.last_sample_index - frame.first_sample_index + 1;
    if (count < 1) return;
    let cancelled = false;
    setStatError("");
    loadLiveStatSamples(statSeries, frame.first_sample_index, count, timeBaseFromFrame(frame), [0], getAuthToken())
      .then(samples => {
        if (!cancelled) setStatSamples(samples);
      })
      .catch(error => {
        if (!cancelled) setStatError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [streaming, statSeries, monitor.frame]);

  const statName = statOptions.find(item => item.id === statSeries)?.name || "";
  const statReadout = statSamples && monitor.frame && statName
    ? analogInterval(
      statSamples,
      selectRange && statEdges ? indexSeconds(monitor.frame, statEdges.x0) : 0,
      selectRange && statEdges ? indexSeconds(monitor.frame, statEdges.x1) : 0,
      selectRange,
    )
    : null;

  const seconds = (index: number) => monitor.frame ? indexSeconds(monitor.frame, index) : 0;
  const logic = isDigital && statSamples && monitor.frame
    ? digital(statSamples, timeBaseFromFrame(monitor.frame).period_ns / 1e9, Number(threshold),
      selectRange && statEdges ? [seconds(statEdges.x0), seconds(statEdges.x1)] : undefined)
    : null;
  const cursorDelta = cursors.x0 != null && cursors.x1 != null
    ? Math.abs(seconds(cursors.x1) - seconds(cursors.x0)) : 0;

  const exportStoppedPlot = async () => {
    setExporting(true);
    setExportError("");
    try {
      const meta = await fetchFrame();
      if (!meta) throw new Error("图里还没有样本");
      const count = meta.last_sample_index - meta.first_sample_index + 1;
      if (count < 1) throw new Error("图里还没有样本");
      if (statOptions.length === 0) throw new Error("图上没有序列");
      const csv = await readStoppedPlot(meta.first_sample_index, count, statOptions);
      downloadText(`${tree.selectedPlot}.csv`, csv);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="mcu-page" aria-label="Var Viewer" style={{fontSize: "calc(13px * var(--mcu-font, 1))"}}>
      <ViewerMenu sampling={rate} />
      <div className="mcu-body">
        <aside className="mcu-side">
          <button
            type="button"
            className={`mcu-run ${streaming ? "is-running" : "is-stopped"}`}
            disabled={monitor.busy}
            onClick={() => (streaming ? monitor.stopAcquisition() : monitor.startAcquisition())}
          >
            {streaming ? "RUNNING" : "STOPPED"}
          </button>
          <h2>Variables</h2>
          <div className="stack">
            <button type="button" disabled title="变量来自 ELF 之后才能手工添加">Add variable</button>
            <button type="button" disabled title="先在 Acquisition settings 里选择 *.elf">Import variables from *.elf</button>
            <button type="button" disabled title="先在 Acquisition settings 里选择 *.elf">Update variable addresses</button>
            <label>
              search
              <input
                type="search"
                aria-label="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
            </label>
          </div>
          <table className="mcu-table">
            <thead>
              <tr><th>Name</th><th>Address</th><th>Type</th></tr>
            </thead>
            <tbody>
              {shown.map((item, index) => (
                <tr key={item.id}>
                  <td>
                    <span className="mcu-name">
                      <input
                        type="checkbox"
                        aria-label={`显示 ${item.name}`}
                        checked={monitor.visibleIds.includes(item.id)}
                        onChange={() => monitor.toggleVisible(item.id)}
                      />
                      <span
                        className="mcu-swatch"
                        style={{background: COLORS[index % COLORS.length]}}
                      />
                      <button
                        type="button"
                        draggable
                        onDragStart={event => {
                          event.dataTransfer.setData("text/plain", item.id);
                          event.dataTransfer.effectAllowed = "copy";
                          draggedChannel.current = item.id;
                        }}
                        onDragEnd={() => {
                          draggedChannel.current = null;
                        }}
                        onClick={() => monitor.selectChannel(item.id, false)}
                      >
                        {item.name}
                      </button>
                    </span>
                  </td>
                  <td className="mcu-missing">NOT FOUND!</td>
                  <td>f32</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Plots</h2>
          <div className="stack">
            <button type="button" onClick={() => { setTree(addPlot); setMenu(null); }}>
              Add plot
            </button>
            <button type="button" onClick={() => { setTree(addGroup); setMenu(null); }}>
              Add group
            </button>
          </div>
          <div className="mcu-plot-tree">
            <div className="mcu-groups" aria-label="plot groups">
              {groups.map(group => (
                <div key={group.name}>
                  <button
                    type="button"
                    aria-pressed={tree.activeGroup === group.name}
                    onClick={() => { setTree(current => selectGroup(current, group.name)); setMenu(null); }}
                    onContextMenu={event => {
                      event.preventDefault();
                      setTree(current => selectGroup(current, group.name));
                      setMenu({kind: "group", name: group.name});
                    }}
                  >
                    {group.name}
                  </button>
                  <ul>
                    {group.plots.map(plot => (
                      <li key={plot.name}>
                        <label>
                          <input
                            type="checkbox"
                            aria-label={`${plot.name} visible`}
                            checked={plot.visible}
                            onChange={event => setTree(current => setPlotVisible(current, plot.name, event.target.checked))}
                          />
                          <button
                            type="button"
                            aria-pressed={tree.selectedPlot === plot.name}
                            onDragOver={event => event.preventDefault()}
                            onDrop={event => dropSeries(plot.name, event)}
                            onClick={() => { setTree(current => selectPlot(current, plot.name)); setMenu(null); }}
                            onDoubleClick={() => openEditor("plot", plot.name)}
                            onContextMenu={event => {
                              event.preventDefault();
                              setTree(current => selectPlot(current, plot.name));
                              setMenu({kind: "plot", name: plot.name});
                            }}
                          >
                            {plot.name}
                          </button>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {menu ? (
                <div className="mcu-menu" role="menu" aria-label={menu.kind === "group" ? "group menu" : "plot menu"}>
                  {menu.kind === "group" ? (
                    <button type="button" role="menuitem" onClick={() => { setTree(current => addGroup(selectGroup(current, menu.name))); setMenu(null); }}>
                      New group
                    </button>
                  ) : null}
                  <button type="button" role="menuitem" onClick={() => { setTree(current => addPlot(current, menu.name && menu.kind === "group" ? menu.name : current.activeGroup)); setMenu(null); }}>
                    New plot
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setTree(current => (menu.kind === "group" ? deleteGroup(current, menu.name) : deletePlot(current, menu.name)));
                      setMenu(null);
                    }}
                  >
                    {menu.kind === "group" ? "Delete group" : "Delete plot"}
                  </button>
                  <button type="button" role="menuitem" onClick={() => openEditor(menu.kind, menu.name)}>
                    Properties
                  </button>
                </div>
              ) : null}
            </div>
            <div className="stack">
              <label>
                x0 marker
                <input
                  type="checkbox"
                  aria-label="x0 marker"
                  disabled={follow || mode !== "Curve"}
                  checked={marks.x0 && !follow}
                  onChange={event => {
                    const enabled = event.target.checked;
                    setMarkerOn(current => ({...current, [tree.selectedPlot]: {...marks, x0: enabled}}));
                  }}
                />
              </label>
              <label>
                x1 marker
                <input
                  type="checkbox"
                  aria-label="x1 marker"
                  disabled={follow || mode !== "Curve"}
                  checked={marks.x1 && !follow}
                  onChange={event => {
                    const enabled = event.target.checked;
                    setMarkerOn(current => ({...current, [tree.selectedPlot]: {...marks, x1: enabled}}));
                  }}
                />
              </label>
              <label>
                statistics
                <select
                  aria-label="statistics"
                  disabled={streaming || statOptions.length === 0}
                  value={statOptions.some(item => item.id === statSeries) ? statSeries : ""}
                  onChange={event => {
                    setStatSeries(event.target.value);
                    setSelectRange(false);
                    setStatEdges(null);
                  }}
                >
                  <option value="">OFF</option>
                  {statOptions.map(item => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </label>
              {statReadout ? (
                <div className="mcu-stats" aria-label="Statistics">
                  <label>
                    select range
                    <input
                      type="checkbox"
                      aria-label="select range" disabled={mode !== "Curve"}
                      checked={selectRange}
                      onChange={event => {
                        setSelectRange(event.target.checked);
                        if (!event.target.checked) setStatEdges(null);
                      }}
                    />
                  </label>
                  <p>{statName}</p>
                  <label>信号类型<select aria-label="信号类型" value={isDigital ? "D" : "A"}
                    onChange={e => setDigital(e.target.value === "D")}>
                    <option value="A">模拟量</option><option value="D">数字量</option>
                  </select></label>
                  <p>t0: {statReadout.t0.toFixed(5)}</p>
                  <p>t1: {statReadout.t1.toFixed(5)}</p>
                  <p>t1-t0: {statReadout.dt.toFixed(5)}</p>
                  {logic ? <>
                    <label>高电平阈值<input type="number" step="any" value={threshold}
                      onChange={e => setThreshold(e.target.value)} /></label>
                    <p>上升沿 {logic.rising} · 下降沿 {logic.falling}</p>
                    <p>高电平 (s) {logic.high.map(numberText).join(" – ") || "—"}</p>
                    <p>低电平 (s) {logic.low.map(numberText).join(" – ") || "—"}</p>
                    <p>频率 (Hz) {logic.hz.map(numberText).join(" – ") || "—"}</p>
                  </> : <>
                  <p>min: {statReadout.min.toPrecision(6)}</p>
                  <p>max: {statReadout.max.toPrecision(6)}</p>
                  <p>mean: {statReadout.mean.toPrecision(6)}</p>
                  <p>stddev: {statReadout.stddev.toPrecision(6)}</p>
                  </>}
                </div>
              ) : null}
              {statError ? <p className="mcu-missing">{statError}</p> : null}
              <ul
                className="mcu-series"
                aria-label="plot series"
                onDragOver={event => event.preventDefault()}
                onDrop={event => dropSeries(tree.selectedPlot, event)}
              >
                {selected && !statOptions.length ? <li className="mcu-drop-hint">拖入变量添加曲线</li> : null}
                {statOptions.map(item => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onContextMenu={event => {
                        event.preventDefault();
                        setMenu(null);
                        setSeriesMenu(item.id);
                      }}
                    >
                      {item.name}
                    </button>
                    {seriesMenu === item.id ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setTree(current => removeSeries(current, current.selectedPlot, item.id, monitor.visibleIds));
                          if (statSeries === item.id) setStatSeries("");
                          setSeriesMenu(null);
                        }}
                      >
                        Delete var
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={streaming || exporting || monitor.frame == null}
                title={streaming ? "采集停止后再导出" : "导出当前图的样本，不改 Dataset"}
                onClick={() => { void exportStoppedPlot(); }}
              >
                Export plot to *.csv
              </button>
              {exportError ? <p className="mcu-missing">{exportError}</p> : null}
            </div>
          </div>
        </aside>
        <section className="mcu-plots" aria-label="Plots">
          <div className="plot-tools">
            <strong>Plots</strong>
            <select aria-label="多图布局" value={layout} onChange={e => setLayout(e.target.value)}>
              <option value="stack">上下</option><option value="row">左右</option><option value="grid">网格</option>
            </select>
            {selected && <button onClick={() => openEditor("plot", selected.name)}>图形属性</button>}
            {mode === "Curve" && <>
              <button disabled={follow} onClick={() => hostRef.current?.fit()}>适应窗口</button>
              <span>滚轮缩放 · 拖动平移</span>
              {cursors.x0 != null && cursors.x1 != null && !streaming &&
                <output>Δt {numberText(cursorDelta)} s · 1/Δt {numberText(cursorDelta ? 1/cursorDelta : undefined)} Hz</output>}
            </>}
          </div>
          {measuring && <div className="cursor-values" aria-label="游标测量">
            {columns.error || statOptions.map(item => {
              const column = columns.data.get(item.id);
              const at = (index: number | null) => index == null ? NaN : column?.[index - firstSample] ?? NaN;
              const a = at(cursors.x0), b = at(cursors.x1);
              return <span key={item.id}>{item.name}　{marks.x0 && "x0 " + numberText(a)}　{marks.x1 && "x1 " + numberText(b)}
                {marks.x0 && marks.x1 && "　Δ " + numberText(b - a)}</span>;
            })}
          </div>}
          <div className="mcu-plot-stack" data-layout={layout} data-last-sample={monitor.frame?.last_sample_index}>
            {(drawn.length > 0 ? drawn : [null]).map(plot => (
              <div
                key={plot?.name ?? "empty"}
                className="plot-canvas"
                data-selected={plot?.name === tree.selectedPlot}
                onPointerDownCapture={() => {
                  if (plot && plot.name !== tree.selectedPlot) setTree(current => selectPlot(current, plot.name));
                }}
                onDragOver={event => event.preventDefault()}
                onDrop={event => { if (plot) dropSeries(plot.name, event); }}
              >
                {plot && <div className="plot-caption" onDoubleClick={() => openEditor("plot", plot.name)}>
                  {plot.name}　·　{plot.options?.mode ?? "Curve"}
                </div>}
                {plot?.options && plot.options.mode !== "Curve" ? (
                  <ValuePlot name={plot.name} options={plot.options} columns={columns}
                    series={seriesForPlot(plot, monitor.series, monitor.visibleIds)} />
                ) : plot ? (
                  <div className="curve-body" data-grid={plot.options?.grid ?? true}>
                  <WaveformHost
                    onMarkers={plot.name === tree.selectedPlot ? setCursors : undefined}
                    ref={plot.name === tree.selectedPlot ? hostRef : undefined}
                    frame={monitor.frame}
                    series={plotSeries(plot)}
                    view={follow ? "follow" : "inspect"}
                    markers={plot.name === tree.selectedPlot}
                    stats={plot.name === tree.selectedPlot && selectRange && !follow}
                    onStatsRange={plot.name === tree.selectedPlot ? edges => setStatEdges(old =>
                      old?.x0 === edges?.x0 && old?.x1 === edges?.x1 ? old : edges) : undefined}
                    aria-label={plot.name}
                  />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      </div>
      <dialog
        className="mcu-dialog"
        ref={editRef}
        aria-label={editor?.kind === "group" ? "Group Edit" : "Plot Edit"}
        onClose={() => setEditor(null)}
      >
        <form
          method="dialog"
          onSubmit={event => {
            event.preventDefault();
            if (commitName()) editRef.current?.close();
          }}
        >
          <h2>{editor?.kind === "group" ? "Group Edit" : "Plot Edit"}</h2>
          <label>
            name:
            <input
              aria-label="name"
              value={draft}
              onChange={event => {
                setDraft(event.target.value);
                setNameError("");
              }}
            />
          </label>
          {editor?.kind === "plot" && <div className="plot-fields">
            <label>图形类型<select value={options.mode} onChange={e => setOptions({...options, mode:e.target.value as Mode})}>
              {["Curve", "Bar", "Table", "XY"].map(type => <option key={type}>{type}</option>)}
            </select></label>
            {options.mode === "XY" && <label>X 轴<select value={options.xId} onChange={e => setOptions({...options, xId:e.target.value})}>
              <option value="">首个通道</option>
              {statOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>}
            {(options.mode === "Curve" || options.mode === "XY") && <label>
              <input type="checkbox" checked={options.grid} onChange={e => setOptions({...options, grid:e.target.checked})} />显示网格
            </label>}
          </div>}
          {nameError ? <p role="alert">{nameError}</p> : null}
          <button type="submit">Done</button>
        </form>
      </dialog>
    </section>
  );
}

export function TraceViewer() {
  return (
    <section className="mcu-page" aria-label="Trace Viewer">
      <ViewerMenu sampling="— Hz" />
      <div className="mcu-body">
        <aside className="mcu-side">
          <button type="button" className="mcu-run is-stopped" disabled>
            STOPPED
          </button>
          <h2>Settings</h2>
          <div className="stack">
            <label className="mcu-field">
              core frequency [kHz]
              <input aria-label="core frequency" disabled defaultValue="160000" />
            </label>
            <label className="mcu-field">
              trace prescaler
              <input aria-label="trace prescaler" disabled defaultValue="80" />
            </label>
            <label className="mcu-field">
              trigger channel
              <select aria-label="trigger channel" disabled defaultValue="OFF">
                <option>OFF</option>
                {TRACE_CHANNELS.map(channel => <option key={channel}>{channel}</option>)}
              </select>
            </label>
            <label className="mcu-field">
              trigger level
              <input aria-label="trigger level" disabled defaultValue="0" />
            </label>
            <label className="mcu-field">
              should reset
              <input aria-label="should reset" type="checkbox" disabled />
            </label>
          </div>
          <h2>Indicators</h2>
          <ul className="mcu-indicators">
            {[
              ["frames total", "0"],
              ["sleep cycles", "0"],
              ["error frames total", "0"],
              ["error frames in view", "0"],
              ["delayed timestamp 1", "0"],
              ["delayed timestamp 2", "0"],
              ["delayed timestamp 3", "0"],
              ["delayed timestamp 3 in view", "0"],
            ].map(([label, value]) => (
              <li key={label}><span>{label}:</span><span>{value}</span></li>
            ))}
          </ul>
          <h2>Channels</h2>
          <div className="mcu-plot-tree">
            <ul className="mcu-groups">
              {TRACE_CHANNELS.map(channel => (
                <li key={channel}>
                  <label>
                    <input type="checkbox" disabled aria-label={`trace ${channel}`} />
                    {channel}
                  </label>
                </li>
              ))}
            </ul>
            <div className="stack">
              <label className="mcu-field">alias <input aria-label="alias" disabled defaultValue="" /></label>
              <label className="mcu-field">
                domain
                <select aria-label="domain" disabled defaultValue="analog">
                  <option>analog</option>
                  <option>digital</option>
                </select>
              </label>
              <label className="mcu-field">
                type
                <select aria-label="type" disabled defaultValue="float">
                  {TRACE_TYPES.map(type => <option key={type}>{type}</option>)}
                </select>
              </label>
              <label>
                markers
                <input type="checkbox" aria-label="trace markers" disabled />
              </label>
            </div>
          </div>
        </aside>
        <section className="mcu-plots" aria-label="Trace Plots">
          <h2>Trace Plots</h2>
          <p className="mcu-empty">Trace Viewer 还没有 SWO 数据。这一页只按 MCUViewer 1.1.0 放设置、指标和通道。</p>
        </section>
      </div>
    </section>
  );
}
