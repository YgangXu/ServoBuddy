/**
 * One display subscription for the live tab.
 * Pausing, unmounting, or a slow paint only stops this poll.
 * Stream sampling and Recording keep their own queues.
 */

import {refreshDelay, sameFrame} from "./refresh";
import {useEffect, useRef, useState} from "react";
import {applyFocusHighlight, selectChannel} from "@/core/workspace/channelLink";
import {COLORS, type DisplayFrame, type WaveformSeries} from "@/services/api/samples";
import {
  fetchBuffer,
  fetchFrame,
  fetchTimes,
  fetchStatus,
  fetchVariables,
  postStatus,
  type EnvelopeChannel,
  type LiveFrame,
  type MonitorStatus,
  type MonitorVariable,
} from "./api";

type MonitorFrame = DisplayFrame & Pick<LiveFrame, "quality_summary">;

export interface LiveMonitor {
  status: MonitorStatus | null;
  variables: MonitorVariable[];
  visibleIds: string[];
  selectedIds: string[];
  frame: MonitorFrame | null;
  series: WaveformSeries[];
  paused: boolean;
  subscribed: boolean;
  link: "idle" | "live" | "down" | "unsubscribed";
  notice: string;
  busy: boolean;
  toggleVisible: (id: string) => void;
  selectChannel: (id: string, multi: boolean) => void;
  startRecording: () => void;
  stopRecording: () => void;
  togglePaused: () => void;
  startAcquisition: (settings?: {
    rate_hz: number; max_points: number; log?: boolean; log_directory?: string;
    log_columns?: {name: string; channel_id: string}[];
    log_views?: {id: string; name: string; type: string; config: object}[];
    probe?: {kind: string; serial: string; swd_khz: number; target: string; mode: string};
    sample_vars?: {id: string; name: string; address: string; size: number; type: string}[];
  }) => void;
  stopAcquisition: () => void;
  startDisplay: () => void;
  stopDisplay: () => void;
}

export function useLiveMonitor(active: boolean, scope: "visible" | "all" = "visible", refreshMs = 100): LiveMonitor {
  const interval = useRef(refreshMs);
  interval.current = Math.max(33, Math.min(500, refreshMs));
  const [status, setStatus] = useState<MonitorStatus | null>(null);
  const [variables, setVariables] = useState<MonitorVariable[]>([]);
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [frame, setFrame] = useState<MonitorFrame | null>(null);
  const [series, setSeries] = useState<WaveformSeries[]>([]);
  const [paused, setPaused] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [link, setLink] = useState<LiveMonitor["link"]>("unsubscribed");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pausedRef = useRef(false);
  const subscribedRef = useRef(false);
  const choiceRef = useRef<"auto" | "on" | "off">("auto");
  const visibleRef = useRef<string[]>([]);
  const selectedRef = useRef<string[]>([]);
  const variablesRef = useRef<MonitorVariable[]>([]);
  const generation = useRef(0);
  const catalogSource = useRef("");
  const heldRef = useRef<{frame: LiveFrame; envelopes: EnvelopeChannel[]} | null>(null);
  pausedRef.current = paused;
  visibleRef.current = visibleIds;
  selectedRef.current = selectedIds;
  variablesRef.current = variables;

  const paint = (meta: LiveFrame, envelopes: EnvelopeChannel[], shown: string[], focusId?: string) => {
    const allowed = new Set(shown);
    const next = envelopes.filter(item => scope === "all" || allowed.has(item.channel_id)).map(item => {
      const index = variablesRef.current.findIndex(variable => variable.id === item.channel_id);
      const variable = variablesRef.current[index];
      const unit = variable?.unit && variable.unit !== "1" ? ` (${variable.unit})` : "";
      return {
        channelId: item.channel_id,
        name: `${variable?.name || item.channel_id}${unit}`,
        color: COLORS[(index < 0 ? 0 : index) % COLORS.length],
        points: item.points,
      };
    });
    const drawn = applyFocusHighlight(next, focusId);
    setFrame({
      first_sample_index: meta.first_sample_index,
      last_sample_index: meta.last_sample_index,
      time_start_ns: meta.time_start_ns,
      time_end_ns: meta.time_end_ns,
      sample_clock: meta.sample_clock,
      sample_times_ns: meta.sample_times_ns,
      decimation: meta.decimation,
      quality_summary: meta.quality_summary,
    });
    setSeries(drawn);
  };

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      if (stopped) return;
      const start = performance.now();
      const version = generation.current;
      try {
        const nextStatus = await fetchStatus();
        if (stopped || version !== generation.current) return;
        setStatus(nextStatus);
        if (choiceRef.current === "auto" && nextStatus.stream === "streaming") {
          choiceRef.current = "on";
          subscribedRef.current = true;
          setSubscribed(true);
        }
        const watching = choiceRef.current === "on";
        setLink(!watching ? "unsubscribed" : nextStatus.stream === "streaming" ? "live" : "idle");
        if (nextStatus.error) setNotice(nextStatus.error);
        if (nextStatus.source_id && nextStatus.source_id !== catalogSource.current
            && (nextStatus.stream === "streaming" || !catalogSource.current)) {
          const catalog = await fetchVariables(nextStatus.source_id);
          if (stopped) return;
          catalogSource.current = nextStatus.source_id;
          variablesRef.current = catalog;
          visibleRef.current = catalog.map(item => item.id);
          setVariables(catalog);
          setVisibleIds(catalog.map(item => item.id));
        }
        if (watching && nextStatus.stream === "streaming" && !pausedRef.current) {
          const meta = await fetchFrame();
          if (stopped || choiceRef.current !== "on" || pausedRef.current || !meta?.values_ref) return;
          if (version !== generation.current || meta.stream_id !== nextStatus.stream_id || sameFrame(heldRef.current?.frame, meta)) return;
          const envelopes = await fetchBuffer(meta.values_ref);
          if (stopped || choiceRef.current !== "on" || pausedRef.current) return;
          if (version !== generation.current) return;
          if (meta.sample_clock === "probe") {
            const count = meta.last_sample_index - meta.first_sample_index + 1;
            const timed = await fetchTimes(meta.first_sample_index, count);
            if (stopped || choiceRef.current !== "on" || pausedRef.current) return;
            if (version !== generation.current) return;
            meta.sample_times_ns = timed.times_ns;
          }
          heldRef.current = {frame: meta, envelopes};
          paint(meta, envelopes, visibleRef.current, selectedRef.current[0]);
        }
      } catch (error) {
        if (!stopped) {
          setLink("down");
          setNotice(error instanceof Error ? error.message : "实时连接中断，正在重试");
        }
      } finally {
        if (!stopped) timer = window.setTimeout(tick, refreshDelay(start, performance.now(), document.hidden ? 500 : interval.current));
      }
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, scope]);

  const run = (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    void action()
      .catch(error => setNotice(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  return {
    status,
    variables,
    visibleIds,
    selectedIds,
    frame,
    series,
    paused,
    subscribed,
    link,
    notice,
    busy,
    toggleVisible: id => {
      const next = visibleRef.current.includes(id)
        ? visibleRef.current.filter(item => item !== id)
        : [...visibleRef.current, id];
      visibleRef.current = next;
      setVisibleIds(next);
      const held = heldRef.current;
      if (held) paint(held.frame, held.envelopes, next, selectedRef.current[0]);
    },
    selectChannel: (id, multi) => {
      const next = selectChannel({
        visibleIds: visibleRef.current,
        selectedIds: selectedRef.current,
      }, id, multi);
      selectedRef.current = next.selectedIds;
      setSelectedIds(next.selectedIds);
      const held = heldRef.current;
      if (held) paint(held.frame, held.envelopes, visibleRef.current, next.focusedId);
    },
    startRecording: () => run(async () => {
      const current = status || await fetchStatus();
      if (current.stream !== "streaming") throw new Error("请先开始数据流");
      const next = await postStatus(`/api/v1/projects/${current.project_id}/datasets`);
      setStatus(next);
    }),
    stopRecording: () => run(async () => {
      const current = status || await fetchStatus();
      if (!current.dataset_id || current.recording !== "recording") return;
      const next = await postStatus(`/api/v1/datasets/${current.dataset_id}/stop`);
      setStatus(next);
    }),
    togglePaused: () => {
      if (!subscribedRef.current) return;
      pausedRef.current = !pausedRef.current;
      setPaused(pausedRef.current);
    },
    startAcquisition: settings => run(async () => {
      const current = status || await fetchStatus();
      const source = `/api/v1/datasources/${current.source_id}`;
      try {
        if (!current.connected) await postStatus(`${source}/connect`);
        const next = await postStatus(`${source}/streams`, settings ?? {});
        generation.current++;
        heldRef.current = null;
        setFrame(null);
        setSeries([]);
        choiceRef.current = "on";
        subscribedRef.current = true;
        pausedRef.current = false;
        setSubscribed(true);
        setPaused(false);
        setStatus(next);
        if (next.source_id) {
          const catalog = await fetchVariables(next.source_id);
          catalogSource.current = next.source_id;
          variablesRef.current = catalog;
          visibleRef.current = catalog.map(item => item.id);
          setVariables(catalog);
          setVisibleIds(catalog.map(item => item.id));
        }
      } catch (error) {
        setStatus(await fetchStatus());
        throw error;
      }
    }),
    stopAcquisition: () => run(async () => {
      const current = status || await fetchStatus();
      if (!current.stream_id || current.stream !== "streaming") return;
      const next = await postStatus(`/api/v1/streams/${current.stream_id}/stop`);
      generation.current++;
      try {
        if (!subscribedRef.current || pausedRef.current) return;
        const meta = await fetchFrame();
        if (!meta || meta.stream_id !== current.stream_id || sameFrame(heldRef.current?.frame, meta)) return;
        const envelopes = await fetchBuffer(meta.values_ref);
        if (!subscribedRef.current || pausedRef.current) return;
        if (meta.sample_clock === "probe") {
          const count = meta.last_sample_index - meta.first_sample_index + 1;
          const timed = await fetchTimes(meta.first_sample_index, count);
          if (!subscribedRef.current || pausedRef.current) return;
          meta.sample_times_ns = timed.times_ns;
        }
        heldRef.current = {frame: meta, envelopes};
        paint(meta, envelopes, visibleRef.current, selectedRef.current[0]);
      } finally {
        setStatus(next);
      }
    }),
    startDisplay: () => {
      choiceRef.current = "on";
      subscribedRef.current = true;
      pausedRef.current = false;
      setSubscribed(true);
      setPaused(false);
    },
    stopDisplay: () => {
      choiceRef.current = "off";
      subscribedRef.current = false;
      pausedRef.current = false;
      setSubscribed(false);
      setPaused(false);
    },
  };
}
