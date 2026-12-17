/** Chinese display labels for analysis metric keys (ported from classic util.js). */

export const METRIC_LABEL: Record<string, string> = {
  mean: "均值",
  median: "中位数",
  minimum: "最小值",
  maximum: "最大值",
  peak: "峰值",
  peak_to_peak: "峰峰值",
  rms: "均方根",
  variance: "方差",
  standard_deviation: "标准差",
  skewness: "偏度",
  kurtosis_excess: "超额峰度",
  crest_factor: "峰值因数",
  total_samples: "总样本",
  valid_samples: "有效样本",
  excluded_samples: "排除样本",
  dominant_frequency_hz: "主频",
  dominant_amplitude: "主频幅值",
  thd_ratio: "总谐波失真",
  snr_db: "信噪比",
  sinad_db: "SINAD",
  noise_rms: "噪声 RMS",
  frequency_resolution_hz: "频率间隔",
  true_resolution_hz: "真实分辨率",
  enbw_hz: "等效噪声带宽",
  total_psd_power: "总功率",
  pearson_r: "皮尔逊相关",
  spearman_rho: "斯皮尔曼相关",
  mean_error: "平均误差",
  rmse: "均方根误差",
  max_abs_error: "最大绝对误差",
  best_lag_samples: "最佳滞后（样本）",
  best_lag_s: "最佳滞后",
  best_value: "最佳相关值",
  zero_lag_value: "零滞后相关",
  rise_time_s: "上升时间",
  fall_time_s: "下降时间",
  overshoot_pct: "超调",
  peak_time_s: "峰值时间",
  settling_time_s: "调节时间",
  initial_value: "初值",
  final_value: "终值",
  step_size: "阶跃幅度",
  frame_count: "帧数",
  bin_count: "频点数",
  time_resolution_s: "时间分辨率",
  segment_count: "分段数",
};

/** Prefer Chinese label; fall back to readable key. */
export function metricLabel(key: string): string {
  const chinese = METRIC_LABEL[key] || METRIC_LABEL[key.replace(/^output_/, "")];
  if (!chinese) return key.replaceAll("_", " ");
  return key.startsWith("output_") ? `输出${chinese}` : chinese;
}

export function formatMetricValue(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return "未定义";
  if (typeof value !== "number") return String(value);
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  return String(Number(value.toPrecision(6)));
}
