/**
 * One display subscription for the live tab.
 * Pausing, unmounting, or a slow paint only stops this poll.
 * Stream sampling and Recording keep their own queues.
 */

import {useEffect, useRef, useState} from "react";
import {COLORS, type DisplayFrame, type WaveformSeries} from "@/services/api/samples";
import {
  fetchBuffer,
  fetchFrame,
  fetchStatus,
  fetchVariables,
  postStatus,
  type EnvelopeChannel,
  type LiveFrame,
  type MonitorStatus,
  type MonitorVariable,
} from "./api";

export interface LiveMonitor {
  status: MonitorStatus | null;
  variables: MonitorVariable[];
  visibleIds: string[];
  frame: DisplayFrame | null;
  series: WaveformSeries[];
  paused: boolean;
  subscribed: boolean;
  link: "idle" | "live" | "down" | "unsubscribed";
  notice: string;
  busy: boolean;
  toggleVisible: (id: string) => void;
  togglePaused: () => void;
  startAcquisition: () => void;
  stopAcquisition: () => void;
  startDisplay: () => void;
  stopDisplay: () => void;
}

export function useLiveMonitor(active: boolean): LiveMonitor {
  const [status, setStatus] = useState<MonitorStatus | null>(null);
  const [variables, setVariables] = useState<MonitorVariable[]>([]);
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [frame, setFrame] = useState<DisplayFrame | null>(null);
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
  const variablesRef = useRef<MonitorVariable[]>([]);
  const heldRef = useRef<{frame: LiveFrame; envelopes: EnvelopeChannel[]} | null>(null);
  pausedRef.current = paused;
  visibleRef.current = visibleIds;
  variablesRef.current = variables;

  const paint = (meta: LiveFrame, envelopes: EnvelopeChannel[], shown: string[]) => {
    const allowed = new Set(shown);
    const next = envelopes.filter(item => allowed.has(item.channel_id)).map(item => {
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
    setFrame({
      first_sample_index: meta.first_sample_index,
      last_sample_index: meta.last_sample_index,
      time_start_ns: meta.time_start_ns,
      time_end_ns: meta.time_end_ns,
      decimation: meta.decimation,
    });
    setSeries(next);
  };

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      if (stopped) return;
      try {
        const nextStatus = await fetchStatus();
        if (stopped) return;
        setStatus(nextStatus);
        if (choiceRef.current === "auto" && nextStatus.stream === "streaming") {
          choiceRef.current = "on";
          subscribedRef.current = true;
          setSubscribed(true);
        }
        const watching = choiceRef.current === "on";
        setLink(!watching ? "unsubscribed" : nextStatus.stream === "streaming" ? "live" : "idle");
        if (nextStatus.error) setNotice(nextStatus.error);
        if (!variablesRef.current.length && nextStatus.source_id) {
          const catalog = await fetchVariables(nextStatus.source_id);
          if (stopped) return;
          variablesRef.current = catalog;
          visibleRef.current = catalog.map(item => item.id);
          setVariables(catalog);
          setVisibleIds(catalog.map(item => item.id));
        }
        if (watching && nextStatus.stream === "streaming" && !pausedRef.current) {
          const meta = await fetchFrame();
          if (stopped || choiceRef.current !== "on" || pausedRef.current || !meta?.values_ref) return;
          const envelopes = await fetchBuffer(meta.values_ref);
          if (stopped || choiceRef.current !== "on" || pausedRef.current) return;
          heldRef.current = {frame: meta, envelopes};
          paint(meta, envelopes, visibleRef.current);
        }
      } catch (error) {
        if (!stopped) {
          setLink("down");
          setNotice(error instanceof Error ? error.message : "实时连接中断，正在重试");
        }
      } finally {
        if (!stopped) timer = window.setTimeout(tick, 100);
      }
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active]);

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
      if (held) paint(held.frame, held.envelopes, next);
    },
    togglePaused: () => {
      if (!subscribedRef.current) return;
      pausedRef.current = !pausedRef.current;
      setPaused(pausedRef.current);
    },
    startAcquisition: () => run(async () => {
      const current = status || await fetchStatus();
      const source = `/api/v1/datasources/${current.source_id}`;
      if (!current.connected) await postStatus(`${source}/connect`);
      const next = await postStatus(`${source}/streams`);
      choiceRef.current = "on";
      subscribedRef.current = true;
      pausedRef.current = false;
      setSubscribed(true);
      setPaused(false);
      setStatus(next);
    }),
    stopAcquisition: () => run(async () => {
      const current = status || await fetchStatus();
      if (!current.stream_id || current.stream !== "streaming") return;
      const next = await postStatus(`/api/v1/streams/${current.stream_id}/stop`);
      setStatus(next);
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
