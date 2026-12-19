import {useState} from "react";
import type {DisplayFrame} from "@/services/api/samples";
import {digital} from "@/features/analysis/digitalInterval";
import {analogInterval} from "@/features/analysis/intervalStats";
import {timeBaseFromFrame} from "@/features/analysis/statSamples";
import {numberText, type Mode} from "./plotData";
import {indexSeconds, type Measurement} from "./useMeasurement";

function samplePeriodSeconds(frame: DisplayFrame) {
  const times = frame.sample_times_ns?.filter((stamp): stamp is number => stamp != null) ?? [];
  if (times.length > 1) return (times[times.length - 1] - times[0]) / (times.length - 1) / 1e9;
  return timeBaseFromFrame(frame).period_ns / 1e9;
}

interface Props {
  frame: DisplayFrame | null;
  streaming: boolean;
  statOptions: readonly {name: string; id: string}[];
  values?: number[];
  statError: string;
  mode: Mode;
  measurement: Measurement;
  color?: string;
  onColor?: (color: string) => void;
}

export function StatisticsPanel({frame, streaming, statOptions, values, statError, mode, measurement, color, onColor}: Props) {
  const {statSeries, setStatSeries, selectRange, setSelectRange, statEdges, setStatEdges} = measurement;
  const [threshold, setThreshold] = useState("0");
  const [isDigital, setDigital] = useState(false);
  const statSamples = frame && values
    ? values.flatMap((value,i) => Number.isFinite(value)
      ? [{value, time: indexSeconds(frame, frame.first_sample_index + i)}] : [])
    : null;
  const statName = statOptions.find(item => item.id === statSeries)?.name || "";
  const statReadout = statSamples?.length && frame && statName
    ? analogInterval(
      statSamples,
      selectRange && statEdges ? indexSeconds(frame, statEdges.x0) : 0,
      selectRange && statEdges ? indexSeconds(frame, statEdges.x1) : 0,
      selectRange,
    )
    : null;

  const seconds = (index: number) => frame ? indexSeconds(frame, index) : 0;
  const logic = isDigital && statSamples && frame
    ? digital(statSamples, samplePeriodSeconds(frame), Number(threshold),
      selectRange && statEdges ? [seconds(statEdges.x0), seconds(statEdges.x1)] : undefined)
    : null;
  return <>
    <label>
      statistics
      <select
        aria-label="statistics"
        disabled={streaming || statOptions.length === 0}
        value={statOptions.some(item => item.id === statSeries) ? statSeries : ""}
        onChange={event => {
          setStatSeries(event.target.value);
          setSelectRange(false);
          setStatEdges(null);
        }}
      >
        <option value="">OFF</option>
        {statOptions.map(item => (
          <option key={item.id} value={item.id}>{item.name}</option>
        ))}
      </select>
    </label>
    {statReadout ? (
      <div className="mcu-stats mcu-stats-window" role="dialog" aria-label="Statistics">
        <strong>Statistics</strong>
        <label>
          select range
          <input
            type="checkbox"
            aria-label="select range" disabled={mode !== "Curve"}
            checked={selectRange}
            onChange={event => {
              setSelectRange(event.target.checked);
              if (!event.target.checked) setStatEdges(null);
            }}
          />
        </label>
        <p>
          {color && onColor ? <input type="color" aria-label={"statistics color " + statName} value={color}
            onChange={event => onColor(event.target.value)} /> : null}
          {statName}
        </p>
        <label>signal type<select aria-label="signal type" value={isDigital ? "D" : "A"}
          onChange={e => setDigital(e.target.value === "D")}>
          <option value="A">analog</option><option value="D">digital</option>
        </select></label>
        <p>t0: {statReadout.t0.toFixed(5)}</p>
        <p>t1: {statReadout.t1.toFixed(5)}</p>
        <p>t1-t0: {statReadout.dt.toFixed(5)}</p>
        {logic ? <>
          <label>high threshold<input type="number" step="any" value={threshold}
            onChange={e => setThreshold(e.target.value)} /></label>
          <p>rising {logic.rising} · falling {logic.falling}</p>
          <p>high (s) {logic.high.map(numberText).join(" – ") || "—"}</p>
          <p>low (s) {logic.low.map(numberText).join(" – ") || "—"}</p>
          <p>frequency (Hz) {logic.hz.map(numberText).join(" – ") || "—"}</p>
        </> : <>
        <p>min: {statReadout.min.toPrecision(6)}</p>
        <p>max: {statReadout.max.toPrecision(6)}</p>
        <p>mean: {statReadout.mean.toPrecision(6)}</p>
        <p>stddev: {statReadout.stddev.toPrecision(6)}</p>
        </>}
      </div>
    ) : null}
    {statError ? <p className="mcu-missing">{statError}</p> : null}
    {statSamples?.length === 0 && <p>No valid samples in the current window</p>}
  </>;
}
