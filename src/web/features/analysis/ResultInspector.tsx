import {useEffect, useState} from "react";
import type {AnalysisResultView} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";
import {getAuthToken} from "@/services/api/client";
import type {DatasetInspection} from "@/services/api/datasets";
import {
  SAMPLE_ROW_PAGE,
  fetchSampleRows,
  type SampleRow,
} from "@/services/api/samples";
import {formatMetricValue, metricLabel} from "./metricFormat";

interface Props {
  result?: AnalysisResultView | null;
  inspection?: DatasetInspection | null;
  channelId?: string;
}

const TABS = [
  ["results", "结果表"],
  ["features", "频谱特征"],
  ["samples", "原始样本"],
  ["dataset", "数据集信息"],
  ["messages", "消息"],
] as const;

function originText(source: Record<string, unknown> | undefined): string {
  if (!source) return "—";
  const type = String(source.type || "");
  if (type === "derived") {
    const derivation = source.derivation as Record<string, unknown> | undefined;
    const refs = (derivation?.source_refs as Array<{dataset_id?: string}> | undefined) || [];
    const ids = refs.map(ref => (ref.dataset_id || "").slice(0, 8)).filter(Boolean).join(", ");
    return `派生 · ${derivation?.operation || "?"}${ids ? ` ← ${ids}` : ""}`;
  }
  if (type === "import") {
    const provenance = source.provenance as Record<string, unknown> | undefined;
    return `导入 · ${provenance?.original_filename || provenance?.adapter_name || "文件"}`;
  }
  return `${type || "未知"} ${source.source_version || ""}`.trim();
}

function DatasetDetails({inspection}: {inspection: DatasetInspection}) {
  const counts = inspection.integrity || {};
  const durationS = inspection.duration_ns != null
    ? (inspection.duration_ns / 1e9).toFixed(3)
    : inspection.rate_hz
      ? ((inspection.end - inspection.first) / inspection.rate_hz).toFixed(3)
      : null;
  const rows: Array<[string, string]> = [
    ["标签", inspection.label || inspection.dataset_id.slice(0, 8)],
    ["状态", inspection.status === "complete" ? "已校验完成" : (inspection.status || "已校验完成")],
    ["采样率", inspection.rate_hz != null ? `${inspection.rate_hz} Hz` : "—"],
    ["样本数", String(counts.total_sample_count ?? (inspection.end - inspection.first))],
    ["时长", durationS != null ? `${durationS} s` : "—"],
    ["首/末样本", `${inspection.first} / ${inspection.end - 1}`],
  ];
  if (inspection.start_time_ns != null && inspection.end_time_ns != null) {
    rows.push([
      "时间范围",
      `${(inspection.start_time_ns / 1e6).toFixed(3)} 至 ${(inspection.end_time_ns / 1e6).toFixed(3)} ms`,
    ]);
  }
  if (inspection.created_at) rows.push(["创建时间 UTC", inspection.created_at]);
  if (inspection.finalized_at) rows.push(["完成时间 UTC", inspection.finalized_at]);
  if (inspection.time_base.clock_domain) rows.push(["时钟", inspection.time_base.clock_domain]);
  if (counts.dropped_sample_count != null) {
    rows.push(["源侧缺失样本", String(counts.dropped_sample_count)]);
  }
  if (inspection.synchronization) rows.push(["同步", inspection.synchronization]);
  rows.push(["来源", originText(inspection.source)]);

  return (
    <div className="dataset-details">
      {rows.map(([label, value]) => (
        <div key={label} className="detail">
          <small>{label}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function SamplesPanel({
  inspection,
  channelId,
}: {
  inspection: DatasetInspection;
  channelId?: string;
}) {
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const channel = channelId
    || inspection.channels[0]?.channel_id;
  const [rowStart, setRowStart] = useState(analysisRange.first);
  const [rows, setRows] = useState<SampleRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setRowStart(analysisRange.first);
  }, [analysisRange.first, inspection.dataset_id, channel]);

  useEffect(() => {
    if (!channel) {
      setRows([]);
      return;
    }
    let cancelled = false;
    const first = Math.min(
      inspection.end - 1,
      Math.max(inspection.first, rowStart),
    );
    const count = Math.min(SAMPLE_ROW_PAGE, Math.max(0, inspection.end - first));
    if (count <= 0) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    void fetchSampleRows(
      inspection.dataset_id,
      channel,
      first,
      count,
      getAuthToken(),
      inspection.time_base,
    )
      .then(next => {
        if (!cancelled) setRows(next);
      })
      .catch(err => {
        if (!cancelled) {
          setRows([]);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    inspection.dataset_id,
    inspection.first,
    inspection.end,
    inspection.time_base.t0_ns,
    inspection.time_base.period_ns,
    channel,
    rowStart,
  ]);

  if (!channel) {
    return <p className="muted">请先选择通道。</p>;
  }

  const channelName = inspection.channels.find(item => item.channel_id === channel)?.name || channel;
  const canPrev = rowStart > inspection.first;
  const canNext = rowStart + SAMPLE_ROW_PAGE < inspection.end;

  return (
    <div className="samples-panel">
      <div className="samples-toolbar">
        <span className="muted">
          通道 {channelName} · 自样本 {rowStart}
          {loading ? " · 加载中…" : ""}
        </span>
        <div className="samples-nav">
          <button
            type="button"
            disabled={!canPrev || loading}
            onClick={() => setRowStart(Math.max(inspection.first, rowStart - SAMPLE_ROW_PAGE))}
          >
            上一页
          </button>
          <button
            type="button"
            disabled={!canNext || loading}
            onClick={() => setRowStart(Math.min(inspection.end - 1, rowStart + SAMPLE_ROW_PAGE))}
          >
            下一页
          </button>
        </div>
      </div>
      {error ? <p className="muted">{error}</p> : null}
      {rows.length ? (
        <table>
          <thead>
            <tr>
              <th>样本索引</th>
              <th>时间 (ms)</th>
              <th>数值</th>
              <th>质量</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.index}>
                <td>{row.index}</td>
                <td>{formatMetricValue(row.time_ms)}</td>
                <td>{formatMetricValue(row.value)}</td>
                <td>{row.qualityLabel}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !loading && !error ? (
        <p className="muted">当前窗口无样本。</p>
      ) : null}
    </div>
  );
}

export function ResultInspector({result, inspection = null, channelId}: Props) {
  const bottomTab = useWorkspaceStore(state => state.bottomTab);
  const setBottomTab = useWorkspaceStore(state => state.setBottomTab);
  const message = useWorkspaceStore(state => state.message);

  return (
    <section className="result-inspector" aria-label="结果检查器">
      <div className="dock-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={bottomTab === id}
            onClick={() => setBottomTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="result-body">
        {bottomTab === "results" ? (
          result?.metrics?.length ? (
            <table>
              <thead>
                <tr><th>指标</th><th>数值</th><th>单位</th></tr>
              </thead>
              <tbody>
                {result.metrics.map(metric => (
                  <tr key={metric.name}>
                    <td>
                      <span>{metricLabel(metric.name)}</span>
                      {metricLabel(metric.name) !== metric.name ? (
                        <small className="metric-key"> {metric.name}</small>
                      ) : null}
                    </td>
                    <td>{formatMetricValue(metric.value)}</td>
                    <td>{metric.unit || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">尚未选中分析结果。运行工具或从资源树打开历史记录。</p>
        ) : null}
        {bottomTab === "features" ? (
          result?.tables?.length ? (
            <pre>{JSON.stringify(result.tables, null, 2)}</pre>
          ) : <p className="muted">当前结果没有特征表。</p>
        ) : null}
        {bottomTab === "samples" ? (
          inspection ? (
            <SamplesPanel inspection={inspection} channelId={channelId} />
          ) : (
            <p className="muted">打开数据集后可浏览原始样本。</p>
          )
        ) : null}
        {bottomTab === "dataset" ? (
          inspection ? (
            <DatasetDetails inspection={inspection} />
          ) : (
            <p className="muted">无数据集上下文。请先打开数据集。</p>
          )
        ) : null}
        {bottomTab === "messages" ? (
          <p>{message || "暂无消息"}</p>
        ) : null}
      </div>
    </section>
  );
}
