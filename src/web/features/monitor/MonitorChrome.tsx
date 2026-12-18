import type {LiveMonitor} from "./useLiveMonitor";

const RECORD_LABEL: Record<string, string> = {idle: "未录制", recording: "录制中", incomplete: "录制不完整"};
const LINK_LABEL = {
  live: "实时连接",
  idle: "等待采集",
  down: "连接中断，正在重试",
  unsubscribed: "未订阅",
} as const;

export function MonitorChrome({monitor}: {monitor: LiveMonitor}) {
  const streaming = monitor.status?.stream === "streaming";
  return (
    <div className="monitor-chrome" role="group" aria-label="监视控制">
      <button type="button" disabled={monitor.busy || streaming} onClick={monitor.startAcquisition}>
        开始采集
      </button>
      <button type="button" disabled={monitor.busy || !streaming} onClick={monitor.stopAcquisition}>
        停止采集
      </button>
      <button
        type="button"
        disabled={monitor.busy || monitor.subscribed}
        onClick={monitor.startDisplay}
      >
        开始监视显示
      </button>
      <button
        type="button"
        disabled={monitor.busy || !monitor.subscribed}
        onClick={monitor.stopDisplay}
      >
        停止监视显示
      </button>
      <button
        type="button"
        disabled={!monitor.subscribed || !streaming}
        onClick={monitor.togglePaused}
      >
        {monitor.paused ? "恢复显示" : "暂停显示"}
      </button>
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
  const last = monitor.frame?.last_sample_index;
  const acquisition = monitor.status?.stream === "streaming" ? "采集中" : "采集已停止";
  const shown = !monitor.subscribed ? "显示未订阅" : monitor.paused ? "显示已暂停" : "显示跟随";
  const recording = RECORD_LABEL[monitor.status?.recording || ""] || "未录制";
  return (
    <section className="monitor-dock" aria-label="采集状态">
      <p
        data-link={monitor.link}
        data-acquisition={monitor.status?.stream === "streaming" ? "streaming" : "stopped"}
        data-display={!monitor.subscribed ? "unsubscribed" : monitor.paused ? "paused" : "following"}
        data-recording={monitor.status?.recording || "idle"}
      >
        <strong>{LINK_LABEL[monitor.link]}</strong>
        {` · ${acquisition}`}
        {` · ${shown}`}
        {` · ${recording}`}
        {monitor.frame ? ` · 样本 ${monitor.frame.first_sample_index}–${last}` : ""}
        {monitor.status ? ` · ${monitor.status.rate_hz} Hz` : ""}
      </p>
      <p className="muted" data-last-sample={last ?? ""}>
        显示淘汰 {display?.evicted_samples ?? 0}
        {" · "}
        丢弃批次 {display?.dropped_batches ?? 0}
        。暂停显示和停止监视显示都不停止采集，也不发送 HALT。停止采集才会停止采样，并收尾正在进行的录制。
      </p>
      {monitor.notice ? <p className="monitor-notice">{monitor.notice}</p> : null}
    </section>
  );
}
