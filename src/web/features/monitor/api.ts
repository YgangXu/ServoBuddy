/** Read the existing monitor display outlet. Does not touch Recording. */

import {apiRequest} from "@/services/api/client";
import type {DisplayFrame, EnvelopePoint} from "@/services/api/samples";

export interface MonitorVariable {
  id: string;
  name: string;
  unit: string;
  source: string;
  address?: string;
  type?: string;
}

export interface MonitorStatus {
  project_id: string;
  source_id: string;
  connected: boolean;
  stream_id: string | null;
  stream: string;
  rate_hz: number;
  sampling_hz?: number;
  max_points?: number;
  recording: string;
  dataset_id: string | null;
  error: string | null;
  display: {evicted_samples: number; dropped_batches: number};
}

export interface LiveFrame extends DisplayFrame {
  frame_id?: number;
  stream_id: string;
  channel_ids: string[];
  values_ref: string;
  quality_summary?: {missing_count: number; saturated_count: number; clock_uncertain_count: number};
}

export interface EnvelopeChannel {
  channel_id: string;
  points: EnvelopePoint[];
}

export function fetchStatus(): Promise<MonitorStatus> {
  return apiRequest("/api/v1/monitor/status");
}

export function fetchVariables(sourceId: string): Promise<MonitorVariable[]> {
  return apiRequest(`/api/v1/datasources/${sourceId}/variables`);
}

export function fetchFrame(): Promise<LiveFrame | null> {
  return apiRequest("/api/v1/monitor/frame");
}

export function fetchTimes(first: number, count: number): Promise<{times_ns: Array<number | null>}> {
  const query = new URLSearchParams({from_sample_index: String(first), sample_count: String(count)});
  return apiRequest(`/api/v1/monitor/times?${query}`);
}

export function fetchBuffer(token: string): Promise<EnvelopeChannel[]> {
  return apiRequest(`/api/v1/monitor/buffers/${token}`);
}

export function postStatus(path: string, body: unknown = {}): Promise<MonitorStatus> {
  return apiRequest(path, {method: "POST", body});
}

export function fetchProbes(kind: "STLINK" | "JLINK"): Promise<{kind: string; devices: string[]}> {
  return apiRequest("/api/v1/probes?kind=" + kind);
}

export function fetchTargetName(serial: string): Promise<{kind: string; serial: string; target: string; devices?: string[]}> {
  return apiRequest("/api/v1/probes/target?kind=JLINK&serial=" + encodeURIComponent(serial));
}
