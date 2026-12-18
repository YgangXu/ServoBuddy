import {useState} from "react";
import {readWindow} from "@/features/monitor/sampleWindow";
import type {DisplayFrame} from "@/services/api/samples";
import {timeBaseFromFrame} from "@/features/analysis/statSamples";
import {samplesToPlotCsv} from "./plotCsv";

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
  channels: readonly {name: string; id: string}[];
  streaming: boolean;
}

export function PlotExport({name, frame, channels, streaming}: Props) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportStoppedPlot = async () => {
    setExporting(true);
    setExportError("");
    try {
      const meta = frame;
      if (!meta) throw new Error("图里还没有样本");
      const count = meta.last_sample_index - meta.first_sample_index + 1;
      if (count < 1) throw new Error("图里还没有样本");
      if (channels.length === 0) throw new Error("图上没有序列");
      const bytes = await readWindow(meta.first_sample_index, count, channels.map(item => item.id));
      const csv = samplesToPlotCsv(bytes, channels, meta.first_sample_index, timeBaseFromFrame(meta));
      downloadText(`${name}.csv`, csv);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  };
  return <>
    <button
      type="button"
      disabled={streaming || exporting || frame == null}
      title={streaming ? "采集停止后再导出" : "导出当前图的样本，不改 Dataset"}
      onClick={() => { void exportStoppedPlot(); }}
    >
      Export plot to *.csv
    </button>
    {exportError ? <p className="mcu-missing">{exportError}</p> : null}
  </>;
}
