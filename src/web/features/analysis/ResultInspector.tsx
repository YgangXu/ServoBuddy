import type {AnalysisResultView} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  result?: AnalysisResultView | null;
}

const TABS = [
  ["results", "结果表"],
  ["features", "频谱特征"],
  ["samples", "原始样本"],
  ["dataset", "数据集信息"],
  ["messages", "消息"],
] as const;

export function ResultInspector({result}: Props) {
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
                    <td>{metric.name}</td>
                    <td>{metric.value === null || metric.value === undefined ? "未定义" : String(metric.value)}</td>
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
          <p className="muted">样本页在接入 Dataset Query 窗口后显示。</p>
        ) : null}
        {bottomTab === "dataset" ? (
          result ? (
            <pre>{JSON.stringify({
              analysisResultId: result.analysisResultId,
              analysisType: result.analysisType,
              presentationHint: result.presentationHint,
              derivedSignalRefs: result.derivedSignalRefs,
              provenance: result.provenance,
            }, null, 2)}</pre>
          ) : <p className="muted">无数据集/结果上下文。</p>
        ) : null}
        {bottomTab === "messages" ? (
          <p>{message || "暂无消息"}</p>
        ) : null}
      </div>
    </section>
  );
}
