/** Modal import wizard: CSV / TXT / Excel / MAT, with row and time mapping. */

import {useMemo, useState} from "react";
import {parseCsv} from "@/browser/csv";
import {readArtifactContent} from "@/services/api/datasets";
import {
  commitImportSource,
  previewImportSource,
  probeImportSource,
  registerImportSource,
  validateImportSource,
  type ImportChannelMapping,
  type ImportColumn,
  type ImportMapping,
  type ImportProbe,
  type ImportSource,
  type ImportValidateReport,
} from "@/services/api/imports";

interface ChannelDraft {
  column: number;
  name: string;
  unit: string;
  include: boolean;
}

interface Props {
  open: boolean;
  projectId?: string;
  onClose: () => void;
  onImported: (datasetId: string, message: string) => void;
  onMessage: (message: string) => void;
}

export function ImportWizard({open, projectId, onClose, onImported, onMessage}: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [fileMode, setFileMode] = useState<"separate" | "append">("separate");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<ImportSource | null>(null);
  const [probe, setProbe] = useState<ImportProbe | null>(null);
  const [mappingBase, setMappingBase] = useState<ImportMapping | null>(null);
  const [columns, setColumns] = useState<ImportColumn[]>([]);
  const [headerRow, setHeaderRow] = useState("");
  const [dataStart, setDataStart] = useState("");
  const [orientation, setOrientation] = useState<"columns" | "rows">("columns");
  const [timeColumn, setTimeColumn] = useState(0);
  const [timeUnit, setTimeUnit] = useState("s");
  const [autoDeclaredRate, setAutoDeclaredRate] = useState(true);
  const [sampleRateHz, setSampleRateHz] = useState("");
  const [suggestedRateHz, setSuggestedRateHz] = useState<number | null>(null);
  const [forceStrictColumn, setForceStrictColumn] = useState(false);
  const [channels, setChannels] = useState<ChannelDraft[]>([]);
  const [gridPreview, setGridPreview] = useState<unknown[][]>([]);
  const [previewRows, setPreviewRows] = useState<unknown[][]>([]);
  const [report, setReport] = useState("");
  const [validated, setValidated] = useState<ImportMapping | null>(null);
  const [okForDataset, setOkForDataset] = useState(false);
  const file = files[0] || null;

  const probeSummary = useMemo(() => {
    if (!file || !probe || !source) return "";
    const delimiter = probe.delimiter
      ? ` · 分隔符 "${probe.delimiter === "\t" ? "Tab" : probe.delimiter}"`
      : "";
    const sheet = probe.sheet_suggestion ? ` · 工作表 ${probe.sheet_suggestion}` : "";
    const extra = files.length > 1 ? ` · 共 ${files.length} 个文件` : "";
    return `${file.name} · ${probe.adapter_name} ${probe.adapter_version}${delimiter}${sheet}${extra}`
      + ` · SHA-256 ${source.content_sha256.slice(0, 12)}…`;
  }, [file, files.length, probe, source]);

  if (!open) return null;

  const resetCommit = () => {
    setValidated(null);
    setOkForDataset(false);
  };

  const applyColumns = (nextColumns: ImportColumn[], mapping: ImportMapping) => {
    setColumns(nextColumns);
    setChannels(nextColumns.map(column => {
      const mapped = mapping.channels.find(item => item.column === column.index);
      return {
        column: column.index,
        name: mapped?.name || column.channel_name || column.name,
        unit: mapped?.unit || (column.unit && column.unit !== "s" && column.unit !== "ms" ? column.unit : "1"),
        include: Boolean(mapped),
      };
    }));
  };

  const applyPreview = (preview: {
    mapping: ImportMapping;
    preview_rows?: unknown[][];
    grid_preview?: unknown[][];
    columns?: ImportColumn[];
  }, probed?: ImportProbe) => {
    const mapping = preview.mapping;
    setMappingBase(mapping);
    setHeaderRow(mapping.header_row === null || mapping.header_row === undefined ? "" : String(mapping.header_row));
    setDataStart(mapping.data_start_row === null || mapping.data_start_row === undefined ? "" : String(mapping.data_start_row));
    setOrientation(mapping.orientation === "rows" ? "rows" : "columns");
    setTimeColumn(mapping.time_column === null || mapping.time_column === undefined ? -1 : Number(mapping.time_column));
    setTimeUnit(String(mapping.time_unit || "s"));
    const nextColumns = preview.columns?.length
      ? preview.columns
      : (probed?.suggested_columns || []);
    applyColumns(nextColumns, mapping);
    setPreviewRows(preview.preview_rows || []);
    setGridPreview(preview.grid_preview || []);
  };

  const buildMapping = (): ImportMapping => {
    if (!mappingBase) throw new Error("请先上传并探测文件");
    const noTime = timeColumn < 0;
    const selected = channels
      .filter(channel => channel.include && (noTime || channel.column !== timeColumn))
      .map((channel): ImportChannelMapping => ({
        column: channel.column,
        name: channel.name.trim() || `col_${channel.column}`,
        unit: channel.unit.trim() || "1",
        source_unit: channel.unit.trim() || "1",
      }));
    if (!selected.length) throw new Error("至少选择一个数据通道");
    const mapping: ImportMapping = {
      ...mappingBase,
      header_row: headerRow.trim() === "" ? null : Number(headerRow),
      data_start_row: dataStart.trim() === "" ? null : Number(dataStart),
      orientation,
      time_column: noTime ? null : timeColumn,
      time_unit: timeUnit,
      channels: selected,
    };
    const explicitRate = Number(sampleRateHz);
    const hasExplicitRate = sampleRateHz.trim() !== "" && Number.isFinite(explicitRate) && explicitRate > 0;
    if (noTime) {
      if (!hasExplicitRate) throw new Error("没有时间列时必须填写采样率");
      mapping.time_axis_mode = "declared_rate";
      mapping.sample_rate_hz = explicitRate;
      mapping.auto_declared_rate = false;
    } else if (forceStrictColumn) {
      mapping.time_axis_mode = "column";
      mapping.auto_declared_rate = false;
      delete mapping.sample_rate_hz;
    } else if (hasExplicitRate) {
      mapping.time_axis_mode = "declared_rate";
      mapping.sample_rate_hz = explicitRate;
      mapping.auto_declared_rate = false;
    } else {
      mapping.time_axis_mode = "column";
      mapping.auto_declared_rate = autoDeclaredRate;
      delete mapping.sample_rate_hz;
    }
    delete mapping.redetect_region;
    return mapping;
  };

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      onMessage("");
      await operation();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      setReport(text);
      onMessage(text);
    } finally {
      setBusy(false);
    }
  };

  const applyValidateResult = (
    mapping: ImportMapping,
    result: ImportValidateReport,
  ): ImportMapping => {
    const override = result.mapping_override;
    const effective: ImportMapping = override
      ? {...mapping, ...override, auto_declared_rate: false}
      : mapping;
    setOkForDataset(Boolean(result.ok_for_dataset));
    setValidated(result.ok_for_dataset ? effective : null);
    const suggested = typeof result.suggested_sample_rate_hz === "number"
      && result.suggested_sample_rate_hz > 0
      ? Math.round(result.suggested_sample_rate_hz * 1000) / 1000
      : (typeof override?.sample_rate_hz === "number" ? override.sample_rate_hz : null);
    if (suggested != null) {
      setSuggestedRateHz(suggested);
      if (!sampleRateHz.trim()) setSampleRateHz(String(suggested));
    }
    if (override?.time_axis_mode === "declared_rate") {
      setAutoDeclaredRate(true);
      setForceStrictColumn(false);
    }
    const timebase = result.timebase || {};
    const warnings = Object.entries(result.channel_warnings || {})
      .flatMap(([name, list]) => list.map(item => `${name}: ${item}`));
    const qualityText = Object.entries(result.quality_counts || {}).map(([name, counts]) =>
      `${name} 有效 ${counts.VALID ?? 0} / 缺失 ${counts.MISSING ?? 0} / 解码错误 ${counts.DECODE_ERROR ?? 0}`);
    const reason = result.import_asset?.reason || timebase.reason || "时间轴不兼容";
    const reasonHint = reason === "non_monotonic"
      ? "时间列有重复或回退时间戳"
      : reason === "spacing_exceeds_tolerance"
        ? "时间间隔不均匀（仪器导出常见）"
        : reason;
    const rebuilt = timebase.source === "declared_rate" || Boolean(timebase.rebuilt_from) || Boolean(override);
    const marked = result.sampling === "non_uniform" || result.sampling === "non_uniform_marked" || Boolean(timebase.rebuilt_from);
    setReport([
      `${result.sample_count} 行 · 时间轴 ${timebase.kind || ""}`
        + `${timebase.period_ns ? ` · 周期 ${timebase.period_ns} ns` : ""}`,
      result.ok_for_dataset
        ? (rebuilt
          ? `可导入为数据集（已按 ${effective.sample_rate_hz ?? suggested ?? "?"} Hz 重建均匀时间轴）`
          : "可导入为数据集")
        : `不能生成数据集：${reasonHint}。可填写采样率 Hz 后再次校验，或取消“仅用时间列（严格）”。`,
      marked ? "非均匀采样已识别并标记" : "",
      ...qualityText,
      ...warnings,
    ].filter(Boolean).join(" · "));
    return effective;
  };

  const validateMapping = async (mapping: ImportMapping, sourceId = source?.source_id) => {
    if (!projectId || !sourceId) throw new Error("请先上传并探测文件");
    const mapped = await previewImportSource(projectId, sourceId, mapping);
    setPreviewRows(mapped.preview_rows || []);
    if (mapped.grid_preview?.length) setGridPreview(mapped.grid_preview);
    const result = await validateImportSource(projectId, sourceId, mapping);
    return applyValidateResult(mapping, result);
  };

  const uploadAndProbe = () => run(async () => {
    if (!projectId) throw new Error("未找到项目");
    if (!file) throw new Error("请先选择文件");
    const registered = await registerImportSource(projectId, file);
    const probed = await probeImportSource(projectId, registered.source_id);
    const preview = await previewImportSource(projectId, registered.source_id);
    setSource(registered);
    setProbe(probed.probe);
    setAutoDeclaredRate(true);
    setForceStrictColumn(false);
    setSuggestedRateHz(null);
    setSampleRateHz("");
    applyPreview(preview, probed.probe);
    setValidated(null);
    setOkForDataset(false);
    setReport("正在自动校验时间轴…");
    const mapping: ImportMapping = {
      ...preview.mapping,
      time_column: preview.mapping.time_column === null ? null : Number(preview.mapping.time_column),
      time_unit: String(preview.mapping.time_unit || "s"),
      time_axis_mode: "column",
      auto_declared_rate: true,
      channels: (preview.mapping.channels || []).map(channel => ({
        column: channel.column,
        name: String(channel.name || "").trim(),
        unit: String(channel.unit || "1").trim() || "1",
        source_unit: String(channel.source_unit || channel.unit || "1").trim() || "1",
      })),
    };
    delete mapping.sample_rate_hz;
    setSource(registered);
    await validateMapping(mapping, registered.source_id);
  });

  const validate = () => run(async () => {
    await validateMapping(buildMapping());
  });

  const refreshRegion = () => run(async () => {
    if (!projectId || !source || !mappingBase) throw new Error("请先上传并探测文件");
    const preview = await previewImportSource(projectId, source.source_id, {
      ...mappingBase,
      orientation,
      header_row: null,
      data_start_row: null,
      redetect_region: true,
      channels: [],
    });
    applyPreview(preview, probe || undefined);
    resetCommit();
    setReport("已按当前方向重新识别表头和数据起始行。请再点预览与校验。");
  });

  const commitOne = async (sourceId: string, mapping: ImportMapping) => {
    if (!projectId) throw new Error("未找到项目");
    const check = await validateImportSource(projectId, sourceId, mapping);
    if (!check.ok_for_dataset) {
      throw new Error(check.import_asset?.reason || "时间轴仍不可用，无法生成数据集");
    }
    const effective = check.mapping_override
      ? {...mapping, ...check.mapping_override, auto_declared_rate: false}
      : mapping;
    const task = await commitImportSource(projectId, sourceId, effective);
    const outcome = await readArtifactContent(String(task.artifact_id || ""));
    if (!outcome.dataset_id) throw new Error("未生成可分析数据集");
    return String(outcome.dataset_id);
  };

  const commit = () => run(async () => {
    if (!projectId || !source) throw new Error("请先上传并探测文件");
    const draft = validated && okForDataset ? validated : buildMapping();
    const check = await validateImportSource(projectId, source.source_id, draft);
    const effective = applyValidateResult(draft, check);
    if (!check.ok_for_dataset) {
      throw new Error("时间轴仍不可用，无法生成数据集。请填写采样率后重试。");
    }
    if (fileMode === "append" && files.length > 1) {
      const datasetId = await commitAppended(effective);
      const message = `导入完成：合并数据集 ${datasetId.slice(0, 8)}`;
      setReport(message);
      onImported(datasetId, message);
      onClose();
      return;
    }
    const ids: string[] = [];
    const problems: string[] = [];
    const list = files.length ? files : [];
    for (let index = 0; index < Math.max(list.length, 1); index += 1) {
      const currentFile = list[index];
      try {
        if (index === 0) {
          ids.push(await commitOne(source.source_id, effective));
          continue;
        }
        if (!currentFile) continue;
        const registered = await registerImportSource(projectId, currentFile);
        const probed = await probeImportSource(projectId, registered.source_id);
        const width = probed.probe.suggested_columns?.length || 0;
        const needed = Math.max(
          effective.time_column ?? 0,
          ...effective.channels.map(channel => channel.column),
        );
        if (width <= needed) throw new Error("列数与第一个文件不一致");
        ids.push(await commitOne(registered.source_id, {
          ...effective,
          delimiter: probed.probe.delimiter || effective.delimiter,
        }));
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        problems.push(`${currentFile?.name || "文件"}：${text}`);
      }
    }
    if (!ids.length) throw new Error(problems.join("；") || "没有文件完成导入");
    const datasetId = ids[ids.length - 1];
    const message = `导入完成：${ids.length} 个数据集 ${datasetId.slice(0, 8)}`
      + (problems.length ? `；未导入 ${problems.join("；")}` : "");
    setReport(message);
    onImported(datasetId, message);
    onClose();
  });

  const commitAppended = async (mapping: ImportMapping) => {
    if (!projectId) throw new Error("未找到项目");
    if (orientation === "rows") throw new Error("转置后的表请分别导入，再使用对齐或重采样");
    if (files.some(item => !/\.(csv|txt|tsv)$/i.test(item.name))) {
      throw new Error("合并只支持 CSV / TXT。Excel 和 MAT 请分别导入");
    }
    const tables = await Promise.all(files.map(async item => parseCsv(await item.text())));
    const header = tables[0]?.headers;
    if (!header) throw new Error("合并需要每个文件都能识别表头");
    const signature = header.join("\0");
    if (tables.some(table => (table.headers || []).join("\0") !== signature)) {
      throw new Error("文件表头不一致，不能合并。请改为分别导入");
    }
    const delimiter = tables[0].delimiter || ",";
    const lines = [
      header.map(cell => csvCell(cell, delimiter)).join(delimiter),
      ...tables.flatMap(table => table.rows.map(row => row.map(cell => csvCell(cell, delimiter)).join(delimiter))),
    ];
    const merged = new File([lines.join("\n")], delimiter === "\t" ? "merged.txt" : "merged.csv", {type: "text/plain"});
    const registered = await registerImportSource(projectId, merged);
    return commitOne(registered.source_id, {
      ...mapping,
      header_row: 0,
      data_start_row: 1,
      orientation: "columns",
      delimiter,
    });
  };

  const shownGrid = gridPreview.length ? gridPreview : previewRows;

  return (
    <div className="import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div className="import-modal-backdrop" onClick={onClose} />
      <div className="import-modal-panel">
        <header className="import-modal-head">
          <h2 id="import-title">导入数据</h2>
          <button type="button" className="ghost" onClick={onClose} aria-label="关闭">×</button>
        </header>

        <section className="import-step">
          <label className="file-label">
            CSV / TXT / TSV / Excel / MAT（上限 64 MiB，可多选）
            <input
              type="file"
              multiple
              accept=".csv,.txt,.tsv,.xlsx,.mat"
              onChange={event => {
                setFiles(Array.from(event.target.files || []));
                setSource(null);
                setProbe(null);
                setMappingBase(null);
                setReport("");
                resetCommit();
              }}
            />
          </label>
          {files.length > 1 ? (
            <label className="field">
              <span>多文件</span>
              <select value={fileMode} onChange={event => setFileMode(event.target.value as "separate" | "append")}>
                <option value="separate">分别导入，每个文件一个数据集</option>
                <option value="append">表头一致时追加合并为一个新数据集</option>
              </select>
            </label>
          ) : null}
          {files.length > 1 ? (
            <p className="muted">合并只拼接行，不重采样。时间对不齐时请分别导入，再用对齐或重采样生成新数据集。</p>
          ) : null}
          <button type="button" disabled={!file || busy} onClick={uploadAndProbe}>
            上传并探测
          </button>
        </section>

        {probe ? (
          <section className="import-step">
            <p className="muted">{probeSummary}</p>
            <div className="import-layout">
              <label className="field">
                <span>方向</span>
                <select
                  value={orientation}
                  onChange={event => {
                    setOrientation(event.target.value as "columns" | "rows");
                    resetCommit();
                  }}
                >
                  <option value="columns">每列一个通道</option>
                  <option value="rows">每行一个通道（转置）</option>
                </select>
              </label>
              <label className="field">
                <span>表头行（从 0 开始，空表示无表头）</span>
                <input
                  type="number"
                  min={0}
                  value={headerRow}
                  aria-label="表头行"
                  onChange={event => {
                    setHeaderRow(event.target.value);
                    resetCommit();
                  }}
                />
              </label>
              <label className="field">
                <span>数据起始行（从 0 开始）</span>
                <input
                  type="number"
                  min={0}
                  value={dataStart}
                  aria-label="数据起始行"
                  onChange={event => {
                    setDataStart(event.target.value);
                    resetCommit();
                  }}
                />
              </label>
              <button type="button" disabled={busy} onClick={refreshRegion}>按表头刷新</button>
            </div>
            <label className="field">
              <span>时间列</span>
              <select
                value={timeColumn}
                onChange={event => {
                  setTimeColumn(Number(event.target.value));
                  resetCommit();
                }}
              >
                <option value={-1}>无时间列（使用采样率）</option>
                {(columns.length ? columns : probe.suggested_columns || []).map(column => (
                  <option key={column.index} value={column.index}>
                    {column.index}: {column.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>时间单位</span>
              <select
                value={timeUnit}
                onChange={event => {
                  setTimeUnit(event.target.value);
                  resetCommit();
                }}
              >
                <option value="s">秒 s</option>
                <option value="ms">毫秒 ms</option>
                <option value="us">微秒 μs</option>
                <option value="ns">纳秒 ns</option>
              </select>
            </label>
            <label className="field">
              <span>采样率 Hz{suggestedRateHz ? `（建议 ${suggestedRateHz}）` : "（无时间列，或时间列不齐时）"}</span>
              <input
                type="number"
                min={0}
                step="any"
                value={sampleRateHz}
                placeholder={suggestedRateHz ? String(suggestedRateHz) : "无时间列时必填"}
                aria-label="采样率 Hz"
                onChange={event => {
                  setSampleRateHz(event.target.value);
                  resetCommit();
                }}
              />
            </label>
            <label className="field import-rate-toggle">
              <input
                type="checkbox"
                checked={forceStrictColumn}
                onChange={event => {
                  setForceStrictColumn(event.target.checked);
                  if (event.target.checked) setAutoDeclaredRate(false);
                  else setAutoDeclaredRate(true);
                  resetCommit();
                }}
              />
              <span>仅用时间列（严格，不自动重建）</span>
            </label>
            <div className="import-channels">
              {channels.map((channel, index) => (
                <div className="import-channel" key={channel.column}>
                  <input
                    type="checkbox"
                    checked={channel.include && (timeColumn < 0 || channel.column !== timeColumn)}
                    disabled={timeColumn >= 0 && channel.column === timeColumn}
                    aria-label={`导入列 ${channel.name}`}
                    onChange={event => {
                      const next = [...channels];
                      next[index] = {...channel, include: event.target.checked};
                      setChannels(next);
                      resetCommit();
                    }}
                  />
                  <input
                    value={channel.name}
                    aria-label={`通道名 ${channel.name}`}
                    onChange={event => {
                      const next = [...channels];
                      next[index] = {...channel, name: event.target.value};
                      setChannels(next);
                      resetCommit();
                    }}
                  />
                  <input
                    value={channel.unit}
                    placeholder="单位"
                    aria-label={`单位 ${channel.name}`}
                    onChange={event => {
                      const next = [...channels];
                      next[index] = {...channel, unit: event.target.value};
                      setChannels(next);
                      resetCommit();
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="button-row">
              <button type="button" disabled={busy} onClick={validate}>预览与校验</button>
              <button
                type="button"
                className="primary"
                disabled={busy || !source}
                onClick={commit}
              >
                提交导入
              </button>
            </div>
            {report ? <div className="import-report">{report}</div> : null}
            <div className="import-preview">
              <table>
                <tbody>
                  {shownGrid.slice(0, 12).map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      <td className="import-row-index">{rowIndex}</td>
                      {(row as unknown[]).map((cell, cellIndex) => (
                        <td key={cellIndex}>{cell === null || cell === undefined ? "" : String(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function csvCell(value: string, delimiter: string): string {
  if (value.includes(delimiter) || value.includes("\"") || value.includes("\n")) {
    return `"${value.replaceAll("\"", "\"\"")}"`;
  }
  return value;
}
