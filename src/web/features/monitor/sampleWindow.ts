import {getAuthToken} from "@/services/api/client";

export async function readWindow(first: number, count: number, ids: string[], signal?: AbortSignal) {
  if (!ids.length || count < 1 || count > 20000) throw new Error("超出监视窗口");
  const query = new URLSearchParams({
    from_sample_index: String(first), sample_count: String(count), channel_ids: ids.join(","),
  });
  const token = getAuthToken();
  const response = await fetch("/api/v1/monitor/samples?" + query, {
    signal, headers: token ? {Authorization: "Bearer " + token} : {},
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({} as {error?: {message?: string}}));
    throw new Error(problem.error?.message || `读取样本失败 (${response.status})`);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== ids.length * count * 5) throw new Error("显示样本长度不匹配");
  return bytes;
}
