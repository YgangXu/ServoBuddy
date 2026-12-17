/** Metric display helpers ported from classic analysis/util.js. */

export const METRIC_LABEL: Record<string, string> = {
  response_bins: "有效频点", segments: "分段数", gain_crossover_hz: "增益交越频率",
  phase_margin_deg: "相位裕度", gain_margin_db: "增益裕度", paired_samples: "配对样本",
  min_frequency_hz: "最低有效频率", max_frequency_hz: "最高有效频率",
  variance_population:"总体方差", variance_sample:"样本方差", variance_mode:"方差类型",
  peak_value:"峰值响应", direction:"方向", valid_pairs:"有效配对", excluded_pairs:"排除配对",
  nonfinite_samples:"非有限样本", outlier_count:"离群点数量", noise_floor_psd:"噪声底功率谱密度",
  signal_power:"信号功率", nfft:"FFT 点数", window:"窗函数", segment_length:"分段长度",
  unused_tail_samples:"未使用的尾部样本", thd_orders:"谐波最高阶次", overlap:"重叠比例",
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
  rate_hz: "采样率",
};

const HIDDEN_METRIC_KEYS = new Set([
  "series_columns", "peaks", "harmonics", "bands", "derived", "quality_counts",
  "dependency_versions", "algorithm_version", "spectral_version",
]);

export function metricLabel(name: string): string {
  if (METRIC_LABEL[name]) return METRIC_LABEL[name];
  if (name.startsWith("output_")) {
    const base = name.slice(7);
    return METRIC_LABEL[base] ? `输出${METRIC_LABEL[base]}` : name;
  }
  return name.replaceAll("_", " ");
}

export function formatMetricValue(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return "未定义";
  if (typeof value !== "number") return String(value);
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  return String(Number(value.toPrecision(6)));
}

export function shouldShowMetric(name: string): boolean {
  return !HIDDEN_METRIC_KEYS.has(name) && !name.endsWith("_matrix");
}

export type FeatureRow = {
  kind: string;
  frequency: number | null;
  amplitude: number | null;
  note: string;
};

export function featureRowsFromTables(tables: Array<Record<string, unknown>>): FeatureRow[] {
  return tables.map(row => {
    if ("order" in row) {
      return {
        kind: `谐波 H${row.order}`,
        frequency: Number(row.frequency_hz),
        amplitude: Number(row.amplitude),
        note: "",
      };
    }
    if ("f_lo_hz" in row) {
      return {
        kind: `频带 ${row.f_lo_hz}–${row.f_hi_hz} Hz`,
        frequency: null,
        amplitude: Number(row.rms),
        note: `功率 ${formatMetricValue(Number(row.power))}`,
      };
    }
    return {
      kind: "峰值",
      frequency: Number(row.frequency_hz),
      amplitude: Number(row.amplitude),
      note: `突出度 ${formatMetricValue(Number(row.prominence))} · 半高宽 ${formatMetricValue(Number(row.width_hz))} Hz`,
    };
  });
}
