/** Preprocess workflow JSON + run (A5). */

import {useState} from "react";

const DEFAULT_STEPS = `[
  {"operation": "detrend", "parameters": {"mode": "linear"}},
  {"operation": "filter", "parameters": {"family": "iir", "kind": "lowpass", "cutoff_hz": 50, "order": 4, "phase": "zero_phase"}}
]`;

interface Props {
  disabled?: boolean;
  onRun: (steps: unknown[]) => Promise<void>;
}

export function WorkflowPanel({disabled, onRun}: Props) {
  const [text, setText] = useState(DEFAULT_STEPS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <section className="workflow-panel" aria-label="预处理工作流">
      <h3>预处理工作流</h3>
      <p className="muted">步骤为派生运算 JSON 数组；最后一步仍使用当前选中的分析工具。</p>
      <textarea
        rows={8}
        value={text}
        onChange={event => setText(event.target.value)}
        aria-label="派生步骤 JSON"
      />
      {error ? <p className="error-text">{error}</p> : null}
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => {
          setError("");
          let steps: unknown;
          try {
            steps = JSON.parse(text || "[]");
          } catch {
            setError("派生步骤不是合法 JSON");
            return;
          }
          if (!Array.isArray(steps) || !steps.length) {
            setError("派生步骤必须是非空 JSON 数组");
            return;
          }
          setBusy(true);
          void onRun(steps)
            .catch(err => setError(err instanceof Error ? err.message : String(err)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "运行中…" : "运行工作流"}
      </button>
    </section>
  );
}
