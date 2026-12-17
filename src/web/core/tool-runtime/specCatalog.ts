/** V1.5 signal-tool catalog. Parameter fields are the only form source. */

import type {ToolCategory} from "@/shared/types/analysis";
import type {ToolDefinition} from "./registry";
import {visibleFields, type ParameterField, type ParameterSchema} from "./schema";

type Opt = {value: string; label: string};

const WINDOWS: Opt[] = [
  {value: "hann", label: "Hann"},
  {value: "hamming", label: "Hamming"},
  {value: "blackman", label: "Blackman"},
  {value: "rectangular", label: "矩形"},
];
const FIR_WINDOWS: Opt[] = [...WINDOWS, {value: "kaiser", label: "Kaiser"}];

function schema(id: string, fields: ParameterField[]): ParameterSchema {
  return {schemaId: id, version: "15.1", fields};
}

function request(id: string, fields: ParameterField[]) {
  return (values: Record<string, unknown>) => {
    const parameters: Record<string, unknown> = {};
    const shown = visibleFields({schemaId: id, version: "15.1", fields}, values);
    for (const field of shown) {
      const value = values[field.key];
      if (value !== undefined && value !== "") parameters[field.key] = value;
    }
    return {tool: "v15", algorithm: id, parameters};
  };
}

function tool(spec: {
  id: string;
  name: string;
  category: ToolCategory;
  group: string;
  description: string;
  fields?: ParameterField[];
  two?: boolean;
  derived?: boolean;
  chart?: string;
  domain?: "time" | "frequency" | "time_frequency" | "scalar";
  planned?: boolean;
}): ToolDefinition {
  const fields = [
    ...(spec.fields || []),
    ...(spec.two ? [en("inputOrder", "输入角色", [
      {value: "xy", label: "先选通道为 X"},
      {value: "yx", label: "先选通道为 Y"},
    ], {default: "xy", description: "交换两路输入，不改变左侧通道的勾选显示"})] : []),
  ];
  const derived = Boolean(spec.derived);
  const domain = spec.domain || (spec.category === "spectral" ? "frequency" : spec.category === "timefreq" ? "time_frequency" : "time");
  return {
    id: spec.id,
    name: spec.name,
    category: spec.category,
    group: spec.group,
    description: spec.description,
    availability: spec.planned ? "planned" : "ready",
    version: "15.1",
    input: {
      resource: spec.two ? "two_uniform_time_signals" : "uniform_time_signal",
      domains: [domain],
    },
    outputs: derived ? ["derived_signal", "metrics"] : ["metrics"],
    parametersSchema: schema(spec.id, fields),
    presentation: {
      defaultLayout: derived ? "overlay" : spec.chart === "spectrum" || spec.chart === "heatmap" ? "focus" : "metrics",
      chartType: spec.chart || (derived ? "waveform" : "metrics"),
      metricsPanel: true,
      createDerivedSignal: derived,
      allowedOverrides: derived ? ["overlay", "stack", "focus"] : ["focus", "metrics"],
    },
    execution: {mode: "server", handler: "v15"},
    capabilities: {
      requiresChannel: true,
      requiresSecondChannel: Boolean(spec.two),
      createsDerivedSignal: derived,
      metricsOnly: !derived && spec.chart !== "spectrum" && spec.chart !== "heatmap" && spec.chart !== "waveform",
    },
    buildRequest: request(spec.id, fields),
  };
}

const num = (key: string, label: string, extra: Partial<ParameterField> = {}): ParameterField =>
  ({key, label, type: "number", ...extra});
const int = (key: string, label: string, extra: Partial<ParameterField> = {}): ParameterField =>
  ({key, label, type: "integer", ...extra});
const en = (key: string, label: string, options: Opt[], extra: Partial<ParameterField> = {}): ParameterField =>
  ({key, label, type: "enum", options, ...extra});
const flag = (key: string, label: string, value = false): ParameterField =>
  ({key, label, type: "boolean", default: value});
const text = (key: string, label: string, extra: Partial<ParameterField> = {}): ParameterField =>
  ({key, label, type: "string", ...extra});

export const SPEC_TOOLS: ToolDefinition[] = [
  tool({id: "time.waveform", name: "时域波形", category: "time", group: "波形", description: "在观察画布查看原始波形", chart: "waveform"}),
  tool({id: "time.statistics", name: "基础统计测量", category: "time", group: "测量", description: "均值、标准差与峰峰值", fields: [
    en("varianceMode", "方差", [{value: "sample", label: "样本"}, {value: "population", label: "总体"}], {default: "sample"}),
  ]}),
  tool({id: "time.peaks", name: "峰值检测", category: "time", group: "测量", description: "局部极值与突出度", fields: [
    en("direction", "方向", [{value: "positive", label: "正峰"}, {value: "negative", label: "负峰"}, {value: "both", label: "双向"}], {default: "positive"}),
    num("minPeakHeight", "最小峰高", {unit: "输入单位", description: "留空表示不限制"}),
    num("minPeakProminence", "最小突出度", {unit: "输入单位", description: "留空表示不限制"}),
    num("minPeakDistance", "最小间距", {default: 0, unit: "s"}),
    int("maxPeaks", "最多峰数", {default: 0, description: "0 表示不限制"}),
  ]}),
  tool({id: "time.step", name: "阶跃响应", category: "time", group: "测量", description: "上升时间、超调与调节时间", fields: [
    num("stepTime", "阶跃时刻", {default: 0, unit: "s", required: true}),
    num("initialStart", "初值起点", {default: 0, unit: "s"}),
    num("initialEnd", "初值终点", {default: 0.05, unit: "s"}),
    num("finalStart", "终值起点", {default: 0.4, unit: "s"}),
    num("finalEnd", "终值终点", {default: 0.5, unit: "s"}),
    num("riseLower", "上升下阈", {default: 0.1}),
    num("riseUpper", "上升上阈", {default: 0.9}),
    num("settlingThreshold", "调节带", {default: 0.02}),
  ]}),
  tool({id: "time.pulse", name: "脉冲测量", category: "time", group: "测量", description: "脉宽与占空比", fields: [
    en("measure", "测量量", [{value: "pulsewidth", label: "脉宽"}, {value: "dutycycle", label: "占空比"}], {default: "pulsewidth"}),
    en("polarity", "极性", [{value: "positive", label: "正脉冲"}, {value: "negative", label: "负脉冲"}], {default: "positive"}),
    num("midLevelPercent", "中间电平", {default: 50, unit: "%"}),
  ]}),
  tool({id: "time.moving", name: "滑动统计", category: "time", group: "窗口", description: "窗口内均值与均方根", fields: [
    int("windowLengthSamples", "窗长", {default: 11, unit: "样本"}),
    num("overlapRatio", "重叠率", {default: 0.5}),
  ]}),

  tool({id: "spectral.fft", name: "FFT 频谱分析", category: "spectral", group: "频谱分析", description: "幅值、相位与主频", chart: "spectrum", domain: "frequency", fields: [
    en("window", "窗函数", WINDOWS, {default: "hann"}),
    flag("removeMean", "去除均值", true),
    en("detrend", "去趋势", [{value: "none", label: "无"}, {value: "constant", label: "去均值"}, {value: "linear", label: "线性"}], {default: "none", description: "与去除均值同时为去均值时只执行一次"}),
    int("nfft", "变换长度", {min: 8, max: 1048576, description: "留空为不小于样本数的 2 的幂，上限 1048576"}),
    en("spectrum", "频谱范围", [{value: "singleSided", label: "单边"}, {value: "doubleSided", label: "双边"}], {default: "singleSided"}),
    en("scale", "幅度刻度", [{value: "peakAmplitude", label: "峰值"}, {value: "rmsTone", label: "谱线 RMS"}, {value: "powerPerBin", label: "谱线功率"}], {default: "peakAmplitude"}),
  ]}),
  tool({id: "spectral.psd", name: "功率谱密度 PSD", category: "spectral", group: "频谱分析", description: "功率分布与噪声", chart: "spectrum", domain: "frequency", fields: [
    en("method", "估计方法", [{value: "welch", label: "Welch"}, {value: "periodogram", label: "周期图"}], {default: "welch"}),
    en("window", "窗函数", WINDOWS, {default: "hamming"}),
    int("segmentLength", "段长", {unit: "样本", description: "留空按产品默认自动分段", when: {field: "method", equals: "welch"}}),
    num("overlapRatio", "重叠率", {default: 0.5, when: {field: "method", equals: "welch"}}),
    int("nfft", "变换长度", {description: "留空为 max(256, 段长向上取 2 的幂)"}),
    en("detrend", "去趋势", [{value: "none", label: "无"}, {value: "constant", label: "去均值"}, {value: "linear", label: "线性"}], {default: "constant"}),
    en("output", "输出", [{value: "PSD", label: "功率谱密度"}, {value: "powerSpectrum", label: "功率谱"}], {default: "PSD"}),
  ]}),
  tool({id: "spectral.asd", name: "幅值谱密度 ASD", category: "spectral", group: "频谱分析", description: "对 PSD 开方；也可由当前通道重新估计", chart: "spectrum", domain: "frequency", fields: [
    en("psdSource", "PSD 来源", [
      {value: "time", label: "由选中通道估计"},
      {value: "activeResult", label: "使用当前 PSD 结果"},
    ], {default: "time"}),
    en("window", "窗函数", WINDOWS, {default: "hamming", when: {field: "psdSource", equals: "time"}}),
    int("segmentLength", "段长", {unit: "样本", description: "留空按产品默认自动分段", when: {field: "psdSource", equals: "time"}}),
    num("overlapRatio", "重叠率", {default: 0.5, when: {field: "psdSource", equals: "time"}}),
    int("nfft", "变换长度", {description: "留空为 max(256, 段长向上取 2 的幂)", when: {field: "psdSource", equals: "time"}}),
    en("detrend", "去趋势", [{value: "none", label: "无"}, {value: "constant", label: "去均值"}, {value: "linear", label: "线性"}], {default: "constant", when: {field: "psdSource", equals: "time"}}),
  ]}),
  tool({id: "spectral.thd", name: "总谐波失真 THD", category: "spectral", group: "频谱分析", description: "基波与谐波占比", chart: "spectrum", domain: "frequency", fields: [
    en("fundamentalMode", "基波", [{value: "auto", label: "自动"}, {value: "manual", label: "指定"}], {default: "auto"}),
    num("fundamentalHz", "基波频率", {unit: "Hz", required: true, when: {field: "fundamentalMode", equals: "manual"}}),
    int("harmonicCount", "谐波次数", {default: 5, min: 2, max: 20}),
    num("searchBandwidthHz", "搜索带宽", {unit: "Hz", description: "留空为 2 倍频率分辨率"}),
    flag("removeMean", "去除均值", true),
  ]}),
  tool({id: "spectral.peaks", name: "频谱峰值", category: "spectral", group: "频谱分析", description: "突出谱峰列表", chart: "spectrum", domain: "frequency", fields: [
    en("source", "来源", [{value: "spectrum", label: "幅度谱"}, {value: "psd", label: "功率谱"}], {default: "spectrum"}),
    int("maxPeaks", "最多峰数", {default: 10}),
    num("minProminenceDb", "最小突出度", {default: 3, unit: "dB"}),
    num("minPeakDistanceHz", "最小峰间距", {default: 0, unit: "Hz"}),
  ]}),
  tool({id: "spectral.csd", name: "互功率谱", category: "spectral", group: "频率响应", description: "两路信号的互谱", two: true, chart: "spectrum", domain: "frequency", fields: [
    en("window", "窗函数", WINDOWS, {default: "hamming"}),
    int("segmentLength", "段长", {unit: "样本", description: "留空按产品默认自动分段"}),
    num("overlapRatio", "重叠率", {default: 0.5}),
    int("nfft", "变换长度", {description: "留空为 max(256, 段长向上取 2 的幂)"}),
    en("detrend", "去趋势", [{value: "none", label: "无"}, {value: "constant", label: "去均值"}, {value: "linear", label: "线性"}], {default: "constant"}),
  ]}),
  tool({id: "spectral.frf", name: "频率响应 FRF", category: "spectral", group: "频率响应", description: "幅频、相频与相干", two: true, chart: "spectrum", domain: "frequency", fields: [
    en("estimator", "估计器", [{value: "H1", label: "H1"}, {value: "H2", label: "H2"}], {default: "H1"}),
    en("window", "窗函数", WINDOWS, {default: "hamming"}),
    int("segmentLength", "段长", {unit: "样本", description: "留空按产品默认自动分段"}),
    num("overlapRatio", "重叠率", {default: 0.5}),
    int("nfft", "变换长度", {description: "留空为 max(256, 段长向上取 2 的幂)"}),
    en("detrend", "去趋势", [{value: "none", label: "无"}, {value: "constant", label: "去均值"}, {value: "linear", label: "线性"}], {default: "constant"}),
  ]}),
  tool({id: "spectral.coherence", name: "相干函数", category: "spectral", group: "频率响应", description: "频带内线性相关程度", two: true, chart: "spectrum", domain: "frequency", fields: [
    en("window", "窗函数", WINDOWS, {default: "hamming"}),
    int("segmentLength", "段长", {unit: "样本", description: "留空按产品默认自动分段"}),
    num("overlapRatio", "重叠率", {default: 0.5}),
    int("nfft", "变换长度", {description: "留空为 max(256, 段长向上取 2 的幂)"}),
    en("detrend", "去趋势", [{value: "none", label: "无"}, {value: "constant", label: "去均值"}, {value: "linear", label: "线性"}], {default: "constant"}),
  ]}),

  tool({id: "signal.filter", name: "数字滤波器", category: "signal", group: "滤波", description: "低通、高通、带通与带阻", derived: true, fields: [
    en("response", "响应类型", [
      {value: "lowpass", label: "低通"}, {value: "highpass", label: "高通"},
      {value: "bandpass", label: "带通"}, {value: "bandstop", label: "带阻"},
    ], {default: "lowpass"}),
    en("designFamily", "设计方法", [
      {value: "butterworth", label: "巴特沃斯"}, {value: "chebyshev1", label: "切比雪夫 I"},
      {value: "chebyshev2", label: "切比雪夫 II"}, {value: "elliptic", label: "椭圆"},
      {value: "window", label: "窗函数 FIR"},
    ], {default: "butterworth"}),
    int("order", "阶数", {default: 4, min: 1, max: 512, description: "IIR 为 1–12。FIR 抽头数=阶数+1，高通和带阻要用偶数阶"}),
    num("cutoffHz", "截止频率", {default: 50, unit: "Hz", required: true, when: {field: "response", oneOf: ["lowpass", "highpass"]}}),
    num("cutoffLowHz", "低频截止", {unit: "Hz", required: true, when: {field: "response", oneOf: ["bandpass", "bandstop"]}}),
    num("cutoffHighHz", "高频截止", {unit: "Hz", required: true, when: {field: "response", oneOf: ["bandpass", "bandstop"]}}),
    num("passbandRippleDb", "通带纹波", {default: 1, unit: "dB", when: {field: "designFamily", oneOf: ["chebyshev1", "elliptic"]}}),
    num("stopbandAttenuationDb", "阻带衰减", {default: 40, unit: "dB", when: {field: "designFamily", oneOf: ["chebyshev2", "elliptic"]}}),
    en("window", "窗函数", FIR_WINDOWS, {default: "hamming", when: {field: "designFamily", equals: "window"}}),
    num("beta", "Kaiser β", {default: 5, when: {field: "designFamily", equals: "window", also: {field: "window", equals: "kaiser"}}}),
    en("application", "相位", [{value: "causal", label: "因果"}, {value: "zeroPhase", label: "零相位"}], {default: "causal"}),
    text("outputName", "输出名称"),
  ]}),
  tool({id: "signal.notch", name: "陷波与峰值", category: "signal", group: "滤波", description: "窄带抑制或提升", derived: true, fields: [
    en("mode", "模式", [{value: "notch", label: "陷波"}, {value: "peak", label: "峰值"}], {default: "notch"}),
    num("centerFrequencyHz", "中心频率", {default: 50, unit: "Hz", required: true}),
    num("bandwidthHz", "3 dB 带宽", {unit: "Hz", description: "留空则为中心频率的 1/20"}),
    en("application", "相位", [{value: "causal", label: "因果"}, {value: "zeroPhase", label: "零相位"}], {default: "causal"}),
  ]}),
  tool({id: "signal.smooth", name: "平滑", category: "signal", group: "整形", description: "移动均值、中值或 Savitzky–Golay", derived: true, fields: [
    en("method", "方法", [{value: "movingMean", label: "移动均值"}, {value: "movingMedian", label: "移动中值"}, {value: "savgol", label: "Savitzky–Golay"}], {default: "movingMean"}),
    int("windowLengthSamples", "窗长", {default: 11, description: "Savitzky–Golay 需要奇数窗"}),
    int("polynomialOrder", "多项式阶", {default: 3, when: {field: "method", equals: "savgol"}}),
  ]}),
  tool({id: "signal.detrend", name: "去趋势", category: "signal", group: "整形", description: "去掉常数、直线或多项式趋势", derived: true, fields: [
    en("method", "方法", [{value: "constant", label: "去均值"}, {value: "linear", label: "线性"}, {value: "polynomial", label: "多项式"}], {default: "linear"}),
    int("polynomialOrder", "多项式阶", {default: 2, when: {field: "method", equals: "polynomial"}}),
  ]}),
  tool({id: "signal.denoise", name: "小波去噪", category: "signal", group: "整形", description: "db4 小波软/硬阈值", derived: true, fields: [
    en("thresholdMode", "阈值", [{value: "soft", label: "软阈值"}, {value: "hard", label: "硬阈值"}], {default: "soft"}),
  ]}),
  tool({id: "signal.resample", name: "重采样", category: "signal", group: "整形", description: "抗混叠后改变采样率", derived: true, fields: [
    num("targetSampleRateHz", "目标采样率", {default: 100, unit: "Hz", required: true}),
    int("filterOrder", "抗混叠阶数", {default: 8}),
  ]}),
  tool({id: "signal.interpolate", name: "插值", category: "signal", group: "整形", description: "填补缺失或换到新时间栅格", derived: true, fields: [
    en("method", "方法", [{value: "linear", label: "线性"}, {value: "nearest", label: "最近邻"}, {value: "pchip", label: "PCHIP"}, {value: "spline", label: "样条"}], {default: "linear"}),
    en("targetMode", "目标", [{value: "fillMissing", label: "填补缺失"}, {value: "newRate", label: "新采样率"}], {default: "fillMissing"}),
    num("targetSampleRateHz", "目标采样率", {unit: "Hz", when: {field: "targetMode", equals: "newRate"}}),
  ]}),
  tool({id: "signal.derivative", name: "微分", category: "signal", group: "运算", description: "中心差分，一阶或二阶", derived: true, fields: [
    int("order", "阶数", {default: 1, min: 1, max: 2}),
    en("boundary", "边界", [{value: "invalid", label: "标为无效"}, {value: "oneSided", label: "单侧"}], {default: "invalid"}),
  ]}),
  tool({id: "signal.integrate", name: "积分", category: "signal", group: "运算", description: "累积梯形积分", derived: true, fields: [
    en("mode", "方式", [{value: "cumulative", label: "累积"}, {value: "definite", label: "定积分"}], {default: "cumulative"}),
    num("initialValue", "初值", {default: 0}),
    flag("removeBias", "去除偏置", false),
    num("biasStart", "偏置起点", {unit: "s", required: true, when: {field: "removeBias", equals: true}}),
    num("biasEnd", "偏置终点", {unit: "s", required: true, when: {field: "removeBias", equals: true}}),
  ]}),
  tool({id: "signal.align", name: "信号对齐", category: "signal", group: "运算", description: "按互相关滞后对齐第二路", two: true, derived: true, fields: [
    num("maxLagSeconds", "最大搜索延迟", {unit: "s", description: "留空则使用全部滞后"}),
    flag("removeMean", "去除均值", true),
  ]}),

  tool({id: "timefreq.stft", name: "短时傅里叶 STFT", category: "timefreq", group: "时频分布", description: "时变频率与功率", chart: "heatmap", fields: [
    int("windowLength", "窗长", {default: 128}),
    num("overlapRatio", "重叠率", {default: 0.75}),
    int("nfft", "变换长度", {default: 128}),
    en("window", "窗函数", WINDOWS, {default: "hann"}),
  ]}),
  tool({id: "timefreq.cwt", name: "连续小波 CWT", category: "timefreq", group: "时频分布", description: "Morse 小波时频能量", chart: "heatmap", fields: [
    num("gamma", "γ", {default: 3}),
    num("timeBandwidth", "时间带宽积", {default: 60}),
    int("voicesPerOctave", "每倍频程声部", {default: 10}),
    num("frequencyMinHz", "最低频率", {unit: "Hz", description: "留空为采样率的 1/100"}),
    num("frequencyMaxHz", "最高频率", {unit: "Hz", description: "留空为 0.9 倍奈奎斯特"}),
  ]}),
  tool({id: "timefreq.wvd", name: "维格纳分布", category: "timefreq", group: "时频分布", description: "未平滑的伪 Wigner-Ville，含交叉项", chart: "heatmap"}),
  tool({id: "timefreq.kurtosis", name: "谱峭度", category: "timefreq", group: "瞬态", description: "查找冲击所在频带", chart: "heatmap", fields: [
    int("windowLength", "窗长", {default: 256}),
    num("overlapRatio", "重叠率", {default: 0.5}),
  ]}),
  tool({id: "timefreq.instant", name: "瞬时频率", category: "timefreq", group: "瞬态", description: "希尔伯特瞬时频率", chart: "waveform", fields: [
    flag("bandpassEnabled", "先做带通", false),
    num("lowCutHz", "低频截止", {unit: "Hz", required: true, when: {field: "bandpassEnabled", equals: true}}),
    num("highCutHz", "高频截止", {unit: "Hz", required: true, when: {field: "bandpassEnabled", equals: true}}),
    int("filterOrder", "带通阶数", {default: 4, when: {field: "bandpassEnabled", equals: true}}),
    num("amplitudeFloorRatio", "幅值下限比", {default: 0.01, description: "低于峰值包络这个比例的点标为无效"}),
  ]}),

  tool({id: "relate.auto", name: "自相关", category: "compare", group: "相关", description: "信号与自身的滞后相关", chart: "waveform", fields: [
    int("maxLagSamples", "最大滞后", {default: 60, unit: "样本"}),
    en("normalization", "归一化", [{value: "coeff", label: "系数"}, {value: "biased", label: "有偏"}, {value: "unbiased", label: "无偏"}, {value: "none", label: "不归一"}], {default: "coeff"}),
    flag("removeMean", "去除均值", true),
  ]}),
  tool({id: "relate.cross", name: "互相关", category: "compare", group: "相关", description: "两路信号的滞后相关", two: true, chart: "waveform", fields: [
    int("maxLagSamples", "最大滞后", {default: 60, unit: "样本"}),
    en("normalization", "归一化", [{value: "coeff", label: "系数"}, {value: "biased", label: "有偏"}, {value: "unbiased", label: "无偏"}, {value: "none", label: "不归一"}], {default: "coeff"}),
    flag("removeMean", "去除均值", true),
  ]}),
  tool({id: "relate.delay", name: "时延估计", category: "compare", group: "相关", description: "互相关峰值对应的时间差", two: true, fields: [
    num("maxLagSeconds", "最大时延", {unit: "s", description: "留空为记录长度的 10%"}),
    flag("removeMean", "去除均值", true),
  ]}),
  tool({id: "relate.similarity", name: "相似度", category: "compare", group: "误差", description: "MAE、RMSE 与皮尔逊相关", two: true, fields: [
    flag("removeMean", "去除均值", false),
  ]}),

  tool({id: "system.validate", name: "模型验证", category: "system", group: "验证", description: "离散传递函数仿真与拟合度", fields: [
    text("numerator", "分子系数", {default: "1", description: "逗号分隔，从高次到常数"}),
    text("denominator", "分母系数", {default: "1, -0.5", description: "逗号分隔"}),
    en("mode", "方式", [{value: "simulation", label: "仿真"}, {value: "oneStepPrediction", label: "一步预测"}], {default: "simulation"}),
  ]}),
  tool({id: "system.tf", name: "传递函数辨识", category: "system", group: "辨识", description: "规划中，本轮不运行", planned: true}),
  tool({id: "system.ss", name: "状态空间辨识", category: "system", group: "辨识", description: "规划中，本轮不运行", planned: true}),
  tool({id: "system.poly", name: "多项式模型辨识", category: "system", group: "辨识", description: "规划中，本轮不运行", planned: true}),
  tool({id: "system.stability", name: "控制系统稳定性", category: "system", group: "稳定性", description: "规划中，本轮不运行", planned: true}),

  tool({id: "mech.envelope", name: "包络谱", category: "mechanical", group: "轴承与包络", description: "带通后的希尔伯特包络谱", chart: "spectrum", domain: "frequency", fields: [
    num("lowCutHz", "低频截止", {default: 50, unit: "Hz", required: true}),
    num("highCutHz", "高频截止", {default: 200, unit: "Hz", required: true}),
    int("filterOrder", "阶数", {default: 4}),
    flag("removeEnvelopeMean", "包络去均值", true),
  ]}),
  tool({id: "mech.rpm", name: "转速脉冲", category: "mechanical", group: "转速", description: "从脉冲沿提取转速", fields: [
    int("pulsesPerRevolution", "每转脉冲", {default: 1, min: 1}),
    en("edge", "沿", [{value: "rising", label: "上升沿"}, {value: "falling", label: "下降沿"}], {default: "rising"}),
    en("thresholdMode", "阈值", [{value: "auto", label: "自动"}, {value: "manual", label: "手动"}], {default: "auto"}),
    num("threshold", "手动阈值", {required: true, when: {field: "thresholdMode", equals: "manual"}}),
    num("outlierFactor", "异常脉冲倍数", {default: 3, description: "相对中位绝对偏差"}),
  ]}),
  tool({id: "mech.tsa", name: "同步平均", category: "mechanical", group: "转速", description: "按转速脉冲对齐后平均", two: true, chart: "waveform", fields: [
    int("samplesPerRevolution", "每转样本", {default: 256}),
    int("pulsesPerRevolution", "每转脉冲", {default: 1}),
  ]}),
  tool({id: "mech.order", name: "阶次跟踪", category: "mechanical", group: "阶次与寿命", description: "规划中，本轮不运行", planned: true}),
  tool({id: "mech.modal", name: "模态分析", category: "mechanical", group: "阶次与寿命", description: "规划中，本轮不运行", planned: true}),
  tool({id: "mech.rainflow", name: "雨流计数", category: "mechanical", group: "阶次与寿命", description: "规划中，本轮不运行", planned: true}),

  tool({id: "stats.histogram", name: "直方图", category: "statistics", group: "分布", description: "自动或指定分箱", fields: [
    en("binMode", "分箱", [
      {value: "auto", label: "自动"},
      {value: "count", label: "指定数量"},
      {value: "edges", label: "指定边界"},
    ], {default: "auto"}),
    int("binCount", "箱数", {default: 10, when: {field: "binMode", equals: "count"}}),
    text("edges", "边界", {description: "逗号分隔，例如 0,2,4", when: {field: "binMode", equals: "edges"}}),
  ]}),
  tool({id: "stats.features", name: "时域特征", category: "statistics", group: "分布", description: "峰值因数、偏度与峰度", fields: [
    en("varianceMode", "方差", [{value: "sample", label: "样本"}, {value: "population", label: "总体"}], {default: "sample"}),
    en("kurtosisMode", "峰度", [{value: "pearson", label: "Pearson"}, {value: "excess", label: "超额"}], {default: "pearson"}),
  ]}),
  tool({id: "stats.changepoint", name: "变点检测", category: "statistics", group: "趋势", description: "均值、均方根、标准差或线性趋势跳变", fields: [
    en("statistic", "统计量", [
      {value: "mean", label: "均值"}, {value: "rms", label: "均方根"},
      {value: "std", label: "标准差"}, {value: "linear", label: "线性趋势"},
    ], {default: "mean"}),
    int("maxNumChanges", "最多变点", {default: 1, description: "与最小改善量互斥", when: {field: "minThreshold", empty: true}}),
    num("minThreshold", "最小改善量", {description: "每增加一个变点所需的最小总代价下降。填写后按阈值停止，不再提交最多变点"}),
    int("minDistanceSamples", "最小间隔", {default: 2, unit: "样本"}),
  ]}),
  tool({id: "stats.trend", name: "趋势窗", category: "statistics", group: "趋势", description: "滑动 RMS 与峰峰值", chart: "waveform", fields: [
    int("windowLengthSamples", "窗长", {default: 1024, unit: "样本"}),
    int("hopSamples", "步长", {default: 512, unit: "样本"}),
  ]}),

  tool({id: "math.expression", name: "公式计算", category: "math", group: "运算", description: "用 x1、x2 写白名单公式", derived: true, fields: [
    text("expression", "公式", {default: "x1", required: true}),
    text("outputName", "输出名称", {default: "formula"}),
  ]}),
  tool({id: "math.combine", name: "通道合成", category: "math", group: "运算", description: "求和、差分或矢量模", derived: true, fields: [
    en("operation", "运算", [
      {value: "sum", label: "求和"}, {value: "mean", label: "平均"}, {value: "difference", label: "差分"},
      {value: "vectorMagnitude", label: "矢量模"}, {value: "weightedSum", label: "加权和"},
    ], {default: "sum"}),
    text("weights", "权重", {description: "逗号分隔"}),
  ]}),
  tool({id: "math.units", name: "单位换算", category: "math", group: "换算", description: "常见工程单位或自定义比例", derived: true, fields: [
    text("sourceUnit", "源单位"),
    text("targetUnit", "目标单位"),
    num("scale", "比例"),
    num("offset", "偏移", {default: 0}),
  ]}),
  tool({id: "math.window", name: "时间窗", category: "math", group: "换算", description: "截取区间并计算均值或 RMS", fields: [
    en("operation", "运算", [{value: "slice", label: "截取"}, {value: "mean", label: "均值"}, {value: "rms", label: "均方根"}], {default: "mean"}),
    num("startTime", "起点", {default: 0, unit: "s"}),
    num("endTime", "终点", {default: 1, unit: "s"}),
  ]}),
];
