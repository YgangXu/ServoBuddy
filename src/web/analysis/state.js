/** Mutable workbench session state. Modules read/write through this object. */

export const state = {
  token: null,
  project: null,
  inspection: null,
  comparison: null,
  /** Primary channel used for analysis tools that need one input. */
  channel: null,
  /** channel_id -> true for channels drawn on the time-domain overlay. */
  selectedIds: new Set(),
  /** channel_id -> assigned plot color. */
  channelColors: new Map(),
  result: null,
  datasets: [],
  runs: [],
  /** Session result-table rows (successful analysis presentations). */
  resultRows: [],
  selectedResultIds: new Set(),
  series: [],
  rowStart: 0,
  busy: false,
  generation: 0,
  rowRequest: 0,
  primaryPeriod: 1,
  waveformOffset: 0,
  importState: null,
  listExpanded: {datasets: false, runs: false},
  axisLabel: index => String(index),
};
