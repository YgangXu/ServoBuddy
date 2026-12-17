import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {useEffect, useState} from "react";
import {AnalysisWorkbench} from "@/features/analysis/AnalysisWorkbench";
import {exchangeBootstrap} from "@/services/api/client";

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
        <p><a href="/">返回监视器</a> · <a href="/analysis">打开经典分析（维护模式）</a></p>
      </div>
    );
  }

  if (!ready) {
    return <div style={{padding: "2rem"}}>正在连接本地服务…</div>;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <AnalysisWorkbench />
    </QueryClientProvider>
  );
}
