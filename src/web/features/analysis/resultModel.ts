import type {AnalysisResultView} from "@/shared/types/analysis";
import type {StftMetrics} from "@/core/visualization/SpectrogramHost";
import type {DisplayFrame, SeriesBin, WaveformSeries} from "@/services/api/samples";

export function collectMetrics(saved: Record<string, unknown>): AnalysisResultView["metrics"] {
  const entries = saved.metric_entries;
  if (Array.isArray(entries) && entries.length) {
    return entries.map(item => {
      const row = item as Record<string, unknown>;
      return {
        name: String(row.name || "metric"),
        value: (row.value as number | string | null | undefined) ?? null,
        unit: (row.unit as string | null | undefined) ?? null,
      };
    });
  }
  const metrics = (saved.metrics || {}) as Record<string, unknown>;
  const units = (saved.metric_units || {}) as Record<string, string>;
  const output = (metrics.output || {}) as Record<string, unknown>;
  const outputUnit = (metrics.derived as {unit?: string} | undefined)?.unit;
  return Object.entries({
    ...metrics,
    ...Object.fromEntries(Object.entries(output).map(([key, value]) => ["output_" + key, value])),
  })
    .filter(([, value]) => value === null || typeof value !== "object")
    .map(([name, value]) => ({
      name,
      value: value as number | string | null,
      unit: units[name] ?? (/^output_(mean|rms|minimum|maximum|peak_to_peak)$/.test(name) ? outputUnit : null) ?? null,
    }));
}

export function toResultView(raw: Record<string, unknown>): AnalysisResultView {
  const features: Array<Record<string, unknown>> = [];
  const metricsObj = (raw.metrics || {}) as Record<string, unknown>;
  for (const key of ["peaks", "harmonics", "bands"] as const) {
    const rows = metricsObj[key];
    if (Array.isArray(rows)) features.push(...rows as Array<Record<string, unknown>>);
  }
  const derivedId = (metricsObj.derived as Record<string, unknown> | undefined)?.dataset_id;
  return {
    analysisResultId: String(raw.analysis_result_id || raw.id || ""),
    analysisRunId: raw.analysis_run_id ? String(raw.analysis_run_id) : undefined,
    analysisType: String(raw.tool || raw.analysis_type || "analysis"),
    algorithmVersion: raw.algorithm_version ? String(raw.algorithm_version) : undefined,
    metrics: collectMetrics(raw),
    tables: features,
    charts: [],
    derivedSignalRefs: derivedId ? [String(derivedId)] : [],
    warnings: [raw.warnings, raw.limitations].flatMap(list => Array.isArray(list) ? list.map(String) : []),
    parameters: (raw.request || raw.parameters) as Record<string, unknown> | undefined,
    provenance: {
      sources: raw.sources,
      created_at: raw.created_at,
      series_ref: raw.series_ref,
      series_count: raw.series_count,
      series_columns: metricsObj.series_columns,
    },
  };
}

export function columnSeries(bins: SeriesBin[], column: number, color: string, name: string): {
  frame: DisplayFrame;
  series: WaveformSeries[];
} {
  const points = bins.map((bin, index) => {
    const value = typeof bin[column] === "number" ? Number(bin[column]) : NaN;
    return {
      sample_index: index,
      min: Number.isFinite(value) ? value : null,
      max: Number.isFinite(value) ? value : null,
    };
  });
  return {
    frame: {
      first_sample_index: 0,
      last_sample_index: Math.max(0, points.length - 1),
      time_start_ns: 0,
      time_end_ns: Math.max(1, points.length - 1),
      decimation: {
        method: "series",
        source_samples: points.length,
        display_points: points.length,
      },
    },
    series: [{color, name, points}],
  };
}

export function metricMap(result: AnalysisResultView): Record<string, number | string | null> {
  return Object.fromEntries(result.metrics.map(entry => [entry.name, entry.value]));
}

export function stftMetricsFromResult(result: AnalysisResultView): StftMetrics {
  const metrics = metricMap(result);
  const asNumber = (name: string) => {
    const value = Number(metrics[name]);
    return Number.isFinite(value) ? value : undefined;
  };
  return {
    rate_hz: asNumber("rate_hz"),
    frame_count: asNumber("frame_count"),
    bin_count: asNumber("bin_count"),
    frequency_resolution_hz: asNumber("frequency_resolution_hz"),
    time_resolution_s: asNumber("time_resolution_s"),
  };
}
