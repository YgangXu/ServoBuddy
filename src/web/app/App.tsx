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
      {isPublishedPreview() ? (
        <p style={{margin: 0, padding: "0.4rem 0.8rem", background: "#e7f2ff", color: "#0b63c6", fontSize: 13}}>
          计算在这台浏览器里进行。数据只留在当前页面，刷新后需要重新导入。
        </p>
      ) : null}
      <AnalysisWorkbench />
    </QueryClientProvider>
  );
}
