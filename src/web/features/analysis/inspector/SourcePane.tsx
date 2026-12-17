import {
  buildProvenanceChain,
  type DerivationSource,
  type InspectorContext,
} from "@/core/workspace/inspectorModel";
import type {AnalysisResultView} from "@/shared/types/analysis";
import type {DatasetInspection} from "@/services/api/datasets";
import {operationLabel} from "../resourceLabels";

interface Props {
  context: InspectorContext;
  inspection?: DatasetInspection | null;
  result?: AnalysisResultView | null;
  datasetLabel?: string;
  channelNames: string[];
}

/** 来源：data traits, derivation chain, or analysis-record lineage. */
export function SourcePane({
  context,
  inspection,
  result,
  datasetLabel,
  channelNames,
}: Props) {
  const sourceMeta = inspection?.source as DerivationSource | undefined;

  if (context === "derived" && inspection) {
    const chain = buildProvenanceChain({
      source: sourceMeta,
      outputLabel: inspection.channels[0]?.name || "输出",
      rateHz: inspection.rate_hz,
      operationLabel,
    });
    return (
      <section className="provenance-chain" aria-label="派生血缘">
        <h3>处理链</h3>
        <ol>
          {chain.map(node => (
            <li key={node.title}>
              <strong>{node.title}</strong>
              <span className="muted">{node.detail}</span>
            </li>
          ))}
        </ol>
      </section>
    );
  }

  if (context === "result" && result) {
    const provenanceSources = result.provenance?.sources as
      | Array<{channel_id?: string}>
      | undefined;
    const inputLabel = channelNames.join(" + ")
      || provenanceSources?.[0]?.channel_id
      || "—";
    return (
      <section>
        <h3>分析记录</h3>
        <dl className="inspector-facts">
          <div><dt>工具</dt><dd>{result.analysisType}</dd></div>
          {result.algorithmVersion ? (
            <div><dt>算法版本</dt><dd>{result.algorithmVersion}</dd></div>
          ) : null}
          {channelNames[0] || provenanceSources ? (
            <div><dt>输入</dt><dd>{inputLabel}</dd></div>
          ) : null}
        </dl>
        {result.warnings?.length ? (
          <ul>{result.warnings.map(item => <li key={item}>{item}</li>)}</ul>
        ) : (
          <p className="muted">详细指标与特征在底部「关键指标」。</p>
        )}
      </section>
    );
  }

  if (inspection) {
    return (
      <section>
        <h3>数据概况</h3>
        <dl className="inspector-facts">
          <div><dt>名称</dt><dd>{datasetLabel || "当前数据集"}</dd></div>
          <div><dt>采样率</dt><dd>{inspection.rate_hz ?? "—"} Hz</dd></div>
          <div><dt>样本</dt><dd>{inspection.end - inspection.first}</dd></div>
          <div>
            <dt>通道</dt>
            <dd>{inspection.channels.map(c => c.name || c.channel_id).join(" · ") || "—"}</dd>
          </div>
        </dl>
        <p className="muted">样本表在底部「数据信息」；此处不重复原始 UUID。</p>
      </section>
    );
  }

  return (
    <section>
      <h3>工作区</h3>
      <p className="muted">
        导入或选择左侧数据集，再点选通道与上方工具。
        右侧负责配置与来源；底部负责分析结果与样本。
      </p>
    </section>
  );
}
