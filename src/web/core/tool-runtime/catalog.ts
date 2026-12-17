/** Built-in analysis tool catalog registered into Tool Registry. */

import type {ToolDefinition} from "./registry";
import type {ParameterField, ParameterSchema} from "./schema";
import {fftCrossValidate, filterCrossValidate} from "./schema";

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
    {
      key: "nfft",
      label: "NFFT",
      type: "integer",
      default: 2048,
      min: 16,
      max: 8192,
      powerOfTwo: true,
      description: "必须是 2 的幂，且不超过后端 MAX_FFT",
    },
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
    {
      key: "peak_count",
      label: "峰值数量",
      type: "integer",
      default: 5,
      min: 1,
      max: 32,
      advanced: true,
    },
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
      type: "integer",
      default: 1024,
      min: 16,
      powerOfTwo: true,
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
  crossValidate: fftCrossValidate,
};

const stftSchema: ParameterSchema = {
  schemaId: "stft_parameters",
  version: "1",
  fields: [
    {key: "window", label: "窗函数", type: "enum", default: "hann", options: WINDOW_OPTIONS},
    {
      key: "segment_length",
      label: "窗长",
      type: "integer",
      default: 256,
      min: 16,
      powerOfTwo: true,
    },
    {key: "hop", label: "Hop", type: "integer", default: 128, min: 1},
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
    {key: "zero_pad", label: "零填充", type: "boolean", default: false, advanced: true},
  ],
};

const comparisonFields: ParameterSchema["fields"] = [
  {
    key: "compare_dataset_id",
    label: "对比数据集（默认当前）",
    type: "string",
    default: "",
  },
  {
    key: "compare_channel_id",
    label: "对比通道（默认第二通道）",
    type: "string",
    default: "",
  },
  {
    key: "compare_first",
    label: "对比起始样本",
    type: "number",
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

const FILTER_FAMILY_OPTIONS = [
  {value: "iir", label: "IIR"},
  {value: "fir", label: "FIR"},
];
const FILTER_KIND_OPTIONS = [
  {value: "lowpass", label: "低通"},
  {value: "highpass", label: "高通"},
  {value: "bandpass", label: "带通"},
  {value: "bandstop", label: "带阻"},
  {value: "notch", label: "陷波"},
];
const FILTER_DIRECTION_OPTIONS = [
  {value: "zero_phase", label: "零相位（双向）"},
  // Backend apply_filter accepts causal | zero_phase only (not "forward").
  {value: "causal", label: "正向（因果）"},
];
const DETREND_MODE_OPTIONS = [
  {value: "linear", label: "线性"},
  {value: "constant", label: "均值（常数）"},
];
const NORMALIZE_MODE_OPTIONS = [
  {value: "zscore", label: "Z-score"},
  {value: "minmax", label: "最小-最大"},
  {value: "peak", label: "峰值归一"},
];

/** Expand transform defaults into labeled inputs / selects (no JSON blob). */
function transformParameterFields(
  operation: string,
  defaults: Record<string, unknown>,
): ParameterField[] {
  if (operation === "filter") {
    return [
      {
        key: "family",
        label: "滤波器族",
        type: "enum",
        default: String(defaults.family ?? "iir"),
        options: FILTER_FAMILY_OPTIONS,
      },
      {
        key: "kind",
        label: "滤波类型",
        type: "enum",
        default: String(defaults.kind ?? "lowpass"),
        options: FILTER_KIND_OPTIONS,
      },
      {
        key: "cutoff_hz",
        label: "截止频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_hz ?? 50),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "lowpass"},
      },
      {
        key: "cutoff_hz",
        label: "截止频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_hz ?? 50),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "highpass"},
      },
      {
        key: "cutoff_hz",
        label: "陷波频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_hz ?? 50),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "notch"},
      },
      {
        key: "q",
        label: "品质因数 Q",
        type: "number",
        default: Number(defaults.q ?? 10),
        min: 0.1,
        max: 1000,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "notch"},
        description: "陷波仅支持 IIR，阶数固定为 2",
      },
      {
        key: "cutoff_low_hz",
        label: "低截止频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_low_hz ?? 20),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "bandpass"},
      },
      {
        key: "cutoff_high_hz",
        label: "高截止频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_high_hz ?? 80),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "bandpass"},
      },
      {
        key: "cutoff_low_hz",
        label: "低截止频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_low_hz ?? 20),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "bandstop"},
      },
      {
        key: "cutoff_high_hz",
        label: "高截止频率",
        type: "number",
        unit: "Hz",
        default: Number(defaults.cutoff_high_hz ?? 80),
        min: 0,
        step: 0.1,
        required: true,
        when: {field: "kind", equals: "bandstop"},
      },
      {
        key: "order",
        label: "IIR 阶数",
        type: "enum",
        default: String(defaults.order ?? 4),
        options: [
          {value: "2", label: "2"},
          {value: "4", label: "4"},
          {value: "6", label: "6"},
          {value: "8", label: "8"},
        ],
        required: true,
        when: {field: "family", equals: "iir"},
        description: "低通/高通可选 2/4/6/8；带通/带阻由后端固定为 2 阶",
      },
      {
        key: "taps",
        label: "FIR taps",
        type: "integer",
        default: Number(defaults.taps ?? 63),
        min: 3,
        max: 255,
        step: 2,
        odd: true,
        required: true,
        when: {field: "family", equals: "fir"},
        description: "奇数，范围 3..255",
      },
      {
        key: "direction",
        label: "滤波方向",
        type: "enum",
        default: String(defaults.direction ?? "zero_phase"),
        options: FILTER_DIRECTION_OPTIONS,
      },
    ];
  }
  if (operation === "time_shift") {
    return [
      {
        key: "shift_ns",
        label: "时间平移",
        type: "integer",
        unit: "ns",
        default: Number(defaults.shift_ns ?? 0),
        required: true,
        description: "平移后 t0 不得小于 0",
      },
    ];
  }
  if (operation === "derivative") {
    return [
      {
        key: "order",
        label: "阶数",
        type: "number",
        default: Number(defaults.order ?? 1),
        min: 1,
        max: 4,
        step: 1,
        required: true,
      },
    ];
  }
  if (operation === "integral") {
    return [
      {
        key: "initial",
        label: "初值",
        type: "number",
        default: Number(defaults.initial ?? 0),
      },
    ];
  }
  if (operation === "detrend") {
    return [
      {
        key: "mode",
        label: "去趋势模式",
        type: "enum",
        default: String(defaults.mode ?? "linear"),
        options: DETREND_MODE_OPTIONS,
      },
    ];
  }
  if (operation === "normalize") {
    return [
      {
        key: "mode",
        label: "归一化模式",
        type: "enum",
        default: String(defaults.mode ?? "zscore"),
        options: NORMALIZE_MODE_OPTIONS,
      },
    ];
  }
  if (operation === "decimate" || operation === "upsample") {
    return [
      {
        key: "factor",
        label: operation === "decimate" ? "降采样因子" : "升采样因子",
        type: "number",
        default: Number(defaults.factor ?? (operation === "decimate" ? 4 : 2)),
        min: 2,
        max: 64,
        step: 1,
        required: true,
      },
    ];
  }
  if (operation === "scale") {
    return [
      {
        key: "scale",
        label: "缩放",
        type: "number",
        default: Number(defaults.scale ?? 1),
        required: true,
      },
      {
        key: "offset",
        label: "偏置",
        type: "number",
        default: Number(defaults.offset ?? 0),
      },
    ];
  }
  return [];
}

function transformSchema(operation: string, defaults: Record<string, unknown>): ParameterSchema {
  // Binary math ops take both channels from the left resource tree (click + Ctrl/⌘),
  // so they must not surface compare_dataset / compare_channel form fields here.
  return {
    schemaId: `transform_${operation}`,
    version: "1",
    fields: [
      ...transformParameterFields(operation, defaults),
      {key: "output_name", label: "输出名称", type: "string", default: ""},
    ],
    crossValidate: operation === "filter" ? filterCrossValidate : undefined,
  };
}

function collectTransformParameters(
  operation: string,
  values: Record<string, unknown>,
): Record<string, unknown> {
  if (operation === "filter") {
    const family = String(values.family || "iir");
    const kind = String(values.kind || "lowpass");
    const parameters: Record<string, unknown> = {
      family,
      kind,
      direction: values.direction || "zero_phase",
    };
    if (kind === "notch") {
      parameters.family = "iir";
      parameters.order = 2;
      parameters.q = Number(values.q);
      parameters.cutoff_hz = Number(values.cutoff_hz);
      return parameters;
    }
    if (kind === "bandpass" || kind === "bandstop") {
      parameters.cutoff_hz = [Number(values.cutoff_low_hz), Number(values.cutoff_high_hz)];
    } else if (values.cutoff_hz !== undefined && values.cutoff_hz !== "") {
      parameters.cutoff_hz = Number(values.cutoff_hz);
    }
    if (family === "fir") {
      parameters.taps = Math.trunc(Number(values.taps));
    } else if (kind === "bandpass" || kind === "bandstop") {
      // Backend band IIR is a single second-order section.
      parameters.order = 2;
    } else {
      parameters.order = Math.trunc(Number(values.order));
    }
    return parameters;
  }
  const keys = [...new Set(transformParameterFields(operation, {}).map(field => field.key))];
  const parameters: Record<string, unknown> = {};
  for (const key of keys) {
    if (values[key] === undefined || values[key] === null || values[key] === "") continue;
    parameters[key] = values[key];
  }
  if (operation === "time_shift" && parameters.shift_ns !== undefined) {
    parameters.shift_ns = Math.trunc(Number(parameters.shift_ns));
  }
  return parameters;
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
    execution: {mode: "server", handler: "transform"},
    backendTool: "transform",
    operation,
    capabilities: {
      requiresChannel: true,
      requiresSecondChannel: ["add", "subtract", "multiply", "divide"].includes(operation),
      createsDerivedSignal: true,
    },
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "transform",
        operation,
        parameters: collectTransformParameters(operation, values),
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
        {
          key: "segment_length",
          label: "分段长度",
          type: "integer",
          min: 16,
          max: 8192,
          powerOfTwo: true,
          default: 256,
        },
        {key: "window", label: "窗函数", type: "enum", default:"hann", options: WINDOW_OPTIONS},
        {key: "open_loop", label: "已确认开环传递比（估算裕度）", type:"boolean", default:false},
      ] : [],
    },
    presentation: {defaultLayout:"focus", chartType:mode, metricsPanel:true,
      createDerivedSignal:false, allowedOverrides:["focus","stack","metrics"]},
    execution: {mode: "server", handler: backendTool},
    capabilities: {requiresChannel: true, requiresSecondChannel: true},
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
      allowedOverrides: ["metrics", "stack"],
    },
    execution: {mode: "server", handler: "statistics"},
    backendTool: "statistics",
    capabilities: {requiresChannel: true, metricsOnly: true},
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
    execution: {mode: "server", handler: "fft"},
    backendTool: "fft",
    capabilities: {requiresChannel: true},
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "fft",
        method: values.method,
        nfft: Math.trunc(Number(values.nfft)),
        window: values.window,
        detrend: values.detrend,
        zero_pad: Boolean(values.zero_pad),
        peak_count: Math.trunc(Number(values.peak_count)),
      };
      const bands = parseBands(values.bands);
      if (bands) body.bands = bands;
      if (values.method === "welch") {
        body.segment_length = Math.trunc(Number(values.segment_length));
        body.overlap = Number(values.overlap);
      }
      return body;
    },
  },
  {
    id: "analysis.psd", name:"PSD 功率谱密度", category:"spectral", version:"1",
    input:{resource:"uniform_time_signal", domains:["time"]}, parametersSchema:fftSchema,
    outputs:["frequency_series","scalar_metrics"], backendTool:"fft",
    execution: {mode: "server", handler: "fft"},
    capabilities: {requiresChannel: true},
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
    execution: {mode: "server", handler: "stft"},
    backendTool: "stft",
    capabilities: {requiresChannel: true},
    buildRequest: values => ({
      tool: "stft",
      window: values.window,
      segment_length: Math.trunc(Number(values.segment_length)),
      hop: Math.trunc(Number(values.hop)),
      scaling: values.scaling,
      detrend: values.detrend,
      zero_pad: Boolean(values.zero_pad),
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
    execution: {mode: "server", handler: "correlation"},
    backendTool: "correlation",
    capabilities: {requiresChannel: true},
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "correlation",
        max_lag: Math.trunc(Number(values.max_lag)),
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
    execution: {mode: "server", handler: "transient"},
    backendTool: "transient",
    capabilities: {requiresChannel: true, metricsOnly: true},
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
    execution: {mode: "server", handler: "compare"},
    backendTool: "compare",
    capabilities: {requiresChannel: true, requiresSecondChannel: true},
    buildRequest: values => {
      const body: Record<string, unknown> = {
        tool: "compare",
        alignment: values.alignment,
      };
      if (values.compare_xcorr) body.max_lag = Math.trunc(Number(values.max_lag));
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
  transformTool("analysis.time_shift", "时间平移", "time_shift", {shift_ns: 0}),
  transformTool("analysis.add", "两信号相加", "add", {}),
  transformTool("analysis.subtract", "两信号相减", "subtract", {}),
  transformTool("analysis.multiply", "两信号相乘", "multiply", {}),
  transformTool("analysis.divide", "两信号相除", "divide", {}),
];
