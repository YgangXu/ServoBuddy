/** Modal import wizard for CSV / TXT / XLSX (A0 first knife). */

import {useMemo, useState} from "react";
import {readArtifactContent} from "@/services/api/datasets";
import {
  commitImportSource,
  mapImportSource,
  previewImportSource,
  probeImportSource,
  registerImportSource,
  validateImportSource,
  type ImportChannelMapping,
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
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<ImportSource | null>(null);
  const [probe, setProbe] = useState<ImportProbe | null>(null);
  const [mappingBase, setMappingBase] = useState<ImportMapping | null>(null);
  const [timeColumn, setTimeColumn] = useState(0);
  const [timeUnit, setTimeUnit] = useState("s");
  /** When true (default), uneven time columns rebuild from suggested Hz. */
  const [autoDeclaredRate, setAutoDeclaredRate] = useState(true);
  const [sampleRateHz, setSampleRateHz] = useState("");
  const [suggestedRateHz, setSuggestedRateHz] = useState<number | null>(null);
  const [forceStrictColumn, setForceStrictColumn] = useState(false);
  const [channels, setChannels] = useState<ChannelDraft[]>([]);
  const [previewRows, setPreviewRows] = useState<unknown[][]>([]);
  const [report, setReport] = useState("");
  const [validated, setValidated] = useState<ImportMapping | null>(null);
  const [okForDataset, setOkForDataset] = useState(false);

  const probeSummary = useMemo(() => {
    if (!file || !probe || !source) return "";
    const delimiter = probe.delimiter
      ? ` · 分隔符 "${probe.delimiter === "\t" ? "Tab" : probe.delimiter}"`
      : "";
    const sheet = probe.sheet_suggestion ? ` · 工作表 ${probe.sheet_suggestion}` : "";
    return `${file.name} · ${probe.adapter_name} ${probe.adapter_version}${delimiter}${sheet}`
      + ` · SHA-256 ${source.content_sha256.slice(0, 12)}…`;
  }, [file, probe, source]);

  if (!open) return null;

  const resetCommit = () => {
    setValidated(null);
    setOkForDataset(false);
  };

  const buildMapping = (): ImportMapping => {
    if (!mappingBase) throw new Error("请先上传并探测文件");
    const selected = channels
      .filter(channel => channel.include && channel.column !== timeColumn)
      .map((channel): ImportChannelMapping => ({
        column: channel.column,
        name: channel.name.trim(),
        unit: channel.unit.trim() || "1",
        source_unit: channel.unit.trim() || "1",
      }));
    if (!selected.length) throw new Error("至少选择一个数据通道");
    const mapping: ImportMapping = {
      ...mappingBase,
      time_column: timeColumn,
      time_unit: timeUnit,
      channels: selected,
    };
    const explicitRate = Number(sampleRateHz);
    const hasExplicitRate = sampleRateHz.trim() !== "" && Number.isFinite(explicitRate) && explicitRate > 0;
    if (forceStrictColumn) {
      mapping.time_axis_mode = "column";
      mapping.auto_declared_rate = false;
      delete mapping.sample_rate_hz;
    } else if (hasExplicitRate) {
      mapping.time_axis_mode = "declared_rate";
      mapping.sample_rate_hz = explicitRate;
      mapping.auto_declared_rate = false;
    } else {
      // Default: try the time column; if uneven, backend rebuilds from median Δt.
      mapping.time_axis_mode = "column";
      mapping.auto_declared_rate = autoDeclaredRate;
      delete mapping.sample_rate_hz;
    }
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
    const rebuilt = timebase.source === "declared_rate" || Boolean(override);
    setReport([
      `${result.sample_count} 行 · 时间轴 ${timebase.kind || ""}`
        + `${timebase.period_ns ? ` · 周期 ${timebase.period_ns} ns` : ""}`,
      result.ok_for_dataset
        ? (rebuilt
          ? `可导入为数据集（已按 ${effective.sample_rate_hz ?? suggested ?? "?"} Hz 重建均匀时间轴）`
          : "可导入为数据集")
        : `不能生成数据集：${reasonHint}。可填写采样率 Hz 后再次校验，或取消“仅用时间列（严格）”。`,
      ...qualityText,
      ...warnings,
    ].join(" · "));
    return effective;
  };

  const validateMapping = async (mapping: ImportMapping, sourceId = source?.source_id) => {
    if (!projectId || !sourceId) throw new Error("请先上传并探测文件");
    const mapped = await mapImportSource(projectId, sourceId, mapping);
    setPreviewRows(mapped.preview_rows || []);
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
    setMappingBase(preview.mapping);
    setTimeColumn(Number(preview.mapping.time_column));
    setTimeUnit(String(preview.mapping.time_unit || "s"));
    setAutoDeclaredRate(true);
    setForceStrictColumn(false);
    setSuggestedRateHz(null);
    setSampleRateHz("");
    const columns = probed.probe.suggested_columns || [];
    setChannels(columns.map(column => {
      const mapped = preview.mapping.channels.find(item => item.column === column.index);
      return {
        column: column.index,
        name: mapped?.name || column.name,
        unit: mapped?.unit || "1",
        include: Boolean(mapped),
      };
    }));
    setPreviewRows(preview.preview_rows || []);
    setValidated(null);
    setOkForDataset(false);
    setReport("正在自动校验时间轴…");
    // Auto-validate so instrument CSVs land on a green “可导入” without extra clicks.
    const mapping: ImportMapping = {
      ...preview.mapping,
      time_column: Number(preview.mapping.time_column),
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

  const commit = () => run(async () => {
    if (!projectId || !source) throw new Error("请先上传并探测文件");
    // Re-validate so auto_declared_rate / typed Hz apply even if the user skipped
    // “预览与校验”, then commit the effective mapping (with declared rate if rebuilt).
    const draft = validated && okForDataset ? validated : buildMapping();
    const check = await validateImportSource(projectId, source.source_id, draft);
    const effective = applyValidateResult(draft, check);
    if (!check.ok_for_dataset) {
      throw new Error("时间轴仍不可用，无法生成数据集。请填写采样率后重试。");
    }
    const task = await commitImportSource(projectId, source.source_id, effective);
    const outcome = await readArtifactContent(String(task.artifact_id || ""));
    if (!outcome.dataset_id) {
      setReport("已保存为导入资产（时间轴不兼容，未生成可分析数据集）。");
      return;
    }
    const datasetId = String(outcome.dataset_id);
    const message = `导入完成：数据集 ${datasetId.slice(0, 8)}`;
    setReport(message);
    onImported(datasetId, message);
    onClose();
  });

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
            CSV / TXT / TSV / XLSX（上限 64 MiB）
            <input
              type="file"
              accept=".csv,.txt,.tsv,.xlsx"
              onChange={event => {
                setFile(event.target.files?.[0] || null);
                setSource(null);
                setProbe(null);
                setMappingBase(null);
                setReport("");
                resetCommit();
              }}
            />
          </label>
          <button type="button" disabled={!file || busy} onClick={uploadAndProbe}>
            上传并探测
          </button>
        </section>

        {probe ? (
          <section className="import-step">
            <p className="muted">{probeSummary}</p>
            <label className="field">
              <span>时间列</span>
              <select
                value={timeColumn}
                onChange={event => {
                  setTimeColumn(Number(event.target.value));
                  resetCommit();
                }}
              >
                {(probe.suggested_columns || []).map(column => (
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
                <option value="us">微秒 us</option>
                <option value="ns">纳秒 ns</option>
              </select>
            </label>
            <label className="field">
              <span>采样率 Hz{suggestedRateHz ? `（建议 ${suggestedRateHz}）` : "（时间列不齐时用于重建）"}</span>
              <input
                type="number"
                min={0}
                step="any"
                value={sampleRateHz}
                placeholder={suggestedRateHz ? String(suggestedRateHz) : "自动从时间列推算"}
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
                    checked={channel.include && channel.column !== timeColumn}
                    disabled={channel.column === timeColumn}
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
                  {previewRows.slice(0, 8).map((row, rowIndex) => (
                    <tr key={rowIndex}>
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
