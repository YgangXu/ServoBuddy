/** Built-in analysis tool catalog registered into Tool Registry. */

import type {ToolDefinition} from "./registry";
import type {ParameterSchema} from "./schema";

const WINDOW_OPTIONS = [
  {value: "hann", label: "Hann"},
  {value: "hamming", label: "Hamming"},
  {value: "blackman", label: "Blackman"},
  {value: "flattop", label: "Flat Top"},
  {value: "rectangular", label: "Rectangular"},
];

const statisticsSchema: ParameterSchema = {
  schemaId: "statistics_parameters",
  version: "1",
  fields: [
    {
      key: "variance_mode",
      label: "方差模式",
      type: "enum",
      default: "population",
      options: [
        {value: "population", label: "总体 (N)"},
        {value: "sample", label: "样本 (N-1)"},
      ],
    },
  ],
};

const fftSchema: ParameterSchema = {
  schemaId: "fft_parameters",
  version: "1",
  fields: [
    {
      key: "method",
      label: "频谱方法",
      type: "enum",
      default: "periodogram",
      options: [
        {value: "periodogram", label: "周期图"},
        {value: "welch", label: "Welch"},
      ],
    },
    {
      key: "window",
      label: "窗函数",
      type: "enum",
      default: "hann",
      options: WINDOW_OPTIONS,
    },
    {key: "nfft", label: "NFFT", type: "number", default: 2048, min: 16, max: 8192},
    {
      key: "detrend",
      label: "去趋势",
      type: "enum",
      default: "constant",
      advanced: true,
      options: [
        {value: "none", label: "无"},
        {value: "constant", label: "去均值"},
        {value: "linear", label: "线性"},
      ],
    },
    {key: "zero_pad", label: "零填充", type: "boolean", default: true, advanced: true},
    {key: "peak_count", label: "峰值数量", type: "number", default: 5, min: 0, max: 64, advanced: true},
    {
      key: "bands",
      label: "频带 (Hz)",
      type: "bands",
      default: "",
      advanced: true,
      description: "例如 10-20,40-60",
    },
    {
      key: "segment_length",
      label: "段长",
      type: "number",
      default: 1024,
      min: 16,
      advanced: true,
      when: {field: "method", equals: "welch"},
    },
    {
      key: "overlap",
      label: "重叠",
      type: "number",
      default: 0.5,
      min: 0,
      max: 0.95,
      step: 0.05,
      advanced: true,
      when: {field: "method", equals: "welch"},
    },
  ],
};

const stftSchema: ParameterSchema = {
  schemaId: "stft_parameters",
  version: "1",
  fields: [
    {key: "window", label: "窗函数", type: "enum", default: "hann", options: WINDOW_OPTIONS},
    {key: "segment_length", label: "窗长", type: "number", default: 256, min: 16},
    {key: "hop", label: "Hop", type: "number", default: 128, min: 1},
    {
      key: "scaling",
      label: "标度",
      type: "enum",
      default: "amplitude",
      options: [
        {value: "amplitude", label: "幅值"},
        {value: "psd", label: "PSD"},
      ],
    },
  ],
};

const comparisonFields: ParameterSchema["fields"] = [
  {
    key: "compare_dataset_id",
    label: "对比数据集 ID",
    type: "string",
    default: "",
    required: true,
    description: "可从资源树复制，或默认使用当前数据集",
  },
  {
    key: "compare_channel_id",
    label: "对比通道 ID",
    type: "string",
    default: "",
    required: true,
  },
  {
    key: "compare_first",
    label: "对比起始样本",
    type: "number",
    default: 0,
    min: 0,
  },
];

const correlationSchema: ParameterSchema = {
  schemaId: "correlation_parameters",
  version: "1",
  fields: [
    {
      key: "mode",
      label: "模式",
      type: "enum",
      default: "auto",
      options: [
        {value: "auto", label: "自相关"},
        {value: "cross", label: "互相关"},
      ],
    },
    {key: "max_lag", label: "最大滞后", type: "number", default: 256, min: 1},
    {
      key: "normalization",
      label: "归一化",
      type: "enum",
      default: "coefficient",
      options: [
        {value: "none", label: "无"},
        {value: "biased", label: "有偏"},
        {value: "unbiased", label: "无偏"},
        {value: "coefficient", label: "相关系数"},
      ],
    },
    {
      key: "alignment",
      label: "对齐",
      type: "enum",
      default: "offset",
      options: [
        {value: "offset", label: "相对样本"},
        {value: "time", label: "绝对时间"},
      ],
      when: {field: "mode", equals: "cross"},
    },
    ...comparisonFields.map(field => ({...field, when: {field: "mode", equals: "cross" as const}})),
  ],
};

const transientSchema: ParameterSchema = {
  schemaId: "transient_parameters",
  version: "1",
  fields: [
    {key: "low_pct", label: "低百分比", type: "number", default: 10, min: 0, max: 100},
    {key: "high_pct", label: "高百分比", type: "number", default: 90, min: 0, max: 100},
    {key: "settling_band_pct", label: "调节带 %", type: "number", default: 2, min: 0, max: 50},
  ],
};

const compareSchema: ParameterSchema = {
  schemaId: "compare_parameters",
  version: "1",
  fields: [
    {
      key: "alignment",
      label: "对齐",
      type: "enum",
      default: "offset",
      options: [
        {value: "offset", label: "相对样本"},
        {value: "time", label: "绝对时间"},
      ],
    },
    ...comparisonFields,
    {key: "compare_xcorr", label: "计算互相关", type: "boolean", default: false},
    {
      key: "max_lag",
      label: "最大滞后",
      type: "number",
      default: 256,
      min: 1,
      when: {field: "compare_xcorr", equals: true},
    },
  ],
};

const BINARY_OPS = new Set(["add", "subtract", "multiply", "divide"]);

function transformSchema(operation: string, defaults: Record<string, unknown>): ParameterSchema {
  return {
    schemaId: `transform_${operation}`,
    version: "1",
    fields: [
      {
        key: "parameters",
        label: "运算参数",
        type: "json",
        default: JSON.stringify(defaults, null, 2),
      },
      {key: "output_name", label: "输出名称", type: "string", default: ""},
      ...(BINARY_OPS.has(operation) ? comparisonFields : []),
    ],
  };
}

function parseJsonField(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim()) return JSON.parse(value);
  return {};
}

function parseBands(value: unknown): number[][] | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return value.split(",").map(part => {
    const edges = part.trim().split("-").map(Number);
    if (edges.length !== 2 || edges.some(edge => !Number.isFinite(edge))) {
      throw new Error(`频带格式错误：${part}`);
    }
    return edges;
  });
}

function transformTool(
  id: string,
  name: string,
  operation: string,
  defaults: Record<string, unknown>,
  favorite = false,
): ToolDefinition {
  return {
    id,
    name,
    category: operation === "add" || operation === "subtract" || operation === "multiply" || operation === "divide"
      ? "math"
      : "signal",
    version: "1",
    favorite,
    aliases: [operation],
    input: {
      resource: ["add", "subtract", "multiply", "divide"].includes(operation)
        ? "two_uniform_time_signals"
        : "uniform_time_signal",
      domains: ["time"],
    },
    parametersSchema: transformSchema(operation, defaults),
    outputs: ["derived_signal", "scalar_metrics"],
    presentation: {
      defaultLayout: "stack",
      chartType: "waveform",
      metricsPanel: true,
      createDerivedSignal: true,
      allowedOverrides: ["stack", "overlay", "metrics"],
    },
    backendTool: "transform",
    operation,
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "transform",
        operation,
        parameters: parseJsonField(values.parameters),
      };
      if (typeof values.output_name === "string" && values.output_name.trim()) {
        body.output_name = values.output_name.trim();
      }
      return body;
    },
  };
}

function pairedTool(mode: "bode" | "nyquist" | "scatter", name:string): ToolDefinition {
  const response = mode !== "scatter";
  const backendTool = response ? "response" : "scatter";
  return {
    id: "analysis." + mode, name, backendTool, version: "1",
    category: response ? "spectral" : "compare",
    input: {resource: "two_uniform_time_signals", domains: ["time"]},
    outputs: ["scalar_metrics", "paired_series"],
    parametersSchema: {
      schemaId: mode + "_parameters", version: "1",
      fields: response ? [
        {key: "segment_length", label: "分段长度", type: "number", min:16, max:8192, default:256},
        {key: "window", label: "窗函数", type: "enum", default:"hann", options: WINDOW_OPTIONS},
        {key: "open_loop", label: "已确认开环传递比（估算裕度）", type:"boolean", default:false},
      ] : [],
    },
    presentation: {defaultLayout:"focus", chartType:mode, metricsPanel:true,
      createDerivedSignal:false, allowedOverrides:["focus","stack","metrics"]},
    buildRequest: values => response ? {tool:backendTool, segment_length:Number(values.segment_length),
      window:values.window, open_loop:Boolean(values.open_loop), view:mode} : {tool:backendTool},
  };
}

export const ANALYSIS_TOOLS: ToolDefinition[] = [
  {
    id: "analysis.statistics",
    name: "基础统计",
    category: "time",
    version: "1",
    favorite: true,
    aliases: ["stats", "rms", "统计"],
    input: {resource: "uniform_time_signal", domains: ["time"]},
    parametersSchema: statisticsSchema,
    outputs: ["scalar_metrics"],
    presentation: {
      defaultLayout: "metrics",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["metrics"],
    },
    backendTool: "statistics",
    buildRequest: values => ({
      tool: "statistics",
      variance_mode: values.variance_mode || "population",
    }),
  },
  {
    id: "analysis.fft",
    name: "FFT 频谱分析",
    category: "spectral",
    version: "1",
    favorite: true,
    aliases: ["fft", "spectrum", "频谱"],
    input: {resource: "uniform_time_signal", domains: ["time"]},
    parametersSchema: fftSchema,
    outputs: ["frequency_series", "scalar_metrics", "feature_table"],
    presentation: {
      defaultLayout: "focus",
      chartType: "spectrum",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["focus", "grid", "metrics"],
    },
    backendTool: "fft",
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "fft",
        method: values.method,
        nfft: Number(values.nfft),
        window: values.window,
        detrend: values.detrend,
        zero_pad: Boolean(values.zero_pad),
        peak_count: Number(values.peak_count),
      };
      const bands = parseBands(values.bands);
      if (bands) body.bands = bands;
      if (values.method === "welch") {
        body.segment_length = Number(values.segment_length);
        body.overlap = Number(values.overlap);
      }
      return body;
    },
  },
  {
    id: "analysis.psd", name:"PSD 功率谱密度", category:"spectral", version:"1",
    input:{resource:"uniform_time_signal", domains:["time"]}, parametersSchema:fftSchema,
    outputs:["frequency_series","scalar_metrics"], backendTool:"fft",
    presentation:{defaultLayout:"focus",chartType:"spectrum",metricsPanel:true,
      createDerivedSignal:false,allowedOverrides:["focus","grid","metrics"]},
    buildRequest: values => ({...ANALYSIS_TOOLS.find(item => item.id === "analysis.fft")!.buildRequest(values), view:"psd"}),
  },
  pairedTool("bode", "Bode 图"),
  pairedTool("nyquist", "Nyquist 图"),
  pairedTool("scatter", "散点图"),
  {
    id: "analysis.stft",
    name: "STFT 时频分析",
    category: "spectral",
    version: "1",
    aliases: ["stft", "spectrogram"],
    input: {resource: "uniform_time_signal", domains: ["time"]},
    parametersSchema: stftSchema,
    outputs: ["time_frequency_matrix", "scalar_metrics"],
    presentation: {
      defaultLayout: "focus",
      chartType: "spectrogram",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["focus", "grid", "metrics"],
    },
    backendTool: "stft",
    buildRequest: values => ({
      tool: "stft",
      window: values.window,
      segment_length: Number(values.segment_length),
      hop: Number(values.hop),
      scaling: values.scaling,
    }),
  },
  {
    id: "analysis.correlation",
    name: "相关分析",
    category: "compare",
    version: "1",
    aliases: ["xcorr", "相关"],
    input: {resource: "uniform_time_signal", domains: ["time"]},
    parametersSchema: correlationSchema,
    outputs: ["lag_series", "scalar_metrics"],
    presentation: {
      defaultLayout: "focus",
      chartType: "correlation",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["focus", "stack", "metrics"],
    },
    backendTool: "correlation",
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "correlation",
        max_lag: Number(values.max_lag),
        normalization: values.normalization,
      };
      if (values.mode === "cross") body.alignment = values.alignment;
      return body;
    },
  },
  {
    id: "analysis.transient",
    name: "瞬态响应",
    category: "time",
    version: "1",
    aliases: ["transient", "step"],
    input: {resource: "uniform_time_signal", domains: ["time"]},
    parametersSchema: transientSchema,
    outputs: ["scalar_metrics"],
    presentation: {
      defaultLayout: "metrics",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["metrics", "stack"],
    },
    backendTool: "transient",
    buildRequest: values => ({
      tool: "transient",
      low_pct: Number(values.low_pct),
      high_pct: Number(values.high_pct),
      settling_band_pct: Number(values.settling_band_pct),
    }),
  },
  {
    id: "analysis.compare",
    name: "数据对比",
    category: "compare",
    version: "1",
    aliases: ["compare", "对比"],
    input: {resource: "two_uniform_time_signals", domains: ["time"]},
    parametersSchema: compareSchema,
    outputs: ["scalar_metrics", "error_series"],
    presentation: {
      defaultLayout: "stack",
      chartType: "waveform",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["stack", "overlay", "metrics"],
    },
    backendTool: "compare",
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "compare",
        alignment: values.alignment,
      };
      if (values.compare_xcorr) body.max_lag = Number(values.max_lag);
      return body;
    },
  },
  transformTool("analysis.filter.lowpass", "低通滤波", "filter", {
    family: "iir", kind: "lowpass", cutoff_hz: 50, order: 4, direction: "zero_phase",
  }, true),
  transformTool("analysis.derivative", "微分", "derivative", {order: 1}, true),
  transformTool("analysis.integral", "积分", "integral", {initial: 0}, true),
  transformTool("analysis.detrend", "去趋势", "detrend", {mode: "linear"}),
  transformTool("analysis.normalize", "归一化", "normalize", {mode: "zscore"}),
  transformTool("analysis.decimate", "降采样", "decimate", {factor: 4}),
  transformTool("analysis.upsample", "升采样", "upsample", {factor: 2}),
  transformTool("analysis.abs", "绝对值", "abs", {}),
  transformTool("analysis.square", "平方", "square", {}),
  transformTool("analysis.sqrt", "平方根", "sqrt", {}),
  transformTool("analysis.scale", "缩放偏置", "scale", {scale: 1, offset: 0}),
  transformTool("analysis.add", "两信号相加", "add", {}),
  transformTool("analysis.subtract", "两信号相减", "subtract", {}),
  transformTool("analysis.multiply", "两信号相乘", "multiply", {}),
  transformTool("analysis.divide", "两信号相除", "divide", {}),
];
