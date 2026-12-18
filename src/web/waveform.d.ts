export class Waveform {
  canvas: HTMLCanvasElement;
  cursor: number | null;
  highlight: {from: number; to: number} | null;
  viewMode: "fit" | "follow" | "inspect";
  inspect: boolean;
  setView(mode: "fit" | "follow" | "inspect"): void;
  constructor(
    canvas: HTMLCanvasElement,
    onCursor: (sampleIndex: number) => void,
    axisLabel?: ((sampleIndex: number) => string) | null,
  );
  fit(): void;
  update(frame: unknown, series: unknown[]): void;
  draw(): void;
  close(): void;
}
