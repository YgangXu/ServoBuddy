export class Waveform {
  canvas: HTMLCanvasElement;
  cursor: number | null;
  highlight: {from: number; to: number} | null;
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
