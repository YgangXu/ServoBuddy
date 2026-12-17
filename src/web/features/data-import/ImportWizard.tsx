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
  const [useDeclaredRate, setUseDeclaredRate] = useState(false);
  const [sampleRateHz, setSampleRateHz] = useState("1000");
  const [suggestedRateHz, setSuggestedRateHz] = useState<number | null>(null);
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
    if (useDeclaredRate) {
      const rate = Number(sampleRateHz);
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error("请填写有效的采样率 (Hz)");
      }
      mapping.time_axis_mode = "declared_rate";
      mapping.sample_rate_hz = rate;
    } else {
      mapping.time_axis_mode = "column";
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
      onMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const uploadAndProbe = () => run(async () => {
    if (!projectId) throw new Error("未找到项目");
    if (!file) throw new Error("请先选择文件");
    const registered = await registerImportSource(projectId, file);
    const probed = await probeImportSource(projectId, registered.source_id);
    const preview = await previewImportSource(projectId, registered.source_id);
    const columns = probed.probe.suggested_columns || [];
    setSource(registered);
    setProbe(probed.probe);
    setMappingBase(preview.mapping);
    setTimeColumn(Number(preview.mapping.time_column));
    setTimeUnit(String(preview.mapping.time_unit || "s"));
    setUseDeclaredRate(false);
    setSuggestedRateHz(null);
    setSampleRateHz("1000");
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
    setReport("请确认时间列、通道名称与单位，然后点击“预览与校验”。");
    setValidated(null);
    setOkForDataset(false);
  });

  const validateWith = async (forceDeclaredRate?: {rateHz: number}) => {
    if (!projectId || !source) throw new Error("请先上传并探测文件");
    if (forceDeclaredRate) {
      setUseDeclaredRate(true);
      setSampleRateHz(String(forceDeclaredRate.rateHz));
    }
    const mapping = buildMapping();
    if (forceDeclaredRate) {
      mapping.time_axis_mode = "declared_rate";
      mapping.sample_rate_hz = forceDeclaredRate.rateHz;
    }
    const mapped = await mapImportSource(projectId, source.source_id, mapping);
    setPreviewRows(mapped.preview_rows || []);
    const result: ImportValidateReport = await validateImportSource(
      projectId,
      source.source_id,
      mapping,
    );
    setOkForDataset(Boolean(result.ok_for_dataset));
    setValidated(result.ok_for_dataset ? mapping : null);
    const timebase = result.timebase || {};
    const suggested = typeof result.suggested_sample_rate_hz === "number"
      && result.suggested_sample_rate_hz > 0
      ? Math.round(result.suggested_sample_rate_hz * 1000) / 1000
      : null;
    if (suggested != null) {
      setSuggestedRateHz(suggested);
      if (!useDeclaredRate && !forceDeclaredRate) setSampleRateHz(String(suggested));
    }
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
    // First failure with a suggested rate: auto-arm declared-rate and re-validate once.
    if (!result.ok_for_dataset && suggested != null && !useDeclaredRate && !forceDeclaredRate) {
      setUseDeclaredRate(true);
      setSampleRateHz(String(suggested));
      setReport(
        `${result.sample_count} 行 · ${reasonHint}。已自动勾选声明采样率 ${suggested} Hz，正在重新校验…`,
      );
      await validateWith({rateHz: suggested});
      return;
    }
    setReport([
      `${result.sample_count} 行 · 时间轴 ${timebase.kind || ""}`
        + `${timebase.period_ns ? ` · 周期 ${timebase.period_ns} ns` : ""}`,
      result.ok_for_dataset
        ? (mapping.time_axis_mode === "declared_rate"
          ? `可导入为数据集（已按声明采样率 ${mapping.sample_rate_hz} Hz 重建均匀时间轴）`
          : "可导入为数据集")
        : `不能生成数据集：${reasonHint}。请勾选“按声明采样率重建均匀时间轴”，确认采样率后再次点预览与校验。`,
      ...qualityText,
      ...warnings,
    ].join(" · "));
  };

  const validate = () => run(async () => {
    await validateWith();
  });

  const commit = () => run(async () => {
    if (!projectId || !source || !validated || !okForDataset) {
      throw new Error("请先通过预览与校验（时间轴须可用）");
    }
    const task = await commitImportSource(projectId, source.source_id, validated);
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
          <button type="button" onClick={onClose}>关闭</button>
        </header>

        <section className="import-step">
          <label className="file-label">
            CSV / TXT / TSV / XLSX（上限 64 MiB）
            <input
              type="file"
              accept=".csv,.txt,.tsv,.xlsx"
              onChange={event => {
                const next = event.target.files?.[0] || null;
                setFile(next);
                setSource(null);
                setProbe(null);
                setValidated(null);
                setReport("");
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
            <label className="field import-rate-toggle">
              <input
                type="checkbox"
                checked={useDeclaredRate}
                onChange={event => {
                  setUseDeclaredRate(event.target.checked);
                  resetCommit();
                }}
              />
              <span>按声明采样率重建均匀时间轴（时间列不齐/有重复时用）</span>
            </label>
            {useDeclaredRate ? (
              <label className="field">
                <span>采样率 Hz{suggestedRateHz ? `（建议 ${suggestedRateHz}）` : ""}</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={sampleRateHz}
                  aria-label="采样率 Hz"
                  onChange={event => {
                    setSampleRateHz(event.target.value);
                    resetCommit();
                  }}
                />
              </label>
            ) : null}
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
                disabled={busy || !validated || !okForDataset}
                onClick={commit}
              >
                提交导入
              </button>
              {suggestedRateHz && !okForDataset ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(async () => {
                    await validateWith({rateHz: suggestedRateHz});
                  })}
                >
                  按 {suggestedRateHz} Hz 重建并校验
                </button>
              ) : null}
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
