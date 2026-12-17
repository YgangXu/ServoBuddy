/** CSV table used by the in-browser import path. */

export interface CsvTable {
  delimiter: string;
  headers: string[] | null;
  rows: string[][];
}

const TIME_NAMES = /^(t|time|times|timestamp|时间|采样时间)$/i;

export function parseCsv(text: string): CsvTable {
  const cleaned = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!cleaned) return {delimiter: ",", headers: null, rows: []};
  const lines = cleaned.split("\n").filter(line => line.trim().length > 0);
  const delimiter = detectDelimiter(lines[0]);
  const table = lines.map(line => splitLine(line, delimiter));
  const headerCells = table[0] || [];
  const header = headerCells.some(cell => cell.trim() !== "" && !isNumeric(cell));
  return {
    delimiter,
    headers: header ? headerCells.map(cell => cell.trim()) : null,
    rows: header ? table.slice(1) : table,
  };
}

export function timeColumnIndex(headers: string[] | null, width: number): number {
  if (headers) {
    const found = headers.findIndex(name => TIME_NAMES.test(name.trim()));
    if (found >= 0) return found;
  }
  return width > 1 ? 0 : 0;
}

export function isNumeric(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  return Number.isFinite(Number(text));
}

function detectDelimiter(line: string): string {
  const counts = [",", "\t", ";", "|"].map(delimiter => ({
    delimiter,
    count: splitLine(line, delimiter).length,
  }));
  counts.sort((left, right) => right.count - left.count);
  return counts[0].count > 1 ? counts[0].delimiter : ",";
}

function splitLine(line: string, delimiter: string): string[] {
  return line.split(delimiter).map(cell => cell.trim());
}
