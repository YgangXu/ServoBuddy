/** Concise display labels for resource-tree datasets and derived signals. */

const OPERATION_LABEL: Record<string, string> = {
  filter: "滤波",
  derivative: "微分",
  integral: "积分",
  detrend: "去趋势",
  normalize: "归一化",
  decimate: "降采样",
  upsample: "升采样",
  abs: "绝对值",
  square: "平方",
  sqrt: "平方根",
  scale: "缩放",
  add: "相加",
  subtract: "相减",
  multiply: "相乘",
  divide: "相除",
};

export function operationLabel(operation?: string | null): string {
  if (!operation) return "派生";
  return OPERATION_LABEL[operation] || operation;
}

export function shortFilename(filename?: string | null): string | undefined {
  if (!filename) return undefined;
  const base = filename.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  return base || filename;
}

export function originalDatasetLabel(
  item: {
    dataset_id: string;
    original_filename?: string;
    label?: string;
  },
  sequence: number,
): string {
  return shortFilename(item.original_filename) || `数据 ${sequence}`;
}

export function derivedDatasetLabel(
  item: {
    dataset_id: string;
    operation?: string;
    channel_name?: string;
    label?: string;
  },
  sequence: number,
): string {
  const op = operationLabel(item.operation);
  const channel = (item.channel_name || "").trim();
  if (channel) return `${op} · ${channel}`;
  return `${op} ${sequence}`;
}
