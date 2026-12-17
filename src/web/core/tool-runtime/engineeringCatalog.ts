/** Client-side engineering calculators registered into the Tool Registry. */

import type {ToolDefinition} from "./registry";

const pidSchema = {
  schemaId: "pid_gains_parameters",
  version: "1",
  fields: [
    {
      key: "ku",
      label: "极限增益 Ku",
      type: "number" as const,
      required: true,
      min: 1e-9,
      default: 1,
      description: "临界振荡时的比例增益",
    },
    {
      key: "pu",
      label: "振荡周期 Pu",
      type: "number" as const,
      required: true,
      min: 1e-9,
      unit: "s",
      default: 1,
      description: "临界振荡周期",
    },
    {
      key: "rule",
      label: "整定规则",
      type: "enum" as const,
      default: "zn_pid",
      options: [
        {value: "zn_pid", label: "Ziegler–Nichols PID"},
        {value: "zn_pi", label: "Ziegler–Nichols PI"},
        {value: "chr_0_overshoot", label: "CHR 无超调"},
        {value: "chr_20_overshoot", label: "CHR ~20% 超调"},
      ],
    },
  ],
};

export const ENGINEERING_TOOLS: ToolDefinition[] = [
  {
    id: "engineering.pid_gains",
    name: "PID 参数计算器",
    category: "engineering",
    version: "1",
    description: "由临界增益 Ku 与周期 Pu 估算 PID/PI 参数（Ziegler–Nichols / CHR）",
    favorite: true,
    aliases: ["pid", "ziegler", "整定"],
    input: {resource: "none", domains: ["scalar"]},
    parametersSchema: pidSchema,
    outputs: ["scalar_metrics"],
    presentation: {
      defaultLayout: "metrics",
      metricsPanel: true,
      createDerivedSignal: false,
      allowedOverrides: ["metrics"],
    },
    execution: {mode: "client", handler: "engineering.pid_gains"},
    capabilities: {
      requiresChannel: false,
      metricsOnly: true,
    },
    buildRequest: values => ({
      ku: Number(values.ku),
      pu: Number(values.pu),
      rule: values.rule || "zn_pid",
    }),
  },
];
