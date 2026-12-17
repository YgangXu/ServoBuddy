import {useEffect, useMemo, useState} from "react";
import type {AnalysisResultView, MetricEntry} from "@/shared/types/analysis";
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
  pending?: boolean;
  result?: AnalysisResultView | null;
  inspection?: DatasetInspection | null;
  onOpenDerived?: (datasetId: string) => void;
  rangeBounds?: {first: number; end: number; total: number; limit: number} | null;
  onSelectFullRange?: () => void;
  onUseCurrentView?: () => void;
}

/** Bottom dock tabs: key metrics / full results / data samples / run messages. */
const TABS = [
  ["metrics", "关键指标"],
  ["results", "分析结果"],
  ["data", "数据信息"],
  ["messages", "运行消息"],
] as const;

const QUALITY = ["有效", "缺失", "饱和", "解码错误", "时钟不确定"];

/** Prefer analysis-specific headline metrics; fall back to generic scalars. */
const KEY_METRICS_BY_TOOL: Record<string, string[]> = {
  statistics: [
    "mean", "rms", "peak_to_peak", "standard_deviation", "crest_factor",
    "minimum", "maximum", "skewness", "kurtosis_excess",
  ],
  fft: [
    "dominant_frequency_hz", "dominant_amplitude", "snr_db", "thd_ratio",
    "segment_count", "segments", "sinad_db", "noise_rms",
    "frequency_resolution_hz", "total_psd_power", "nfft", "window",
  ],
  stft: ["frame_count", "bin_count", "time_resolution_s", "frequency_resolution_hz", "rate_hz"],
  response: [
    "gain_crossover_hz", "phase_margin_deg", "gain_margin_db",
    "response_bins", "min_frequency_hz", "max_frequency_hz", "segments",
  ],
  scatter: ["pearson_r", "spearman_rho", "paired_samples", "valid_pairs", "excluded_pairs"],
  compare: ["mean_error", "rmse", "max_abs_error", "pearson_r"],
  correlation: ["best_lag_s", "best_lag_samples", "best_value", "zero_lag_value", "pearson_r"],
  transient: [
    "rise_time_s", "fall_time_s", "overshoot_pct", "peak_time_s",
    "settling_time_s", "initial_value", "final_value", "step_size",
  ],
  transform: [
    "output_mean", "output_rms", "output_minimum", "output_maximum", "output_peak_to_peak",
    "mean", "rms",
  ],
  workflow: ["mean", "rms", "dominant_frequency_hz", "snr_db"],
};

const FALLBACK_KEYS = [
  "mean", "rms", "peak_to_peak", "standard_deviation",
  "dominant_frequency_hz", "snr_db", "thd_ratio",
  "gain_crossover_hz", "phase_margin_deg", "gain_margin_db",
  "pearson_r", "best_lag_s", "rise_time_s", "overshoot_pct",
];

function keyMetricNames(analysisType?: string): string[] {
  if (!analysisType) return FALLBACK_KEYS;
  return KEY_METRICS_BY_TOOL[analysisType] || FALLBACK_KEYS;
}

function pickKeyMetrics(metrics: MetricEntry[], analysisType?: string): MetricEntry[] {
  const preferred = keyMetricNames(analysisType);
  const picked = preferred
    .map(key => metrics.find(metric => metric.name === key))
    .filter((metric): metric is MetricEntry => Boolean(metric));
  if (picked.length) return picked.slice(0, 10);
  return metrics.slice(0, 10);
}

export function ResultInspector({
  pending,
  result,
  inspection,
  onOpenDerived,
  rangeBounds,
  onSelectFullRange,
  onUseCurrentView,
}: Props) {
  const bottomTab = useWorkspaceStore(state => state.bottomTab);
  const setBottomTab = useWorkspaceStore(state => state.setBottomTab);
  const dockCollapsed = useWorkspaceStore(state => state.dockCollapsed);
  const setDockCollapsed = useWorkspaceStore(state => state.setDockCollapsed);
  const message = useWorkspaceStore(state => state.message);
  const liveRange = useWorkspaceStore(state => state.analysisRange);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const primary = selectedChannelIds[0];
  const source = (result?.provenance?.sources as Array<{channel_id: string; first: number; count: number}> | undefined)?.[0];
  const channelId = source?.channel_id || primary || inspection?.channels[0]?.channel_id;
  const first = source?.first ?? liveRange.first;
  const countInRange = source?.count ?? liveRange.count;
  const [rows, setRows] = useState<SampleRow[]>([]);
  const [rowError, setRowError] = useState("");
  const [rowStart, setRowStart] = useState(0);

  useEffect(() => {
    if (bottomTab !== "data" || !inspection || !channelId) {
      setRows([]);
      return;
    }
    let cancelled = false;
    const start = Math.max(inspection.first, first + rowStart);
    const count = Math.min(12, inspection.end - start, countInRange - rowStart);
    setRows([]);
    setRowError("");
    if (count <= 0) return;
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
  }, [first, countInRange, bottomTab, inspection, rowStart, channelId]);

  useEffect(() => {
    setRowStart(0);
  }, [first, countInRange, inspection?.dataset_id, channelId]);

  const priority = keyMetricNames(result?.analysisType);
  const rank = (name: string) => (priority.includes(name) ? priority.indexOf(name) : priority.length + 50);
  const metrics = useMemo(
    () => (result?.metrics || [])
      .filter(metric => shouldShowMetric(metric.name))
      .sort((a, b) => rank(a.name) - rank(b.name)),
    // rank depends on analysis type via priority
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [result?.metrics, result?.analysisType],
  );
  const keyMetrics = pickKeyMetrics(metrics, result?.analysisType);
  const features = featureRowsFromTables(result?.tables || []);
  const derivedId = result?.derivedSignalRefs?.[0];
  const sourceMeta = inspection?.source as {
    type?: string;
    operation?: string;
    derivation?: {operation?: string};
  } | undefined;
  const sourceType = String(sourceMeta?.type || "raw");
  const isDerived = sourceType === "derived";
  const derivedOperation = sourceMeta?.derivation?.operation || sourceMeta?.operation;

  useEffect(() => {
    if (!result?.analysisResultId || !metrics.length) return;
    setDockCollapsed(false);
    setBottomTab("metrics");
    // Only react when a new result arrives with metrics.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.analysisResultId]);

  const activeTab = TABS.some(([id]) => id === bottomTab) ? bottomTab : "metrics";

  return (
    <section className={`result-inspector${dockCollapsed ? " is-collapsed" : ""}`} aria-label="结果检查器">
      <div className="dock-summary" aria-label="分析摘要">
        <div className="dock-metric-chips" role="list">
          {pending ? (
            <span className="dock-chip is-warn" role="listitem">指标待更新</span>
          ) : null}
          {keyMetrics.length ? keyMetrics.map(metric => (
            <span key={metric.name} className="dock-chip" role="listitem" title={metric.name}>
              <em>{metricLabel(metric.name)}</em>
              <strong>{formatMetricValue(metric.value)}</strong>
              {metric.unit && metric.unit !== "1" ? <small>{metric.unit}</small> : null}
            </span>
          )) : (
            <span className="dock-chip muted" role="listitem">
              {result ? "无关键指标 · 见分析结果" : "运行分析后显示关键指标"}
            </span>
          )}
          {derivedId ? (
            <button type="button" className="dock-chip-action" onClick={() => onOpenDerived?.(derivedId)}>
              打开派生数据集
            </button>
          ) : null}
        </div>
        <div className="dock-range" role="group" aria-label="分析范围">
          <label className="field">
            <span>起始</span>
            <input
              type="number"
              aria-label="起始样本"
              min={rangeBounds?.first ?? 0}
              max={rangeBounds ? rangeBounds.end - 1 : undefined}
              value={liveRange.first}
              onChange={event => {
                const nextFirst = Math.min(
                  (rangeBounds?.end ?? Number.MAX_SAFE_INTEGER) - 1,
                  Math.max(rangeBounds?.first ?? 0, Math.trunc(Number(event.target.value) || 0)),
                );
                const available = rangeBounds
                  ? Math.max(1, rangeBounds.end - nextFirst)
                  : liveRange.count;
                const limit = rangeBounds?.limit ?? available;
                setAnalysisRange({
                  first: nextFirst,
                  count: Math.min(liveRange.count, available, limit),
                });
              }}
            />
          </label>
          <label className="field">
            <span>数量</span>
            <input
              type="number"
              aria-label="样本数量"
              min={1}
              max={rangeBounds?.limit}
              value={liveRange.count}
              onChange={event => {
                const available = rangeBounds
                  ? Math.max(1, rangeBounds.end - liveRange.first)
                  : Number(event.target.value) || 1;
                const limit = rangeBounds?.limit ?? available;
                setAnalysisRange({
                  first: liveRange.first,
                  count: Math.max(1, Math.min(limit, available, Math.trunc(Number(event.target.value) || 1))),
                });
              }}
            />
          </label>
          <button type="button" title="选择工具允许的全部样本" disabled={!onSelectFullRange} onClick={() => onSelectFullRange?.()}>
            全部
          </button>
          <button type="button" title="将当前缩放视图设为分析范围" disabled={!onUseCurrentView} onClick={() => onUseCurrentView?.()}>
            当前视图
          </button>
          {rangeBounds ? (
            <span className="muted dock-range-hint">
              {liveRange.count}/{rangeBounds.total}
              {liveRange.count === rangeBounds.limit && liveRange.count < rangeBounds.total
                ? ` · 上限 ${rangeBounds.limit}`
                : ""}
            </span>
          ) : null}
        </div>
      </div>

      <div className="panel-head dock-head">
        <div className="dock-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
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
        {activeTab === "metrics" ? (
          keyMetrics.length ? (
            <table>
              <thead>
                <tr><th>关键指标</th><th>数值</th><th>单位</th></tr>
              </thead>
              <tbody>
                {keyMetrics.map(metric => (
                  <tr key={metric.name}>
                    <td title={metric.name}>{metricLabel(metric.name)}</td>
                    <td>{formatMetricValue(metric.value)}</td>
                    <td>{metric.unit && metric.unit !== "1" ? metric.unit : metric.unit === "1" ? "无量纲" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">
              {pending ? "参数、主通道或选区已改变，请运行分析更新指标" : "尚未选中分析结果 · 部分工具只更新指标不改图"}
            </p>
          )
        ) : null}

        {activeTab === "results" ? (
          <>
            {features.length ? (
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
            ) : null}
            {metrics.length ? (
              <table>
                <thead>
                  <tr><th>全部指标</th><th>数值</th><th>单位</th></tr>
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
              <p className="muted">{features.length ? null : "当前没有可展示的分析结果表。"}</p>
            )}
          </>
        ) : null}

        {activeTab === "data" ? (
          inspection ? (
            <div className="sample-table data-info">
              <div className="data-info-head">
                <p className="muted">
                  {isDerived ? "派生数据" : "原始数据"}
                  {" · "}
                  {inspection.rate_hz ?? "—"} Hz
                  {" · "}
                  样本 {inspection.first}–{inspection.end - 1}
                  {" · "}
                  {inspection.channels.length} 通道
                  {isDerived && derivedOperation ? ` · ${derivedOperation}` : ""}
                </p>
                <label className="field">
                  <span>通道</span>
                  <select
                    aria-label="数据信息通道"
                    value={channelId || ""}
                    onChange={event => {
                      const next = event.target.value;
                      if (!next) return;
                      setSelectedChannelIds([next, ...selectedChannelIds.filter(id => id !== next)]);
                    }}
                  >
                    {inspection.channels.map(channel => (
                      <option key={channel.channel_id} value={channel.channel_id}>
                        {channel.name || channel.channel_id}
                        {channel.unit ? ` (${channel.unit})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="sample-toolbar">
                <button type="button" disabled={rowStart <= 0} onClick={() => setRowStart(value => Math.max(0, value - 12))}>上一页</button>
                <button type="button" disabled={rowStart + 12 >= countInRange} onClick={() => setRowStart(value => value + 12)}>下一页</button>
                <span className="muted">
                  {inspection.channels.find(c => c.channel_id === channelId)?.name || channelId}
                  {" · 样本 "}
                  {first + rowStart}
                </span>
                {derivedId ? (
                  <button type="button" className="linkish" onClick={() => onOpenDerived?.(derivedId)}>
                    切换到派生数据
                  </button>
                ) : null}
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
          ) : <p className="muted">请先打开原始或派生数据集。</p>
        ) : null}

        {activeTab === "messages" ? (
          <>
            <p>{message || "暂无运行消息"}</p>
            {result?.warnings.map((warning, index) => <p key={index}>{warning}</p>)}
          </>
        ) : null}
      </div>
      )}
    </section>
  );
}
