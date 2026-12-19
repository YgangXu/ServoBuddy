import {useState} from "react";
import {readWindow} from "@/features/monitor/sampleWindow";
import type {DisplayFrame} from "@/services/api/samples";
import {timeBaseFromFrame} from "@/features/analysis/statSamples";
import {indexSeconds} from "./useMeasurement";
import {plotCsv, samplesToPlotCsv} from "./plotCsv";
import {transformColumns, type SampleView} from "./postprocess";

function downloadText(filename: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], {type: "text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

interface Props {
  name: string;
  frame: DisplayFrame | null;
  channels: readonly {name: string; id: string; sourceId?: string}[];
  streaming: boolean;
  captured?: ReadonlyMap<string, number[]>;
  views?: readonly SampleView[];
}

export function PlotExport({name, frame, channels, streaming, captured, views}: Props) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportStoppedPlot = async () => {
    setExporting(true);
    setExportError("");
    try {
      const meta = frame;
      if (!meta) throw new Error("The plot has no samples yet");
      const count = meta.last_sample_index - meta.first_sample_index + 1;
      if (count < 1) throw new Error("The plot has no samples yet");
      if (channels.length === 0) throw new Error("The plot has no series");
      if (captured) {
        const time = Array.from({length:count}, (_,i) => indexSeconds(meta, meta.first_sample_index + i));
        const series = channels.map(c => ({name:c.name, values:captured.get(c.id) || []}));
        if (series.some(s => s.values.length !== count)) throw new Error("The captured window does not contain the current channels");
        downloadText(name + ".csv", plotCsv(time, series));
        return;
      }
      const ids = [...new Set(channels.map(item=>item.sourceId ?? item.id))];
      const bytes = await readWindow(meta.first_sample_index, count, ids);
      if (!views) {
        downloadText(`${name}.csv`, samplesToPlotCsv(
          bytes, channels, meta.first_sample_index, timeBaseFromFrame(meta), ids, meta.sample_times_ns,
        ));
        return;
      }
      const raw = new Map(channels.map(channel => [channel.id, [] as number[]]));
      const stride = 5 * ids.length;
      const view = new DataView(bytes);
      const time: number[] = [];
      for (let row = 0; row < bytes.byteLength / stride; row++) {
        const values = channels.map(channel => {
          const source = ids.indexOf(channel.sourceId ?? channel.id);
          const offset = row * stride + source * 5;
          return {missing: view.getUint8(offset + 4) === 1, value: view.getFloat32(offset, true)};
        });
        if (values.some(item => item.missing)) continue;
        time.push(indexSeconds(meta, meta.first_sample_index + row));
        channels.forEach((channel, index) => raw.get(channel.id)!.push(values[index].value));
      }
      const transformed = transformColumns(views, raw);
      downloadText(`${name}.csv`, plotCsv(time, channels.map(channel => ({name: channel.name, values: transformed.get(channel.id) || []}))));
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  };
  return <>
    <button
      type="button"
      disabled={exporting || frame == null}
      title="Export the current plot samples without changing the Dataset"
      onClick={() => { void exportStoppedPlot(); }}
    >
      Export plot to *.csv
    </button>
    {exportError ? <p className="mcu-missing">{exportError}</p> : null}
  </>;
}
