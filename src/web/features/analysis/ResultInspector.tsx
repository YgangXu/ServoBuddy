import {useEffect, useState} from "react";
import type {AnalysisResultView} from "@/shared/types/analysis";
import type {DatasetInspection} from "@/services/api/datasets";
import {getAuthToken} from "@/services/api/client";
import {fetchSampleRows, type SampleRow} from "@/services/api/samples";
import {useWorkspaceStore} from "@/core/workspace/store";
import {
  featureRowsFromTables,
  formatMetricValue,
  metricLabel,
  shouldShowMetric,
} from "./metricFormat";

interface Props {
  pending?:boolean;
  result?: AnalysisResultView | null;
  inspection?: DatasetInspection | null;
  onOpenDerived?: (datasetId: string) => void;
}

const TABS = [
  ["results", "结果表"],
  ["features", "频谱特征"],
  ["samples", "原始样本"],
  ["dataset", "数据集信息"],
  ["messages", "消息"],
] as const;

const QUALITY = ["有效", "缺失", "饱和", "解码错误", "时钟不确定"];

export function ResultInspector({pending,result, inspection, onOpenDerived}: Props) {
  const bottomTab = useWorkspaceStore(state => state.bottomTab);
  const setBottomTab = useWorkspaceStore(state => state.setBottomTab);
  const dockCollapsed = useWorkspaceStore(state => state.dockCollapsed);
  const setDockCollapsed = useWorkspaceStore(state => state.setDockCollapsed);
  const message = useWorkspaceStore(state => state.message);
  const liveRange = useWorkspaceStore(state => state.analysisRange);
  const primary = useWorkspaceStore(state => state.selectedChannelIds[0]);
  const source=(result?.provenance?.sources as Array<{channel_id:string;first:number;count:number}>|undefined)?.[0];
  const channelId=source?.channel_id || primary;
  const first=source?.first ?? liveRange.first;
  const countInRange=source?.count ?? liveRange.count;
  const [rows, setRows] = useState<SampleRow[]>([]);
  const [rowError, setRowError] = useState("");
  const [rowStart, setRowStart] = useState(0);

  useEffect(() => {
    if (bottomTab !== "samples" || !inspection || !channelId) {
      setRows([]);
      return;
    }
    let cancelled = false;
    const start = Math.max(inspection.first, first + rowStart);
    const count = Math.min(12, inspection.end-start, countInRange-rowStart);
    setRows([]);
    setRowError("");
    if (count<=0) return;
    void fetchSampleRows(
      inspection.dataset_id,
      channelId,
      start,
      count,
      getAuthToken(),
      inspection.time_base,
    ).then(next => {
      if (!cancelled) {
        setRows(next);
        setRowError("");
      }
    }).catch(error => {
      if (!cancelled) setRowError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      cancelled = true;
    };
  }, [first,countInRange,bottomTab,inspection,rowStart,channelId]);

  useEffect(() => {
    setRowStart(0);
  }, [first, countInRange, inspection?.dataset_id, channelId]);

  const priority=["gain_crossover_hz","phase_margin_deg","gain_margin_db","response_bins","paired_samples",
    "pearson_r","dominant_frequency_hz","dominant_amplitude","thd_ratio","snr_db","rise_time_s","fall_time_s",
    "peak_time_s","settling_time_s","overshoot_pct","best_lag_samples","best_lag_s","frame_count","bin_count"];
  const rank=(name:string)=>priority.includes(name)?priority.indexOf(name):priority.length;
  const metrics = (result?.metrics || []).filter(metric => shouldShowMetric(metric.name))
    .sort((a,b)=>rank(a.name)-rank(b.name));
  const features = featureRowsFromTables(result?.tables || []);
  const derivedId = result?.derivedSignalRefs?.[0];

  return (
    <section className={`result-inspector${dockCollapsed ? " is-collapsed" : ""}`} aria-label="结果检查器">
      <div className="panel-head dock-head">
        <div className="dock-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={bottomTab === id}
              onClick={() => {
                setBottomTab(id);
                if (dockCollapsed) setDockCollapsed(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="panel-collapse-btn"
          aria-label={dockCollapsed ? "展开结果区" : "折叠结果区"}
          title={dockCollapsed ? "展开结果区" : "折叠结果区"}
          aria-expanded={!dockCollapsed}
          onClick={() => setDockCollapsed(!dockCollapsed)}
        >
          {dockCollapsed ? "⌃" : "⌄"}
        </button>
      </div>
      {dockCollapsed ? null : (
      <div className="result-body">
        {bottomTab === "results" ? (
          <>
            {derivedId ? (
              <p>
                <button type="button" onClick={() => onOpenDerived?.(derivedId)}>
                  打开派生数据集
                </button>
              </p>
            ) : null}
            {metrics.length ? (
              <table>
                <thead>
                  <tr><th>指标</th><th>数值</th><th>单位</th></tr>
                </thead>
                <tbody>
                  {metrics.map(metric => (
                    <tr key={metric.name}>
                      <td title={metric.name}>{metricLabel(metric.name)}</td>
                      <td>{formatMetricValue(metric.value)}</td>
                      <td>{metric.unit && metric.unit !== "1" ? metric.unit : metric.unit === "1" ? "无量纲" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted" title="运行工具或从资源树打开历史记录。">
                {pending?"参数、主通道或选区已改变，请运行分析更新指标":"尚未选中分析结果"}
              </p>
            )}
          </>
        ) : null}
        {bottomTab === "features" ? (
          features.length ? (
            <table>
              <thead>
                <tr><th>类型</th><th>频率</th><th>幅值/RMS</th><th>备注</th></tr>
              </thead>
              <tbody>
                {features.map((row, index) => (
                  <tr key={`${row.kind}-${index}`}>
                    <td>{row.kind}</td>
                    <td>{row.frequency == null ? "—" : formatMetricValue(row.frequency)}</td>
                    <td>{row.amplitude == null ? "—" : formatMetricValue(row.amplitude)}</td>
                    <td>{row.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">当前结果没有特征表。</p>
        ) : null}
        {bottomTab === "samples" ? (
          inspection ? (
            <div className="sample-table">
              <div className="sample-toolbar">
                <button type="button" disabled={rowStart <= 0} onClick={() => setRowStart(value => Math.max(0, value - 12))}>上一页</button>
                <button type="button" disabled={rowStart+12>=countInRange} onClick={() => setRowStart(value => value + 12)}>下一页</button>
                <span className="muted">{inspection.channels.find(c=>c.channel_id===channelId)?.name || channelId} · 样本 {first+rowStart}</span>
              </div>
              {rowError ? <p className="error-text">{rowError}</p> : null}
              <table>
                <thead>
                  <tr><th>#</th><th>时间 (ms)</th><th>数值</th><th>质量</th></tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.index}>
                      <td>{row.index}</td>
                      <td>{((row.time_ns - inspection.time_base.t0_ns) / 1e6).toFixed(3)}</td>
                      <td>{row.value == null ? "—" : formatMetricValue(row.value)}</td>
                      <td>{QUALITY[row.quality] || row.quality}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">请先打开数据集。</p>
        ) : null}
        {bottomTab === "dataset" ? (
          inspection ? (
            <dl className="dataset-details">
              <div><dt>标签</dt><dd>{inspection.label || inspection.dataset_id}</dd></div>
              <div><dt>数据集</dt><dd>{inspection.dataset_id}</dd></div>
              <div><dt>采样率</dt><dd>{inspection.rate_hz ?? "—"} Hz</dd></div>
              <div><dt>样本范围</dt><dd>{inspection.first} – {inspection.end - 1}</dd></div>
              <div><dt>通道数</dt><dd>{inspection.channels.length}</dd></div>
              <div><dt>来源</dt><dd>{String((inspection.source as {type?: string} | undefined)?.type || "raw")}</dd></div>
              <div><dt>Manifest</dt><dd><code>{inspection.manifest_hash.slice(0, 16)}…</code></dd></div>
              <div><dt>校验</dt><dd>已校验完成</dd></div>
            </dl>
          ) : <p className="muted">无数据集上下文。</p>
        ) : null}
        {bottomTab === "messages" ? (
          <><p>{message || "暂无消息"}</p>{result?.warnings.map((w,i)=><p key={i}>{w}</p>)}</>
        ) : null}
      </div>
      )}
    </section>
  );
}
