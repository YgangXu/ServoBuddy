export class Waveform {
  canvas: HTMLCanvasElement;
  cursor: number | null;
  markerX0: number | null;
  markerX1: number | null;
  statsX0: number | null;
  statsX1: number | null;
  playhead: number | null;
  markerControls: boolean;
  highlight: {from: number; to: number} | null;
  viewMode: "fit" | "follow" | "inspect";
  inspect: boolean;
  onMarkers?: (markers: {x0: number | null; x1: number | null}) => void;
  onStatsRange?: (range: {x0: number; x1: number} | null) => void;
  setView(mode: "fit" | "follow" | "inspect"): void;
  setMarker(which: "x0" | "x1", enabled: boolean): void;
  setStats(enabled: boolean): void;
  constructor(
    canvas: HTMLCanvasElement,
    onCursor: (sampleIndex: number) => void,
    axisLabel?: ((sampleIndex: number) => string) | null,
    axisUnit?: "s" | null,
    sampleMarkers?: boolean,
  );
  fit(): void;
  update(frame: unknown, series: unknown[]): void;
  draw(): void;
  close(): void;
}
