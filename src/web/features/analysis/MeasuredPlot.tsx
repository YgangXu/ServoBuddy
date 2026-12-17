import {useEffect, useRef} from "react";

export type Measurement = {
  mode: "scatter" | "bode" | "nyquist";
  rows: number[][];
  axes: [string, string];
  spacing: number;
};

export function MeasuredPlot({data, title}: {data: Measurement; title: string}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (w < 100 || h < 60) return;
      const scale = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      const bode = data.mode === "bode";
      const left = 57, width = w - left - 23;
      const height = (h - 29) / (bode ? 2 : 1) - 15;
      if (height <= 0) return;
      ctx.font = "11px Segoe UI, sans-serif";
      const label = (n:number) => String(Number(n.toPrecision(3)));
      const paint = (ix:number, iy:number, offset:number, axis:string, color:string) => {
        const xs = data.rows.map(row => bode ? Math.log10(row[ix]) : row[ix]);
        const ys = data.rows.map(row => row[iy]);
        let lo = Math.min(...xs), hi = Math.max(...xs);
        let min = Math.min(...ys), max = Math.max(...ys);
        if (lo === hi) { lo -= 0.5; hi += 0.5; }
        if (max - min < 1e-9) { min -= 0.5; max += 0.5; }
        const top = 12 + offset;
        ctx.fillStyle = "#50667e";
        ctx.strokeStyle = "#e2eaf3";
        ctx.textAlign = "right";
        for (let i = 0; i <= 2; i++) {
          const y = top + height * i / 2;
          ctx.fillText(label(max - (max - min) * i / 2), left - 5, y + 3);
          ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke();
        }
        ctx.textAlign = "center";
        for (let i = 0; i <= 4; i++) {
          const x = left + width * i / 4;
          const value = lo + (hi - lo) * i / 4;
          if (!bode || offset) ctx.fillText(label(bode ? 10 ** value : value), x, h - 16);
          ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + height); ctx.stroke();
        }
        ctx.fillText(data.axes[0], left + width / 2, h - 2);
        ctx.fillText(axis, left + width / 2, top - 2);
        ctx.fillStyle = ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        data.rows.forEach((row, i) => {
          const x = left + (xs[i] - lo) * width / (hi - lo);
          const y = top + height * (max - ys[i]) / (max - min);
          if (data.mode === "scatter") ctx.fillRect(x - 1, y - 1, 2, 2);
          else {
            if (!i || row[0] - data.rows[i - 1][0] > data.spacing * 1.01) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            ctx.fillRect(x - 1, y - 1, 2, 2);
          }
        });
        ctx.stroke();
      };
      if (bode) {
        paint(0, 1, 0, "幅值 (dB)", "#097fe2");
        paint(0, 2, height + 15, "相位 (°)", "#9144cf");
      } else if (data.mode === "nyquist") paint(3, 4, 0, data.axes[1], "#087bd4");
      else paint(0, 1, 0, data.axes[1], "#039c95aa");
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, [data]);
  return <canvas ref={ref} aria-label={title} data-mode={data.mode}
    data-count={data.rows.length} style={{width: "100%", height: "100%", display:"block"}}/>;
}
