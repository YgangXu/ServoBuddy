import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {useEffect, useState} from "react";
import {AnalysisWorkbench} from "@/features/analysis/AnalysisWorkbench";
import {exchangeBootstrap, isPublishedPreview} from "@/services/api/client";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [deploy, setDeploy] = useState("");

  useEffect(() => {
    if (isPublishedPreview()) {
      setReady(true);
      return;
    }
    let cancelled = false;
    exchangeBootstrap()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (isPublishedPreview()) return;
    let cancelled = false;
    fetch("/api/v1/health")
      .then(response => response.ok ? response.json() : null)
      .then(info => {
        const commit = typeof info?.commit === "string" ? info.commit : "";
        if (!cancelled && commit) {
          const branch = typeof info.branch === "string" && info.branch ? info.branch : "preview";
          setDeploy(`${branch} · ${commit.slice(0, 12)}`);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div style={{padding: "2rem"}}>
        <h1>无法连接本地服务</h1>
        <p>{error}</p>
        <p><a href="/">返回监视器</a></p>
      </div>
    );
  }

  if (!ready) {
    return <div style={{padding: "2rem"}}>正在连接本地服务…</div>;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <div style={{height: "100%", display: "flex", flexDirection: "column", minHeight: 0}}>
        {isPublishedPreview() ? (
          <p style={{margin: 0, padding: "0.4rem 0.8rem", background: "#e7f2ff", color: "#0b63c6", fontSize: 13}}>
            计算在这台浏览器里进行。数据只留在当前页面，刷新后需要重新导入。
          </p>
        ) : null}
        {deploy ? (
          <p style={{margin: 0, padding: "0.35rem 0.8rem", background: "#f4f7fb", color: "#243044", fontSize: 13}}>
            预览 {deploy}
          </p>
        ) : null}
        <div style={{flex: "1 1 auto", minHeight: 0}}>
          <AnalysisWorkbench />
        </div>
      </div>
    </QueryClientProvider>
  );
}
