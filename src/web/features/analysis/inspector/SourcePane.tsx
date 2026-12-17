import {
  type DerivationSource,
  type InspectorContext,
} from "@/core/workspace/inspectorModel";
import {
  analysisLineage,
  derivedLineage,
  isDerivedInspection,
  resultChartLabels,
  summarizeAnalysisSources,
} from "@/core/workspace/dataLayers";
import type {AnalysisResultView} from "@/shared/types/analysis";
import type {DatasetInspection} from "@/services/api/datasets";
import type {ReactNode} from "react";
import {operationLabel} from "../resourceLabels";

interface Props {
  context: InspectorContext;
  inspection?: DatasetInspection | null;
  result?: AnalysisResultView | null;
  datasetLabel?: string;
  channelNames: string[];
  /** Compact worker chain (去趋势 → 低通 → 当前分析). */
  processChain?: ReactNode;
}

function LineageList({nodes, label}: {nodes: Array<{title: string; detail: string}>; label: string}) {
  return (
    <section className="provenance-chain" aria-label={label}>
      <h3>数据血缘</h3>
      <ol>
        {nodes.map((node, index) => (
          <li key={`${node.title}-${index}`}>
            <strong>{node.title}</strong>
            <span className="muted">{node.detail}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * 来源 pane — L1→L2 processing lineage and L3 analysis lineage.
 * Filter then Bode: derived chain + Bode task + linked charts.
 */
export function SourcePane({
  context,
  inspection,
  result,
  datasetLabel,
  channelNames,
  processChain,
}: Props) {
  const sourceMeta = inspection?.source as DerivationSource | undefined;

  // L2 selected (or still inspecting a derived asset while configuring a tool).
  if (inspection && isDerivedInspection(sourceMeta) && context !== "result") {
    const chain = derivedLineage({
      source: sourceMeta,
      outputLabel: inspection.channels[0]?.name || datasetLabel || "派生输出",
      rateHz: inspection.rate_hz,
      operationLabel,
    });
    return (
      <>
        <LineageList nodes={chain} label="派生血缘" />
        <p className="muted">
          派生数据可继续作为 FFT / Bode 等分析的输入；分析不会改写本派生资产。
        </p>
        {processChain}
      </>
    );
  }

  if (context === "result" && result) {
    const provenanceSources = result.provenance?.sources as
      | Array<{dataset_id?: string; channel_id?: string; channel_name?: string}>
      | undefined;
    const inputSummary = summarizeAnalysisSources(
      provenanceSources,
      channelNames.length
        ? channelNames.map((name, index) => ({
          role: index === 0 ? "输入" : "输出",
          label: name,
        }))
        : undefined,
    );
    const charts = resultChartLabels(
      result.analysisType,
      String(result.parameters?.view || ""),
    );
    const chain = analysisLineage({
      analysisType: result.analysisType,
      analysisLabel: result.analysisType === "response"
        ? (String(result.parameters?.view || "") === "nyquist" ? "Nyquist" : "Bode")
        : undefined,
      inputSummary: inputSummary || channelNames.join(" · "),
      inputSource: sourceMeta,
      outputLabel: inspection?.channels[0]?.name || datasetLabel,
      rateHz: inspection?.rate_hz,
      operationLabel,
      resultCharts: charts,
    });

    return (
      <>
        <LineageList nodes={chain} label="分析血缘" />
        <dl className="inspector-facts">
          <div><dt>结果类型</dt><dd>{result.analysisType}</dd></div>
          {result.algorithmVersion ? (
            <div><dt>算法版本</dt><dd>{result.algorithmVersion}</dd></div>
          ) : null}
          {result.derivedSignalRefs?.[0] ? (
            <div><dt>派生输出</dt><dd>已生成派生数据（可在左侧打开）</dd></div>
          ) : null}
        </dl>
        {result.warnings?.length ? (
          <ul>{result.warnings.map(item => <li key={item}>{item}</li>)}</ul>
        ) : (
          <p className="muted">指标在底部「关键指标」；图表在本结果组页签。</p>
        )}
        {processChain}
      </>
    );
  }

  if (inspection) {
    const derived = isDerivedInspection(sourceMeta);
    return (
      <section>
        <h3>{derived ? "派生数据概况" : "原始数据概况"}</h3>
        <dl className="inspector-facts">
          <div><dt>名称</dt><dd>{datasetLabel || "当前数据集"}</dd></div>
          <div><dt>采样率</dt><dd>{inspection.rate_hz ?? "—"} Hz</dd></div>
          <div><dt>样本</dt><dd>{inspection.end - inspection.first}</dd></div>
          <div>
            <dt>通道</dt>
            <dd>{inspection.channels.map(c => c.name || c.channel_id).join(" · ") || "—"}</dd>
          </div>
        </dl>
        {derived ? (
          <p className="muted">切换到「来源」完整链可查看滤波/积分等处理步骤。</p>
        ) : (
          <p className="muted">样本表在底部「数据信息」；此处不重复原始 UUID。</p>
        )}
        {processChain}
      </section>
    );
  }

  return (
    <section>
      <h3>工作区</h3>
      <p className="muted">
        原始数据 → 派生处理（滤波/积分）→ 分析任务（FFT/Bode）→ 结果组图表。
        右侧展示血缘与配置；底部展示指标。
      </p>
      {processChain}
    </section>
  );
}
