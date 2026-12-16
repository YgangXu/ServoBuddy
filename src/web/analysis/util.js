/** Shared DOM helpers, formatting, and display labels for the analysis workbench. */

export const $ = id => document.getElementById(id);

export function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

export const text = (id, value) => { $(id).textContent = value; };
export const notice = message => text("analysis-notice", message);

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const unitLabel = unit => !unit ? "单位未知" : unit === "1" ? "无量纲" : unit;

export const number = value => value === null || value === undefined ? "未定义"
  : typeof value !== "number" ? String(value)
  : Number.isInteger(value) && Math.abs(value) < 1e15 ? String(value) : String(Number(value.toPrecision(6)));

export const COLORS = [
  "#1765cc", "#c65a19", "#2f8f5b", "#8b3d9a", "#b08900", "#0f7a8a", "#a33b5c", "#4a5568",
];

export const STATUS_LABEL = {
  complete: "已完成", incomplete: "不完整", corrupt: "损坏", pending: "待定",
  recording: "录制中", succeeded: "已成功", failed: "失败", queued: "排队中", running: "执行中",
  cancelling: "取消中", cancelled: "已取消", retry_wait: "等待重试",
};

export const TOOL_LABEL = {
  statistics: "统计", fft: "FFT", stft: "STFT", compare: "对比", correlation: "相关",
  transient: "瞬态", transform: "处理", workflow: "工作流", report: "报告", import: "导入", export: "导出",
};

export const METRIC_LABEL = {
  mean: "均值", median: "中位数", minimum: "最小值", maximum: "最大值", peak: "峰值",
  peak_to_peak: "峰峰值", rms: "均方根", variance: "方差", standard_deviation: "标准差",
  skewness: "偏度", kurtosis_excess: "超额峰度", crest_factor: "峰值因数",
  total_samples: "总样本", valid_samples: "有效样本", excluded_samples: "排除样本",
  dominant_frequency_hz: "主频", dominant_amplitude: "主频幅值", thd_ratio: "总谐波失真",
  snr_db: "信噪比", sinad_db: "SINAD", noise_rms: "噪声 RMS", frequency_resolution_hz: "频率间隔",
  true_resolution_hz: "真实分辨率", enbw_hz: "等效噪声带宽", total_psd_power: "总功率",
  pearson_r: "皮尔逊相关", spearman_rho: "斯皮尔曼相关", mean_error: "平均误差", rmse: "均方根误差",
  max_abs_error: "最大绝对误差", best_lag_samples: "最佳滞后（样本）", best_lag_s: "最佳滞后",
  best_value: "最佳相关值", zero_lag_value: "零滞后相关", rise_time_s: "上升时间",
  fall_time_s: "下降时间", overshoot_pct: "超调", peak_time_s: "峰值时间", settling_time_s: "调节时间",
  initial_value: "初值", final_value: "终值", step_size: "阶跃幅度", frame_count: "帧数",
  bin_count: "频点数", time_resolution_s: "时间分辨率", segment_count: "分段数",
};

export const OPERATION_TEMPLATES = {
  abs: {}, square: {}, sqrt: {}, scale: {scale: 1, offset: 0},
  add: {}, subtract: {}, multiply: {}, divide: {},
  derivative: {order: 1}, integral: {initial: 0}, detrend: {mode: "linear"}, normalize: {mode: "zscore"},
  filter: {family: "iir", kind: "lowpass", cutoff_hz: 50, order: 4, direction: "zero_phase"},
  decimate: {factor: 4}, upsample: {factor: 2}, time_shift: {shift_ns: 0},
};

export const BINARY_OPS = new Set(["add", "subtract", "multiply", "divide"]);
export const IO_TOOLS = new Set(["import", "export"]);
export const QUALITY = ["有效", "缺失", "饱和", "解码错误", "时钟不确定"];

export const LIST_LIMIT = 6;
export const OVERVIEW_MAX = 65536;
export const OVERVIEW_POINTS = 1024;
export const SAMPLE_PAGE = 2048;

export function datasetPath(id) {
  return `/api/v1/datasets/${id}`;
}

export function datasetTitle(item) {
  const short = item.label || item.dataset_id.slice(0, 8);
  if (item.source_type === "derived") return `派生 ${short}`;
  if (item.source_type === "import") return `导入 ${short}`;
  return `数据集 ${short}`;
}

export function datasetDetail(item) {
  const status = STATUS_LABEL[item.status] || item.status;
  if (item.source_type === "derived") return `${status} · ${item.operation}`;
  if (item.source_type === "import" && item.original_filename) return `${status} · ${item.original_filename}`;
  return status;
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = node("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function selectionButton(title, detail, action, active = false, disabled = false) {
  const button = node("button", title, "selection");
  button.type = "button";
  button.append(node("small", detail));
  button.setAttribute("aria-current", active ? "true" : "false");
  button.disabled = disabled;
  button.onclick = action;
  return button;
}

export function colorFor(index) {
  return COLORS[index % COLORS.length];
}
