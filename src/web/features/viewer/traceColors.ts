const TRACE_PALETTE = ["#00ffff", "#1ae6ff", "#33ccff", "#4db3ff", "#6699ff", "#8080ff", "#9966ff", "#b34dff", "#cc33ff", "#e61aff", "#ff00ff"];

/** MCUViewer 1.1.0 Trace channel colors. A loaded cfg reverses the colormap. */
export function traceChannelColor(index: number, fromCfg: boolean) {
  if (!fromCfg) return TRACE_PALETTE[index] ?? TRACE_PALETTE[0];
  return TRACE_PALETTE[(TRACE_PALETTE.length - 1) - (index % TRACE_PALETTE.length)];
}
