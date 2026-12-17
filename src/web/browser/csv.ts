/** CSV table used by the in-browser import path. */

export interface CsvTable {
  delimiter: string;
  headers: string[] | null;
  rows: string[][];
  grid: string[][];
  headerRow: number | null;
  dataStart: number;
}

const TIME_NAMES = /^(t|time|times|timestamp|sec|seconds|时间|时间戳|时刻)$/i;
const TIME_SUFFIX = /^(t|time|timestamp|时间|时间戳)[_\s]?(ms|us|μs|µs|ns)$/i;
const INDEX_NAMES = /^(n|idx|index|sample|samples|序号|索引|行号)$/i;

export function parseCsv(text: string): CsvTable {
  const cleaned = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!cleaned) {
    return {delimiter: ",", headers: null, rows: [], grid: [], headerRow: null, dataStart: 0};
  }
  const lines = cleaned.split("\n").filter(line => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith("#");
  });
  const delimiter = detectDelimiter(lines[0] || "");
  const grid = lines.map(line => splitLine(line, delimiter));
  return finishTable(delimiter, grid);
}

export function tableFromGrid(grid: string[][], delimiter = ","): CsvTable {
  return finishTable(delimiter, grid.map(row => row.map(cell => String(cell ?? "").trim())));
}

export function finishTable(delimiter: string, grid: string[][]): CsvTable {
  const region = suggestRegion(grid);
  const headers = region.headerRow === null
    ? null
    : (grid[region.headerRow] || []).map(cell => cell.trim()).filter((cell, index, all) =>
      index < trimTrailing(all));
  return {
    delimiter,
    headers,
    rows: grid.slice(region.dataStart),
    grid,
    headerRow: region.headerRow,
    dataStart: region.dataStart,
  };
}

function trimTrailing(row: string[]): number {
  let end = row.length;
  while (end > 0 && !row[end - 1].trim()) end -= 1;
  return end || row.length;
}

export function suggestRegion(grid: string[][]): {headerRow: number | null; dataStart: number} {
  const limit = Math.min(grid.length, 40);
  for (let index = 0; index < limit; index += 1) {
    if (!mostlyNumeric(grid[index] || [])) continue;
    if (index === 0) return {headerRow: null, dataStart: 0};
    return {headerRow: index - 1, dataStart: index};
  }
  if (grid.length > 1) return {headerRow: 0, dataStart: 1};
  return {headerRow: null, dataStart: 0};
}

export function layoutTable(table: CsvTable, mapping: Record<string, unknown>): CsvTable {
  const orientation = String(mapping.orientation || "columns");
  let grid = table.grid.map(row => [...row]);
  if (orientation === "rows") {
    const width = Math.max(0, ...grid.map(row => row.length), 0);
    grid = width && grid.length
      ? Array.from({length: width}, (_, column) => grid.map(row => row[column] ?? ""))
      : [];
  }
  const headerRaw = mapping.header_row;
  const startRaw = mapping.data_start_row;
  if (headerRaw === undefined && startRaw === undefined && orientation === "columns") return table;
  const headerRow = headerRaw === null || headerRaw === "" ? null : Number(headerRaw);
  const dataStart = startRaw === null || startRaw === undefined || startRaw === ""
    ? (headerRow === null ? 0 : headerRow + 1)
    : Number(startRaw);
  const headerCells = headerRow === null ? null : (grid[headerRow] || []).map(cell => cell.trim());
  return {
    delimiter: table.delimiter,
    headers: headerCells,
    rows: grid.slice(Math.max(0, dataStart)),
    grid,
    headerRow,
    dataStart,
  };
}

export function splitNameUnit(cell: string): {name: string; unit: string} {
  const text = cell.trim();
  const paren = text.match(/^(.*?)\s*[\(（]([^)）]+)[\)）]\s*$/);
  if (paren && paren[1].trim()) {
    return {name: paren[1].trim(), unit: aliasTimeUnit(paren[2]) || paren[2].trim() || "1"};
  }
  if (TIME_SUFFIX.test(text) || text.toLowerCase().startsWith("t_")) {
    const suffix = text.match(/^(.*?)(?:_|\s)?(ms|us|μs|µs|ns)$/i);
    if (suffix?.[1].trim()) {
      return {name: suffix[1].trim(), unit: aliasTimeUnit(suffix[2]) || "1"};
    }
  }
  return {name: text, unit: "1"};
}

export function aliasTimeUnit(token: string): string | null {
  const key = token.trim().toLowerCase().replaceAll("μ", "u").replaceAll("µ", "u");
  if (key === "s" || key === "秒") return "s";
  if (key === "ms" || key === "毫秒") return "ms";
  if (key === "us" || key === "微秒") return "us";
  if (key === "ns" || key === "纳秒") return "ns";
  return null;
}

export function isTimeName(name: string): boolean {
  const base = splitNameUnit(name).name.trim();
  return TIME_NAMES.test(base) || TIME_SUFFIX.test(base) || TIME_SUFFIX.test(name.trim());
}

export function isIndexName(name: string): boolean {
  return INDEX_NAMES.test(splitNameUnit(name).name.trim());
}

export function timeColumnIndex(headers: string[] | null, width: number): number {
  if (headers) {
    const found = headers.findIndex(name => isTimeName(name));
    if (found >= 0) return found;
  }
  return width > 1 ? 0 : 0;
}

export function isNumeric(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  return Number.isFinite(Number(text));
}

function mostlyNumeric(row: string[]): boolean {
  const cells = row.map(cell => cell.trim()).filter(Boolean);
  if (!cells.length) return false;
  const numeric = cells.filter(isNumeric).length;
  return numeric >= Math.max(1, Math.floor((cells.length * 3) / 5));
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
