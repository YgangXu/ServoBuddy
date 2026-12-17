/** Compact L2 chain under 来源 — structured steps, not a JSON blob. */

interface Props {
  disabled?: boolean;
  busy?: boolean;
  cutoffHz: number;
  terminalLabel: string;
  onRun: () => void;
}

export function ProcessChain({disabled, busy, cutoffHz, terminalLabel, onRun}: Props) {
  return (
    <section className="process-chain" aria-label="处理链">
      <h3>处理链</h3>
      <ol>
        <li>去趋势（线性）</li>
        <li>低通 {cutoffHz} Hz · IIR 4 阶 · 零相位</li>
        <li>{terminalLabel}</li>
      </ol>
      <button type="button" disabled={disabled || busy} onClick={onRun}>
        {busy ? "处理链运行中…" : "运行处理链"}
      </button>
      <p className="muted">经任务系统异步执行，不改写原始数据集。</p>
    </section>
  );
}
