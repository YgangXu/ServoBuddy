import {apiRequest, runAcceptedTask} from "./client";

export interface DatasetSummary {
  dataset_id: string;
  status: string;
  label?: string;
  source_type?: string;
  operation?: string;
  original_filename?: string;
  created_at?: string;
  finalized_at?: string;
}

export interface DatasetInspection {
  dataset_id: string;
  manifest_hash: string;
  status?: string;
  channels: Array<{
    channel_id: string;
    name?: string;
    unit?: string | null;
  }>;
  first: number;
  end: number;
  rate_hz?: number;
  source?: Record<string, unknown>;
  label?: string;
  time_base: {t0_ns: number; period_ns: number; clock_domain?: string};
  start_time_ns?: number;
  end_time_ns?: number;
  duration_ns?: number;
  created_at?: string;
  finalized_at?: string;
  synchronization?: string;
  integrity?: {
    total_sample_count?: number;
    dropped_sample_count?: number;
    status?: string;
    [key: string]: unknown;
  };
}

export interface ProjectInfo {
  id: string;
  name?: string;
}

export interface AnalysisRunSummary {
  analysis_run_id: string;
  task_id: string;
  status: string;
  tool: string;
  artifact_id?: string;
  task_type?: string;
  created_at?: string;
  label?: string;
  dataset_ids?: string[];
}

export async function fetchProjects(): Promise<ProjectInfo[]> {
  return apiRequest<ProjectInfo[]>("/api/v1/projects");
}

export async function listDatasets(projectId: string): Promise<DatasetSummary[]> {
  return apiRequest(`/api/v1/projects/${projectId}/datasets`);
}

export async function inspectDataset(datasetId: string): Promise<DatasetInspection> {
  return apiRequest(`/api/v1/datasets/${datasetId}/inspection`);
}

export async function listAnalysisRuns(projectId: string): Promise<AnalysisRunSummary[]> {
  return apiRequest(`/api/v1/projects/${projectId}/analysis-runs`);
}

export async function readArtifactContent(artifactId: string): Promise<Record<string, unknown>> {
  return apiRequest(`/api/v1/artifacts/${artifactId}/content`);
}

export async function createAnalysisRun(
  projectId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return runAcceptedTask(`/api/v1/projects/${projectId}/analysis-runs`, body);
}
