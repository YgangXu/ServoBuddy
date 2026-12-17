import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";
import type {PanelSpec} from "./ChartWorkspace";
import type {Measurement} from "./MeasuredPlot";

type Artifact = Record<string, unknown>;
type Source = {channel_id: string; channel_name?: string; unit?: string; first: number; count: number};
type Preview = {frame: DisplayFrame; channels: WaveformSeries[]};

export function measuredPanel(raw: Artifact, mode: Measurement["mode"]): PanelSpec {
  const sources = raw.sources as Source[];
  const label = (source: Source) => (source.channel_name || source.channel_id) + (source.unit ? " (" + source.unit + ")" : "");
  const axes: Measurement["axes"] = mode === "scatter"
    ? [label(sources[0]), label(sources[1])]
    : mode === "nyquist" ? ["实部", "虚部"] : ["频率 (Hz)", ""];
  const metrics = raw.metrics as Record<string, number>;
  return {
    id: mode,
    title: mode === "scatter" ? "散点图" : mode === "nyquist" ? "Nyquist 图（正频率）" : "Bode 幅频 / 相频",
    kind: "measurement",
    data: {mode, axes, spacing: metrics.frequency_resolution_hz, rows: raw.bins as number[][]},
  };
}

export function previewPanel(raw: Artifact, index = 0): PanelSpec | undefined {
  const preview = (raw.previews as Preview[] | undefined)?.[index];
  if (!preview?.channels?.length) return;
  const source = index === 1 && raw.tool === "transform"
    ? (raw.metrics as {derived?: Source}).derived
    : (raw.sources as Source[])[index];
  const name = (source?.channel_name || source?.channel_id || "派生信号") + (source?.unit ? " (" + source.unit + ")" : "");
  return {
    id: index ? "comparison" : "time",
    kind: "waveform",
    title: (index ? "对照 · " : "时域 · ") + name,
    frame: preview.frame,
    series: preview.channels.map(channel => ({...channel, color: index ? "#d36918" : "#097fe2", name})),
  };
}
