import {COLORS} from "@/services/api/samples";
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
      <button type="button" disabled={monitor.busy || streaming} onClick={() => monitor.startAcquisition()}>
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
      <button
        type="button"
        disabled={monitor.busy || !streaming || monitor.status?.recording === "recording"}
        onClick={monitor.startRecording}
      >
        开始录制
      </button>
      <button
        type="button"
        disabled={monitor.busy || monitor.status?.recording !== "recording"}
        onClick={monitor.stopRecording}
      >
        停止录制
      </button>
    </div>
  );
}

export function LiveChannels({monitor}: {monitor: LiveMonitor}) {
  return (
    <section className="variable-directory" aria-label="变量目录">
      <header className="variable-directory-head">
        <strong>变量</strong>
        <span className="muted">来源 Simulator</span>
      </header>
      {!monitor.variables.length ? <p className="muted">等待模拟器目录</p> : null}
      <ul>
        {monitor.variables.map((item, index) => {
          const selected = monitor.selectedIds.includes(item.id);
          const primary = monitor.selectedIds[0] === item.id;
          return (
            <li key={item.id}>
              <div className={`channel-row${selected ? " is-selected" : ""}`}>
                <input
                  type="checkbox"
                  className="channel-visible"
                  aria-label={`显示 ${item.name}`}
                  title="只决定这张图上有没有这条曲线"
                  checked={monitor.visibleIds.includes(item.id)}
                  onChange={() => monitor.toggleVisible(item.id)}
                />
                <button
                  type="button"
                  className="channel-select"
                  aria-label={item.name}
                  aria-pressed={selected}
                  title="单击选为分析输入，再点取消；Ctrl/⌘ 多选。不改变勾选，也不改变录制"
                  onClick={event => {
                    monitor.selectChannel(item.id, event.metaKey || event.ctrlKey);
                  }}
                >
                  <span
                    className="trace-color"
                    aria-hidden="true"
                    style={{background: COLORS[index % COLORS.length]}}
                  />
                  <span className="channel-name">{item.name}</span>
                  {selected ? <span className="channel-role muted">{primary ? "主" : "辅"}</span> : null}
                </button>
                <small className="muted">{item.unit} · {item.source}</small>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="muted">勾选只画在当前这张图上。点名称只选择分析。</p>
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
        。运行中横轴贴住最新窗口，纵轴按当前可见曲线适应，这时不留下缩放，x0 和 x1 也会关掉。暂停显示或停止后可以滚轮缩放、拖动平移，并勾选 x0、x1 后拖动两条竖线。双击或「适应窗口」恢复整段。这些操作不停止采集，也不发送 HALT。停止采集才会停止采样，并收尾正在进行的录制。录制写入采集批次的全部通道，不看勾选。
      </p>
      {monitor.notice ? <p className="monitor-notice">{monitor.notice}</p> : null}
    </section>
  );
}
