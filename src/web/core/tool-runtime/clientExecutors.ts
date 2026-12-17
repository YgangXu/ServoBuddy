/** Local (browser) tool executors — no Dataset / Python dependency. */

export type ClientExecutor = (
  request: Record<string, unknown>,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

const executors = new Map<string, ClientExecutor>();

export function registerClientExecutor(id: string, executor: ClientExecutor): void {
  if (executors.has(id)) {
    throw new Error(`Client executor already registered: ${id}`);
  }
  executors.set(id, executor);
}

export function runClientExecutor(
  handler: string,
  request: Record<string, unknown>,
): Promise<Record<string, unknown>> | Record<string, unknown> {
  const executor = executors.get(handler);
  if (!executor) {
    throw new Error(`未注册客户端执行器：${handler}`);
  }
  return executor(request);
}

/** Ziegler–Nichols / CHR style PID gain suggestions from ultimate gain & period. */
export function computePidGains(input: {
  ku: number;
  pu: number;
  rule: "zn_pid" | "zn_pi" | "chr_0_overshoot" | "chr_20_overshoot";
}): {
  kp: number;
  ki: number;
  kd: number;
  ti: number | null;
  td: number | null;
  rule: string;
  notes: string[];
} {
  const {ku, pu, rule} = input;
  if (!(ku > 0) || !(pu > 0)) {
    throw new Error("Ku 与 Pu 必须为正数");
  }
  let kp = 0;
  let ti: number | null = null;
  let td: number | null = null;
  const notes: string[] = [
    "结果为经验公式建议值，需在实机/仿真中微调。",
  ];

  switch (rule) {
    case "zn_pi":
      kp = 0.45 * ku;
      ti = pu / 1.2;
      td = null;
      notes.push("Ziegler–Nichols PI：Kp=0.45·Ku，Ti=Pu/1.2");
      break;
    case "zn_pid":
      kp = 0.6 * ku;
      ti = pu / 2;
      td = pu / 8;
      notes.push("Ziegler–Nichols PID：Kp=0.6·Ku，Ti=Pu/2，Td=Pu/8");
      break;
    case "chr_0_overshoot":
      kp = 0.6 * ku;
      ti = pu;
      td = pu / 8;
      notes.push("CHR 无超调设定点：保守调节");
      break;
    case "chr_20_overshoot":
      kp = 0.95 * ku;
      ti = 1.4 * pu;
      td = 0.47 * pu;
      notes.push("CHR 约 20% 超调：响应更快");
      break;
    default:
      throw new Error(`未知整定规则：${rule}`);
  }

  const ki = ti && ti > 0 ? kp / ti : 0;
  const kd = td && td > 0 ? kp * td : 0;
  return {kp, ki, kd, ti, td, rule, notes};
}

registerClientExecutor("engineering.pid_gains", request => {
  const ku = Number(request.ku);
  const pu = Number(request.pu);
  const rule = String(request.rule || "zn_pid") as
    | "zn_pid"
    | "zn_pi"
    | "chr_0_overshoot"
    | "chr_20_overshoot";
  const gains = computePidGains({ku, pu, rule});
  return {
    algorithmVersion: "pid-gains/1",
    metrics: {
      kp: gains.kp,
      ki: gains.ki,
      kd: gains.kd,
      ti_s: gains.ti,
      td_s: gains.td,
    },
    metric_entries: [
      {name: "Kp", value: gains.kp, unit: null},
      {name: "Ki", value: gains.ki, unit: "1/s"},
      {name: "Kd", value: gains.kd, unit: "s"},
      {name: "Ti", value: gains.ti, unit: "s"},
      {name: "Td", value: gains.td, unit: "s"},
    ],
    warnings: gains.notes,
    rule: gains.rule,
    resultReference: `pid:${rule}:${ku}:${pu}`,
  };
});
