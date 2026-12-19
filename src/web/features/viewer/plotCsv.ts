/**
 * MCUViewer 1.1.0 PlotsTree::drawExportPlotToCSVButton.
 * The time buffer is a ring. Rows are written from getOffset() and wrap,
 * so the file is oldest-first. Columns follow std::map order (name sort).
 * Numbers use iostream's default format: precision 6, defaultfloat.
 * A missing display-history slot (quality 1) is not a buffer sample.
 */

const SAMPLE_STRIDE = 5;

export function ringIndex(size: number, offset: number, step: number): number {
  return offset + step < size ? offset + step : step - (size - offset);
}

/** libstdc++ `operator<<(double)` with the default precision. */
export function formatCppDouble(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (value === Infinity) return "inf";
  if (value === -Infinity) return "-inf";
  if (Object.is(value, -0)) return "-0";
  const negative = value < 0;
  const rounded = Number(Math.abs(value).toPrecision(6));
  if (rounded === 0) return negative ? "-0" : "0";
  const exponent = Math.floor(Math.log10(rounded) + 1e-12);
  const body = exponent < -4 || exponent >= 6
    ? `${trimFixed(rounded / 10 ** exponent, 5)}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`
    : trimFixed(rounded, Math.max(0, 5 - exponent));
  return negative ? `-${body}` : body;
}

function trimFixed(value: number, decimals: number): string {
  const text = value.toFixed(decimals);
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

export function plotCsv(
  time: readonly number[],
  series: readonly {name: string; values: readonly number[]}[],
  offset = time.length,
): string {
  const ordered = [...series].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  let csv = "time [s],";
  for (const column of ordered) csv += `${column.name},`;
  csv += "\n";
  for (let step = 0; step < time.length; step++) {
    const index = ringIndex(time.length, offset, step);
    csv += `${formatCppDouble(time[index])},`;
    for (const column of ordered) csv += `${formatCppDouble(column.values[index])},`;
    csv += "\n";
  }
  return csv;
}

export function samplesToPlotCsv(
  buffer: ArrayBuffer,
  channels: readonly {name: string; id?:string; sourceId?:string}[],
  first: number,
  timeBase: {t0_ns: number; period_ns: number},
  sourceIds?: readonly string[],
  sampleTimes?: Array<number | null>,
): string {
  const width = sourceIds?.length ?? channels.length;
  const indexes=channels.map((channel,i)=>sourceIds ? sourceIds.indexOf(channel.sourceId ?? channel.id ?? "") : i);
  if (indexes.includes(-1)) throw new Error("Export channels do not match the samples");
  if (width === 0) return plotCsv([], []);
  const stride = SAMPLE_STRIDE * width;
  if (buffer.byteLength % stride !== 0) throw new Error("Sample length does not match the requested range");
  const view = new DataView(buffer);
  const time: number[] = [];
  const columns = channels.map(channel => ({name: channel.name, values: [] as number[]}));
  const rows = buffer.byteLength / stride;
  for (let row = 0; row < rows; row++) {
    const values: number[] = [];
    let present = true;
    for (let column = 0; column < width; column++) {
      const offset = row * stride + column * SAMPLE_STRIDE;
      if (view.getUint8(offset + 4) === 1) present = false;
      values.push(view.getFloat32(offset, true));
    }
    if (!present) continue;
    const stamp = sampleTimes?.[row];
    time.push(stamp != null ? stamp / 1e9 : (timeBase.t0_ns + (first + row) * timeBase.period_ns) / 1e9);
    indexes.forEach((source, column) => columns[column].values.push(values[source]));
  }
  return plotCsv(time, columns);
}
