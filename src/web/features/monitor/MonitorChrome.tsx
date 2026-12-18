import type {LiveMonitor} from "./useLiveMonitor";

const STREAM_LABEL: Record<string, string> = {streaming: "监视中", stopped: "已停止", created: "已创建"};
const RECORD_LABEL: Record<string, string> = {idle: "未录制", recording: "录制中", incomplete: "录制不完整"};

export function MonitorChrome({monitor}: {monitor: LiveMonitor}) {
  const streaming = monitor.status?.stream === "streaming";
  return (
    <div className="monitor-chrome" role="group" aria-label="监视控制">
      <button
        type="button"
        disabled={monitor.busy}
        onClick={streaming ? monitor.stop : monitor.start}
      >
        {streaming ? "停止监视" : "开始监视"}
      </button>
      <button
        type="button"
        disabled={!streaming}
        onClick={monitor.togglePaused}
      >
        {monitor.paused ? "恢复显示" : "暂停显示"}
      </button>
      <span className="muted" data-monitor-state={monitor.status?.stream || "idle"}>
        {STREAM_LABEL[monitor.status?.stream || ""] || "未开始"}
        {" · "}
        {monitor.paused ? "显示已暂停" : "显示跟随"}
        {" · "}
        {RECORD_LABEL[monitor.status?.recording || ""] || "未录制"}
      </span>
    </div>
  );
}

export function LiveChannels({monitor}: {monitor: LiveMonitor}) {
  return (
    <section className="variable-directory" aria-label="变量目录">
      <header className="variable-directory-head">
        <strong>变量</strong>
        <span className="muted">勾选只影响这张图</span>
      </header>
      {!monitor.variables.length ? <p className="muted">等待模拟器目录</p> : null}
      <ul>
        {monitor.variables.map(item => (
          <li key={item.id}>
            <label className="channel-row">
              <input
                type="checkbox"
                className="channel-visible"
                aria-label={`显示 ${item.name}`}
                checked={monitor.visibleIds.includes(item.id)}
                onChange={() => monitor.toggleVisible(item.id)}
              />
              <span className="channel-name">{item.name}</span>
              <small className="muted">{item.unit}</small>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MonitorStatus({monitor}: {monitor: LiveMonitor}) {
  const display = monitor.status?.display;
  const link = monitor.link === "down" ? "连接中断，正在重试" : monitor.link === "live" ? "实时连接" : "未采集";
  const last = monitor.frame?.last_sample_index;
  return (
    <section className="monitor-dock" aria-label="采集状态">
      <p>
        <strong>{link}</strong>
        {monitor.frame ? ` · 样本 ${monitor.frame.first_sample_index}–${last}` : ""}
        {monitor.frame ? ` · 每通道 ${monitor.frame.decimation.display_points} 点` : ""}
        {monitor.status ? ` · ${monitor.status.rate_hz} Hz` : ""}
      </p>
      <p className="muted" data-last-sample={last ?? ""}>
        显示淘汰 {display?.evicted_samples ?? 0}
        {" · "}
        丢弃批次 {display?.dropped_batches ?? 0}
        {" · "}
        暂停显示不停止采集。停止监视只停止采样，不发送 HALT。
      </p>
      {monitor.notice ? <p className="monitor-notice">{monitor.notice}</p> : null}
    </section>
  );
}
