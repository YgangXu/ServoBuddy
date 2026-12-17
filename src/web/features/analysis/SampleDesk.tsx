import {useMemo, useRef, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {createAnalysisRun, readArtifactContent, type DatasetInspection} from "@/services/api/datasets";
import {ensureCatalogLoaded, getTool} from "@/core/tool-runtime/registry";
import {defaultValues} from "@/core/tool-runtime/schema";
import {QUALITY_POLICIES, useWorkspaceStore} from "@/core/workspace/store";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";
import type {PanelSpec} from "./ChartWorkspace";
import type {Measurement} from "./MeasuredPlot";

type Artifact = Record<string, unknown>;
type Source = {channel_id:string; channel_name?:string; unit?:string; first:number; count:number};
type Preview = {frame: DisplayFrame; channels: WaveformSeries[]};
const names = ["时域波形","FFT 频谱","Bode 图","散点图"];
const sizes = [16,32,64,128,256,512,1024,2048,4096,8192];
export function measuredPanel(raw:Artifact, mode:Measurement["mode"]):PanelSpec {
  const sources = raw.sources as Source[];
  const label = (s:Source) => (s.channel_name || s.channel_id) + (s.unit ? " ("+s.unit+")" : "");
  const axes:Measurement["axes"] = mode === "scatter" ? [label(sources[0]),label(sources[1])]
    : mode === "nyquist" ? ["实部","虚部"] : ["频率 (Hz)",""];
  const metrics = raw.metrics as Record<string,number>;
  return {id:mode, title:mode==="scatter"?"散点图":mode==="nyquist"?"Nyquist 图（正频率）":"Bode 幅频 / 相频",
    kind:"measurement", data:{mode,axes,spacing:metrics.frequency_resolution_hz,rows:raw.bins as number[][]}};
}

export function previewPanel(raw:Artifact,index=0):PanelSpec | undefined {
  const preview = (raw.previews as Preview[] | undefined)?.[index];
  if (!preview?.channels?.length) return;
  const source = index===1 && raw.tool==="transform" ? (raw.metrics as {derived?:Source}).derived : (raw.sources as Source[])[index];
  const name=(source?.channel_name || source?.channel_id || "派生信号")+(source?.unit?" ("+source.unit+")":"");
  return {id:index?"comparison":"time",kind:"waveform",title:(index?"对照 · ":"时域 · ")+name,
    frame:preview.frame,series:preview.channels.map(c=>({...c,color:index?"#d36918":"#097fe2",name}))};
}

function defaults(d:DatasetInspection, count:number) {
  const find = (pattern:RegExp,index:number) => (d.channels.find(c=>pattern.test(c.name || c.channel_id))
    || d.channels[index])?.channel_id || "";
  const current = find(/current|电流|^i[_q]/i,0);
  const voltage = find(/voltage|电压|^[uv][_q]/i,1);
  const input = voltage && voltage!==current ? voltage : d.channels.find(c=>c.channel_id!==current)?.channel_id || "";
  return {
    time:find(/speed|rpm|转速|ω/i,0), spectrum:current,
    x:input,y:current,drive:input,output:current, open:false, nyquist:false, psd:false,
    nfft:sizes.find(n=>n>=count) || 8192, segment:sizes.filter(n=>n<=count/2).pop() || 16,
    window:"hann", responseWindow:"hann",step:false,band:2,
  };
}
type Config = ReturnType<typeof defaults>;
type Cell = {raw?:Artifact; error?:string; request:string};
type Board = {config:Config; cells:Cell[]};
type Range = {first:number;count:number};

function catalogRequest(toolId: string, values: Record<string, unknown>) {
  ensureCatalogLoaded();
  const tool = getTool(toolId);
  if (!tool) throw new Error(`未注册工具 ${toolId}`);
  return tool.buildRequest({...defaultValues(tool.parametersSchema), ...values});
}

/** Composite board bodies come from the tool catalog. Nyquist stays a display mode. */
function request(d:DatasetInspection, c:Config, range:Range, i:number) {
  const source = (channel_id:string) => ({channel_id,first:range.first,dataset_id:d.dataset_id,manifest_hash:d.manifest_hash});
  const common = {count:range.count,quality_policy:QUALITY_POLICIES[useWorkspaceStore.getState().qualityPolicyMode]};
  const withInput = (
    toolId: string,
    channel: string,
    values: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) => ({...common, ...catalogRequest(toolId, values), input: source(channel), ...extra});
  if (i===0 && c.step) return withInput("analysis.transient", c.time, {
    settling_band_pct: c.band, low_pct: 10, high_pct: 90,
  });
  if (i===0) return withInput("analysis.statistics", c.time, {variance_mode: "population"});
  if (i===1) {
    const method = range.count > c.nfft ? "welch" : "periodogram";
    return withInput(c.psd ? "analysis.psd" : "analysis.fft", c.spectrum, {
      method, nfft: c.nfft, window: c.window, detrend: "constant", zero_pad: true,
      peak_count: 5, segment_length: c.nfft, overlap: 0.5, bands: "",
    });
  }
  // Display toggle must not change the request, or every cell looks dirty.
  if (i===2) return withInput("analysis.bode", c.drive, {
    segment_length: c.segment, window: c.responseWindow, open_loop: c.open,
  }, {comparison: source(c.output)});
  return withInput("analysis.scatter", c.x, {}, {comparison: source(c.y)});
}

export function useAnalysisBoard(inspection:DatasetInspection|null,projectId?:string) {
  const query = useQueryClient();
  const [boards,setBoards] = useState<Record<string,Board>>({});
  const [selected,select] = useState(0);
  const [busy,setBusy] = useState(false);
  const token = useRef(0);
  const range = useWorkspaceStore(s=>s.analysisRange);
  const key = inspection?.dataset_id || "";
  const board = boards[key];
  const primary = useWorkspaceStore(s=>s.selectedChannelIds[0]);
  const policy = useWorkspaceStore(s=>s.qualityPolicyMode);
  const config = useMemo(()=>board ? {...board.config,time:primary || board.config.time} : undefined,
    [primary,board]);
  const configure = (patch:Partial<Config>) => {
    if (patch.time) {
      const state = useWorkspaceStore.getState();
      state.setSelectedChannelIds([patch.time,...state.selectedChannelIds.filter(id=>id!==patch.time)]);
    }
    setBoards(prev=>({...prev,
    [key]:{...prev[key],config:{...prev[key].config,...patch}}}));
  };
  const start = (d:DatasetInspection) => {
    token.current++;
    setBusy(false);
    select(0);
    // Do not auto-pick a channel — user must click a signal before analysis.
    setBoards(prev=>prev[d.dataset_id]?prev:{...prev,[d.dataset_id]:{
      config:defaults(d,d.end-d.first),cells:[],
    }});
  };
  const run = async (d:DatasetInspection, indices:number[], initial=false) => {
    if (!projectId) return;
    const id = d.dataset_id;
    const c = {...(boards[id]?.config || defaults(d,d.end-d.first)),time:useWorkspaceStore.getState().selectedChannelIds[0]};
    const span = initial ? {first:d.first,count:Math.min(32768,d.end-d.first)} : range;
    const requests = indices.map(i=>request(d,c,span,i));
    const generation = ++token.current;
    setBusy(true);
    let failed = 0;
    try {
      for (const [position,i] of indices.entries()) {
        if (token.current!==generation) return;
        const body: Record<string,unknown> = requests[position];
        const cell:Cell = {request:JSON.stringify(body)};
        try {
          const pair=i===2?[c.drive,c.output]:[c.x,c.y];
          if (i>=2 && (!pair[0] || !pair[1] || pair[0]===pair[1])) throw new Error("请选择两个不同的信号通道");
          const task = await createAnalysisRun(projectId,body);
          if (!task.artifact_id) throw new Error("没有可用的分析结果");
          cell.raw = await readArtifactContent(String(task.artifact_id));
        } catch (error) {
          failed++;
          cell.error=error instanceof Error ? error.message : String(error);
        }
        if (token.current!==generation) return;
        setBoards(prev=>{
          const cells=prev[id].cells.slice();
          cells[i]=cell;
          return {...prev,[id]:{...prev[id],cells}};
        });
      }
      return failed;
    } finally {
      if (token.current===generation) setBusy(false);
      void query.invalidateQueries({queryKey:["analysis-runs"]});
    }
  };
  const dirty=useMemo(()=>names.map((_,i)=>{
    const cell=board?.cells[i];
    return !!(cell && inspection && config && cell.request!==JSON.stringify(request(inspection,config,range,i)));
  }),[board,inspection,config,range,policy]);
  const panels = useMemo(()=>names.map<PanelSpec>((name,i)=>{
    const cell = board?.cells[i];
    const raw = cell?.raw;
    const id = "board-"+i;
    if (!raw || !config || !inspection) return {id,title:name,kind:"waveform",frame:null,series:[],
      emptyHint:cell?.error || (busy?"正在分析…":"请选择信号后运行分析")};
    const sources=raw.sources as Source[];
    const stale = dirty[i];
    const suffix = " · "+sources.map(s=>s.channel_name || s.channel_id).join(" → ")+(stale?"（参数已变，待运行）":"");
    if (i===0) return {...previewPanel(raw)!,id,title:name+suffix};
    if (i===1) {
      const rows=raw.bins as number[][];
      const column=config.psd?2:1;
      const unit=(raw.metrics as {series_units?:string[]}).series_units?.[column];
      const points=rows.map((row,index)=>({sample_index:index,min:row[column],max:row[column]}));
      return {id,kind:"waveform",title:(config.psd?"PSD 功率谱密度":name)+(unit?" ("+unit+")":"")+suffix,
        frame:{first_sample_index:0,last_sample_index:rows.length-1,time_start_ns:0,time_end_ns:rows.length-1,
          decimation:{method:"series",source_samples:rows.length,display_points:rows.length}},
        series:[{name:config.psd?"PSD":"幅值",color:"#9048d4",points}],
        axisLabel:(index:number)=>(index * (rows[1]?.[0] || 0)).toPrecision(5)+" Hz"};
    }
    const panel = measuredPanel(raw,i===3?"scatter":config.nyquist?"nyquist":"bode");
    return {...panel,id,title:panel.title+suffix};
  }),[config,board,busy,inspection,dirty]);
  return {panels,dirty,selected,select,busy,start,run,config,configure,cell:board?.cells[selected]};
}

export function BoardSettings({board,inspection,onRun}:{board:ReturnType<typeof useAnalysisBoard>;
  inspection:DatasetInspection;onRun:()=>void}) {
  const {selected:i, config:c, configure,cell}=board;
  if (!c) return null;
  const channel = (label:string,key:"time"|"spectrum"|"x"|"y"|"drive"|"output")=>
    <label className="field">{label}<select value={c[key]} onChange={e=>configure({[key]:e.target.value})}>
      {key!=="time" && <option value="">请选择通道</option>}
      {inspection.channels.map(s=><option key={s.channel_id} value={s.channel_id}>{s.name || s.channel_id} {s.unit}</option>)}
    </select></label>;
  const size = (key:"nfft"|"segment")=><label className="field">{key==="nfft"?"NFFT":"分段长度"}
    <select value={c[key]} onChange={e=>configure({[key]:Number(e.target.value)})}>
      {sizes.map(n=><option key={n}>{n}</option>)}</select></label>;
  const window = (key:"window"|"responseWindow")=><label className="field">窗函数
    <select value={c[key]} onChange={e=>configure({[key]:e.target.value})}>
      {["hann","hamming","blackman","rectangular","flattop"].map(w=><option key={w}>{w}</option>)}
    </select></label>;
  return <div className="inspector-stack board-settings">
    <section><h3>分析参数</h3>
      <label className="field">当前图表<select value={i} onChange={e=>board.select(Number(e.target.value))}>
        {names.map((n,k)=><option key={n} value={k}>{n}</option>)}</select></label>
      <p>{inspection.rate_hz} Hz · {inspection.label || inspection.dataset_id.slice(0,8)}</p>
      {i===0 && <>{channel("时域通道","time")}
        <label><input type="checkbox" checked={c.step} onChange={e=>configure({step:e.target.checked})}/>阶跃响应指标</label>
        {c.step && <label className="field">调节带 (%)<input type="number" min="0.01" max="99" step="0.1" value={c.band} onChange={e=>configure({band:Number(e.target.value)})}/></label>}
        <p>左侧勾选叠加波形，点击名称更换主通道。时域指标仅计算主通道。</p></>}
      {i===1 && <>{channel("频谱通道","spectrum")}{size("nfft")}{window("window")}
        <p>样本数大于 NFFT 时采用 50% 重叠的 Welch 估计。</p>
        <button aria-pressed={c.psd} onClick={()=>configure({psd:!c.psd})}>{c.psd?"显示 FFT":"显示 PSD"}</button></>}
      {i===2 && <>{channel("输入 X","drive")}{channel("输出 Y","output")}{size("segment")}{window("responseWindow")}
        <label><input type="checkbox" checked={c.open} onChange={e=>configure({open:e.target.checked})}/>已确认开环传递比</label>
        <p>H1 估计 Y/X。仅在输入有充分激励、信号同步时解释频响。</p>
        <button onClick={()=>configure({nyquist:!c.nyquist})}>{c.nyquist?"显示 Bode":"显示 Nyquist"}</button></>}
      {i===3 && <>{channel("横轴 X","x")}{channel("纵轴 Y","y")}</>}
    </section>
    <button disabled={board.busy} onClick={onRun}>仅运行当前图表</button>
    {board.dirty[i] && <p role="status">参数或区间已改变，请重新运行。下方记录来自上一次计算。</p>}
    {cell?.error && <p role="alert">{cell.error}</p>}
    {cell?.raw && <section><h3>结果属性</h3>
      <p>结果 {String(cell.raw.analysis_result_id).slice(0,8)}</p>
      {(cell.raw.sources as Source[]).map(s=><p key={s.channel_id}>{s.channel_name || s.channel_id} · 起点 {s.first} · {s.count} 样本</p>)}
      {(cell.raw.warnings as string[]).map(w=><p key={w}>{w}</p>)}
    </section>}
  </div>;
}
