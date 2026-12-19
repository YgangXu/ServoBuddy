
# ServoBuddy PRD + SDD 统一主文档（全面整改版）

> **本文档是 ServoBuddy 当前唯一受维护的产品与软件设计基线。**
> 后续 PRD、SDD、DDD、ADR、TDD 内容均在本文件内维护，不再拆分生成其他独立设计文档。
>
> - 文档版本：V1.14-Review（可扩展分析工作台交互架构见 §7.12.6；前端技术栈见 §3.12；A0～A5 实现状态与证据见 §10.3）
> - 修订日期：2026-12-17
> - 修订性质：在 V1.13 六引擎与 React 技术路线之上，原位冻结可扩展分析工作台：工具库入口、五种图形展示模式、AnalysisResult 多视图绑定、动态 Context Inspector、Dataset/DerivedSignal/AnalysisResult/View 四类对象与保存/展示解耦、多页签 Chart Workspace；明确暂停继续堆叠分析按钮式扩展，优先补齐六个基础机制。不改变 D01～D05、Python 后端权威计算边界和既有 REST/SSE 契约
> - 当前状态：**V1.11-Review / Conditional Pass；既有 Gate 1 批准范围仍为 TASK-001；A1 模块级证据见 §10.3；A0 首刀（CSV/TXT/XLSX）范围批准已记入 §15.3，允许按 §7.11.1.0 开工；模块交付和最终发布分别按 Gate 2、Gate 3 执行**
> - 产品决议 D01～D05：保持用户已确认状态，不擅自修改
>
> **重要：**本文档中的 `CONFIRMED` 仅用于用户已明确确认的决议；`PROPOSED` 为待评审建议；`VALIDATE` 为必须通过原型/测试验证的事项；`ACCEPTED` 只能在评审记录和验收证据齐备后使用。本文不会把尚未验证的性能数字或技术选型伪装成已冻结事实。

---

# 0. 文档治理与唯一事实来源

## 0.1 唯一文档原则

本文件是 ServoBuddy 当前唯一维护的 PRD + SDD 主文档。所有修订均直接更新本文件中的对应章节：

- PRD：产品范围、用户场景、需求、优先级和验收目标。
- SDD：总体架构、运行部署、模块边界和跨模块契约。
- DDD：领域模块详细设计。
- ADR：架构决策与状态。
- TDD：原型验证、性能测试、兼容性和验收证据。
- Decision Register：未决问题、责任人、临时决策和关闭证据。

不再创建独立的 PRD.md、SDD.md、DDD-xxx.md、ADR 文件或 TDD 文件。代码仓库可以有源码、测试和机器可读 Schema；这些属于产品实现资产，不属于另行维护的设计文档。

维护要求：
- 用户确认的产品决议只能在明确变更批准后修改。
- 每次修订直接更新本文件，不新增平行 PRD/SDD/DDD/ADR/TDD 文档。
- 新需求先进入第 2 章需求表；架构决策进入第 14 章；未决项进入第 15 章。
- 契约变化必须同步更新第 5 章、对应模块详细设计和测试要求。
- 任何 `PROPOSED` / `VALIDATE` 项不得在没有证据时改为 `ACCEPTED`。
- 任何性能目标必须记录测试环境、负载、结果和测试证据。
- 任何模块不得自行定义与本文件冲突的 ID、Task、Dataset、Artifact、Event 或 Error 结构。
- 正式编码以 Gate 1 批准为前提；模块合并及进入下一依赖阶段须满足对应 Gate 2，最终发布须通过 Gate 3。
- 本文件是唯一设计文档主线；代码仓库中的 JSON Schema、OpenAPI、自动化测试属于实现契约和验证资产，不构成第二份设计文档。

## 0.2 文档内部优先级

当本文不同章节出现冲突时，按以下优先级解释：

1. 第 0～15 章中明确标记为 CONFIRMED / ACCEPTED 的决议和契约。
2. 同一主题中更具体的接口、状态机和验收条款。
3. 示例、候选技术和说明性文字。

发现冲突时，直接修改对应原文并同步相关表格、契约和测试要求；不得保留两套并行定义，也不得要求实现人员自行判断。

## 0.3 状态定义

| 状态 | 含义 | 使用条件 |
|---|---|---|
| CONFIRMED | 用户已明确确认 | 有明确用户决议 |
| ACCEPTED | 工程评审通过 | 有评审日期、结论和证据 |
| PROPOSED | 设计建议 | 尚未批准 |
| VALIDATE | 待原型或测试验证 | 需要测试报告或数据 |
| BLOCKED | 被未决问题阻塞 | 有明确阻塞项 |
| DEFERRED | 已决定后移 | 有目标阶段 |
| REJECTED | 已否决 | 保留否决理由 |
| SUPERSEDED | 已被新决议替代 | 指向替代条款 |

## 0.4 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| V1.0 | 2026-12-16 | 原 PRD + SDD 扩展合订本 |
| V1.1-Review | 2026-12-16 | 第一轮全面整改；统一 MVP 分期、核心契约、安全、NFR、AI 工作流和开发准入门禁 |
| V1.2-Review | 2026-12-16 | 按审查意见原位修订 Dataset、Task、Artifact、Event、API、安全、AI Provider、性能基准和恢复契约；合并重复章节，删除旧版 PRD/SDD/DDD 历史副本 |
| V1.3-Review | 2026-12-16 | 修订 Dataset pending/Manifest/CRC/容器布局、回放与导出 API、ExperimentRun/Agent Run 端点、Task/Event 命名、版本并发控制、Outbox 测试、质量码分层、备份范围和准入测试；补全文档尾部 |
| V1.4-Review | 2026-12-16 | 重构产品分期与总体架构：MVP-1 纳入 GD32G553 只读观测；新增 Hardware & Firmware、Probe/Debug、Firmware Symbols、统一 DataSource Adapter、MCP Tool Adapter 和 Evidence-first 契约；明确不继承 McuBuddy 代码结构与模块耦合 |
| V1.5-Review | 2026-12-16 | 深化第 3～5 章架构审查：明确领域数据唯一写入方、Asset Catalog 投影定位、跨模块命令/查询/事件边界、跨模块事务与 Outbox/Saga 规则；修正模块依赖图；补充 ID 边界、跨领域快照不变量和架构自动化测试；修复第 4 章重复编号 |
| V1.6-Review | 2026-12-16 | 深化 MVP-0 Data Engine / Dataset / Monitor 的 DDD：定义 Adapter Batch、Normalizer/Validator、Fan-out、队列隔离、批次原子性、Stream 与 Dataset 独立生命周期、录制/Finalize/恢复、内存预算、背压、显示降采样、Replay/Analysis 快照及对应自动化测试 |
| V1.7-Review | 2026-12-16 | 深化 MVP-0 后端执行闭环：细化 Task Attempt/Lease/Worker Pool/重试/取消；补充 ToolInvocation、Agent Plan 与 Context Resolver；定义 Artifact staging/Hash/原子提交/恢复；明确 Statistics/FFT 输入输出和固定测试向量；补充 API 幂等、分页、SSE 重连、错误语义及专项验收用例 |
| V1.8-Review | 2026-12-16 | 补齐 TaskAttempt 持久化结构与优先级/取消字段；完善 AnalysisRun 与 Task 一对一快照关系；补齐 Analysis Run、Tool Invocation、SSE Ticket API 及请求/响应契约；扩展对应 API 自动化验收用例和 Schema 冻结清单 |
| V1.9-Review | 2026-12-16 | 完成前端工作区与交互体系设计：前端分层和 Feature 边界、Workspace/Panel/Layout Contract、状态所有权、导航与恢复、Design System、Chat UI Command、Artifact Viewer/Task Center、Monitor DisplayFrame/Renderer、Live/Replay 交互语义；增加 UI P0 需求、NFR、ADR、未决项和 E2E 测试门禁 |
| V1.10-Review | 2026-12-16 | 原位扩展基础数据分析工作台：统一 Signal/DerivedSignal/AnalysisResult 语义，补齐时域统计、FFT/PSD/ASD、数学运算、滤波、相关性、重采样和数据对比；明确分析工作台布局、算法参考测试、数值容差、分阶段交付与 Gate 2 验收；暂缓 AI 实现优先级但保留产品范围 |
| V1.10-A1 | 2026-12-16 | 记录 A1 实现状态：Dataset Query Port、Signal Reference、quality_policy、时域统计（含 median/skewness/kurtosis_excess 与显式 variance_mode）、AnalysisResult metric_entries；固定向量测试 SB-M0-ANL-002/004/017；未宣称 A2～A5 完成 |
| V1.11-Review | 2026-12-16 | 新增 Data Import & Normalization A0：定义文件 Adapter、结构识别、导入预览与人工映射、单位/时间轴校验、原始来源追溯、标准 Dataset 生成条件及异步/多速率边界；增加需求、模块契约和测试门禁 |
| V1.11-A0-Decisions | 2026-12-16 | 冻结 A0 实施决议：首刀 CSV/TXT/XLSX；复用 uniform float32 Profile + `source.type=import`；均匀容差；`dataset.import` Task；精度/单位/缺失值/时间默认策略；MAT/NPY 顺延 A0.1 |
| V1.11-A0-Gate | 2026-12-16 | §15.3 记录 A0 首刀范围批准（产品/架构）；获准按 §7.11.1.0 正式编码 CSV/TXT/XLSX；不含 A0.1；Gate 2 仍须 SB-M0-IMP-* 证据 |
| V1.12-A0A5 | 2026-12-16 | 记录 A0～A5 实现状态与测试证据（§10.3）：A2 窗函数/Welch/峰值/THD/频带/SNR/STFT；A3 微积分、FIR/IIR/Notch、重采样、相关、信号运算与派生 Dataset（`source.type=derived` + derivation，§7.12.4.1，待评审确认）；A4 中文工作台与导入向导；A5 时间对齐对比、误差指标、工作流与重跑。修复：常量序列偏度/峰度返回未定义、导入时间戳 float32 精度丢失。Gate 2 仍待评审 |
| V1.13-Frontend-Architecture | 2026-12-17 | 冻结 React + TypeScript + Vite 技术栈及 TanStack Query / Zustand 状态分工；新增 §3.12 前端目录边界、Workspace/Tool/Visualization/Result/Resource/Inspector 六引擎、ChartSpec、渐进迁移和前端验收门禁；保留 Python 后端、REST/SSE、现有 Waveform 与 D01～D05。此修订为设计基线，不代表代码迁移或 Gate 2 已完成 |
| V1.14-Extensible-Workbench | 2026-12-17 | 产品确认：固定「左数据/中波形/右参数/下结果」五区不足以支撑工具持续扩展。扩展 §7.12.6 与 §3.12：工具库（分类/搜索/收藏）+ Schema 驱动动态参数检查器 + 多图形 Chart Workspace + 与 AnalysisResult 绑定的 Result Inspector + 数据资源树；定义 Overlay/Stack/Focus/Grid/Metrics 五种展示模式；明确 Dataset、DerivedSignal、AnalysisResult、View 四类对象及保存与展示解耦。现有五区实现视为过渡脚手架。此修订为设计基线，不代表工作台重构或 Gate 2 已完成 |
| V1.15-Import-Wizard | 2026-12-17 | 产品补充（不改写 2026-12-16 冻结的首刀表）：导入向导覆盖说明行、表头行、数据起始行、无表头列名、无时间列时的显式采样率、s/ms/μs/ns、转置、多时间列择一、非均匀识别并标记、缺失值与通道单位；多文件可分别导入，或在表头一致时追加合并。对齐与重采样仍只生成派生 Dataset。MAT v4/v5/v7（不含 v7.3/HDF5）纳入该向导。NPY/NPZ 仍属 A0.1 |
| V1.16-Viewer-Pages | 2026-12-18 | 顶层页面按 MCUViewer 1.1.0 拆成 Var Viewer 与 Trace Viewer，布局跟源码。分析以及以后的产品页面单独存在，不并进这两页。Trace 页在没有 SWO 数据前只放设置、指标和通道，不造样本。见 §3.12.11 |
| V1.17-Var-Viewer-Ops | 2026-12-19 | Var Viewer 的采样率、Max points、Max view points、日志和 GDB 命令可改。探针设置可改，只发现设备，不连接、不读写目标。File、Import Variables、Variable Edit 和图树右键跟 MCUViewer 1.1.0。见 §3.12.11 |
| V1.18-Var-Viewer-Post | 2026-12-19 | Variable Edit 的 shift、mask 和定点解释作用到曲线、statistics 和 CSV。Copy 复制这些设置。update from *.elf 关闭后，地址更新不再改这个变量。帮助说明、New 子菜单和定点 base 的 select... 跟 MCUViewer 1.1.0。见 §3.12.11 |
| V1.19-Var-Viewer-Types | 2026-12-19 | 离线读取 *.elf 的 DWARF，类型跟 MCUViewer 1.1.0 的 GDB ptype 名称，并展开结构体成员。表的 Read value 可切换 dec、hex、bin。日志 CSV 表头为 time,。见 §3.12.11 |
| V1.20-Var-Viewer-Gaps | 2026-12-19 | 导入符号可拖到图上。Update 找不到的符号显示 NOT FOUND!。重新打开工程后仍可用已记住的 *.elf。日志写成 logfile.csv，列为当前组可见图的序列。RUNNING 时可导出当前图 CSV。见 §3.12.11 |
| V1.21-Var-Viewer-Probe | 2026-12-19 | 选定探针序列号后，Var Viewer 的 START 做只读内存采样。未选序列号时仍走仿真。读取失败时 STOPPED 显示错误。日志按 MCUViewer 解释写入。写值仍关闭。见 §3.12.11 |
| V1.22-Var-Viewer-HSS | 2026-12-19 | 菜单显示实测平均采样率。JLINK 可读取目标名。JLINK HSS 走高速采样读取。写值仍关闭。见 §3.12.11 |
| V1.23-JLink-Trace | 2026-12-19 | JLINK 在本机有库时用库列序列号、选目标名、做 NORMAL、HSS 和 SWO。Trace Viewer 按 MCUViewer 解码 ITM 并画启用通道。ST-LINK 在本机有 libstlink 时读取 SWO。没有探针时不造样本。写值仍关闭。见 §3.12.11 |
| V1.24-Viewer-Time | 2026-12-19 | Trace Viewer 使用与 Var Viewer 相同的 File 菜单。JLINK HSS 的曲线、统计、CSV 和日志使用探针时间戳，单位微秒。Dataset 仍按采样周期记录。写值仍关闭。见 §3.12.11 |
| V1.25-Viewer-GDB | 2026-12-19 | Import variables 和 Update variable addresses 调用 Acquisition Settings 里保存的 GDB command。本机按 MCUViewer 1.1.0 执行 `info variables`、`ptype` 和 `p /d &name`，并展开结构体成员。GDB 不可用或读不出符号时，仍用离线符号和 DWARF。写值仍关闭。见 §3.12.11 |
| V1.26-Viewer-Sample-List | 2026-12-19 | 选定探针后，START 只读取当前组可见图上的可见序列，以及 XY 的 X 轴和定点 base。写值仍关闭。见 §3.12.11 |
| V1.27-Viewer-GDB-Path | 2026-12-19 | GDB command 最长 512。路径里的空格用引号包住，服务仍按参数列表启动，不经过 shell。见 §3.12.11 |
| V1.28-Viewer-About | 2026-12-19 | Help 的 About 显示 ServoBuddy、version 0.1.0、当前提交哈希和 copy，以及 Releases 和 Done。见 §3.12.11 |
| V1.29-Trace-Statistics | 2026-12-19 | Trace Viewer 在停止后提供 MCUViewer 的 statistics。模拟通道显示 t0、t1、t1-t0、min、max、mean、stddev。数字通道显示 Lmin、Lmax、Hmin、Hmax、fmin、fmax。select range 使用图上可拖动的区间，通道 markers 仍单独开关。见 §3.12.11 |
| V1.30-Viewer-New-Variable | 2026-12-19 | Add variable 和右键 New 按 MCUViewer 加入 `-newN`，默认地址 0x20000000，类型 unknown。列表为空时也可以加。仿真通道显示稳定地址和类型 float。见 §3.12.11 |
| V1.31-Viewer-Empty-Plot | 2026-12-19 | 第一张 `new plot0` 和后来新建的图一样，序列从空开始。变量要拖到图上才出现。见 §3.12.11 |
| V1.32-Trace-Project | 2026-12-19 | Trace Viewer 的设置、探针和通道随工程保存。Variable Edit 按变量宽度限制 shift 和 fractional bits。Preferences 的 font size 按 MCUViewer 以 0.005 调整。见 §3.12.11 |
| V1.33-Viewer-Cfg | 2026-12-19 | File 的 Open 可以打开 MCUViewer 1.1.0 的 *.cfg。变量、图、图组、采集设置和 Trace 设置读进当前工程。保存仍用 *.servo.json。见 §3.12.11 |
| V1.34-Viewer-Cfg-Save | 2026-12-19 | 打开 MCUViewer *.cfg 后，Save 和 Ctrl+S 写出同一份 *.cfg。表的 Read value 格式按图上的序列保存。工程保留 cfg 里的 *.elf 路径。见 §3.12.11 |
| V1.35-Viewer-Cfg-Table | 2026-12-19 | 打开 MCUViewer *.cfg 后，变量表只列出该工程的变量。新建工程仍显示仿真通道。见 §3.12.11 |
| V1.36-Viewer-Cfg-Elf | 2026-12-19 | 打开 *.cfg 后，Import 和 Update 在浏览器还没有这份 *.elf 时先请用户选择该文件，再列出或更新符号。见 §3.12.11 |
| V1.37-Viewer-Colors | 2026-12-19 | 图序列列表和 Statistics 里改颜色会改该变量的颜色，曲线跟着变。RUNNING 时未采样的序列禁用。Trace 通道按 MCUViewer 1.1.0 着色，打开 cfg 后颜色表反向。见 §3.12.11 |
| V1.38-Trace-Layout | 2026-12-19 | Trace Viewer 的菜单不显示 sampling。第一张可见 Trace 图更高，并在上方标出时间。见 §3.12.11 |
| V1.39-Bar-Labels | 2026-12-19 | Bar 图的数值按 MCUViewer 显示 5 位小数。空图提示使用英文。见 §3.12.11 |
| V1.40-Curve-Time | 2026-12-19 | Var Viewer 曲线横轴按 MCUViewer 使用秒，并标 time[s]。分析页仍用原来的时间单位。见 §3.12.11 |
| V1.41-Sample-Markers | 2026-12-19 | Var Viewer 的曲线和 XY 图按 MCUViewer 在每个样本上画圆点。分析页波形不画这些点。见 §3.12.11 |
| V1.42-Trace-Ticks | 2026-12-19 | Trace Viewer 第一张可见图在上方标出时间刻度。见 §3.12.11 |
| V1.43-Empty-Curve | 2026-12-19 | 还没有样本时，Var Viewer 曲线按 MCUViewer 显示横轴 -1 到 10 秒，纵轴 -0.1 到 0.1。见 §3.12.11 |
| V1.44-Empty-XY | 2026-12-19 | 还没有成对样本时，XY 图按 MCUViewer 显示横轴 -1 到 10，纵轴 -0.1 到 0.1。见 §3.12.11 |
| V1.45-Probe-Write | 2026-12-19 | 用户批准后，Var Viewer 表格 Write value 在 RUNNING 且探针会话进行时按 MCUViewer 写入变量内存。擦除和下载在停止采集并确认后执行。AI 工具仍不开放物理写入。见 §3.12.11 |
| V1.46-Table-XY-Write | 2026-12-19 | 表格列为 Name、Address、Read value、Write value。XY 图横轴标出 X 变量名。仿真采集 RUNNING 时，Write value 改写该仿真通道的后续样本。见 §3.12.11 |
| V1.47-Viewer-Names | 2026-12-19 | Var Viewer 的曲线、表格、XY 图和 Write value 使用变量名，不附加单位。曲线图例单击切换显示，右键打开样式。见 §3.12.11 |
| V1.48-Viewer-English | 2026-12-19 | Var Viewer 与 Trace Viewer 的可见标签、帮助和错误提示跟 MCUViewer 使用英文。曲线图例叠在图内。分析页仍用原来的中文。见 §3.12.11 |
| V1.49-Viewer-Layout | 2026-12-19 | 曲线、柱状图和 XY 图的标题居中画在图内。柱状图纵轴为 Value，横轴刻度是序列名。新建工程的 Trace 通道默认可见，并画出空图。见 §3.12.11 |
| V1.50-Table-Unsampled | 2026-12-19 | 表格 Read value 在变量还没有被这次启动采样时显示 -。采样列表在 START 时确定，RUNNING 期间保持。见 §3.12.11 |
| V1.51-Viewer-Ops | 2026-12-19 | Copy 按 MCUViewer 生成 `名字_copy_N`，复制 tracked name、address、type、shift 和定点类型，颜色重新随机。Import 之后立即 Update。logfile.csv 行尾不保留逗号。New 和 Quit 的保存询问有 Yes、No、Cancel。Var Viewer statistics 只显示模拟量；未选区间时 t0、t1、t1-t0 显示 0。新建 Trace 通道的模拟类型默认 float。RUNNING 时仍可改 alias、domain 和 type。见 §3.12.11 |

---

# 1. 产品决议与范围基线

## 1.1 产品定位（保持）

ServoBuddy 是面向伺服控制研发的通用工程平台，产品交互为 **AI Chat + 实时可视化工程工作区**。它不是聊天机器人外壳，也不是单一波形工具，而是把算法、数据、仿真、设备、数字孪生和教材知识组织成可追溯研发工作流的平台。

## 1.2 已确认决议 D01～D05（不得擅自变更）

| ID | 决议 | 状态 |
|---|---|---|
| D01 | 本地 Web + 本地服务，后续 Tauri 封装 | CONFIRMED |
| D02 | 先离线和交互仿真，后续实时仿真及 HIL | CONFIRMED |
| D03 | ServoLib 独立仓库，ServoBuddy 通过版本依赖接入 | CONFIRMED |
| D04 | 支持读取教材内容、公式、图片和交互实验资源 | CONFIRMED |
| D05 | 先完成模拟器，再接入 GD32G553 | CONFIRMED |

## 1.3 产品愿景与交付范围分离

完整产品愿景保留通用伺服研发平台的全部能力；阶段划分只决定实现顺序，不代表缩减产品方向。ServoBuddy 面向电机、伺服、运动控制和嵌入式控制研发，统一覆盖真实硬件、离线数据和虚拟仿真。基础数据分析工作台采用专业完整型定位，优先保证数值定义、计算准确性和可重复验证，再扩展图表交互与分析工作流。

### MVP-0：模拟器驱动的最小可运行闭环（首个开发目标）

目标：先不依赖真实 MCU，验证本地平台围绕模拟伺服数据完成“数据源接入—实时监控—记录—回放—分析—报告—恢复”的完整闭环，同时建立后续真实硬件可复用的 DataSource、Variable、Stream、Dataset 和 Tool Contract。

**MVP-0 必须包含：**

1. 本地启动器、后端健康检查和基础诊断。
2. Workspace / Project 创建、打开和持久化。
3. Simulator Adapter、变量发现和统一 DataSource 接口。
4. Monitor 多通道实时波形、基础缩放/平移。
5. 原始数据记录为 Dataset，支持完整/不完整状态。
6. Dataset 查询、回放和基础导出。
7. AI Chat 对项目、变量和 Dataset 的只读上下文理解。
8. AI 调用只读分析工具（摘要、统计；FFT 按 §10.3 验证结果纳入）。
9. 生成并保存分析报告 Artifact。
10. 应用重启后 Project、Dataset、Task、Artifact 可恢复。
11. 本地 API 安全、审计日志和错误呈现。
12. Hardware/DataSource Adapter 的接口边界和契约测试夹具；MVP-0 不要求真实 Probe 驱动。

**当前开发优先级调整（不改变产品决议 D01～D05）：**

现阶段暂停 AI Chat / Agent 的新增业务功能开发，不删除其 MVP-0 产品需求、契约或最终验收要求。当前优先完成 Data Engine / Dataset / Monitor 的可靠性，并将基础 Analysis Service 与 Analysis Workbench 作为紧随其后的重点开发方向。AI Provider、Agent 工作流和报告自动生成待基础分析能力稳定后再推进；不得为等待 AI 而阻塞独立的分析模块开发。

基础分析相关能力按 A0～A5 分阶段交付：A0 外部数据导入与标准化（决议见 §7.11.1.0）是吃外部文件时的前置能力；已有 Simulator Dataset 的 A1 可不阻塞于 A0 编码完成。顺序上优先合入/稳定 A1，随后批准并实施 A0 首刀，再进入 A2。A0 首刀范围批准已记入 §15.3（V1.11-A0-Gate）；Gate 2 仍须 SB-M0-IMP-* 证据。

**MVP-0 明确不做：**

- 真实硬件连接、真实 MCU 调试会话和物理设备写操作。
- 完整 HIL、硬实时仿真。
- 多 Agent 协作。
- 云端团队协作和远程设备控制。
- 完整三维数字孪生。
- 大而全的自动辨识算法库。
- 系统辨识与控制系统专用频率响应分析（Bode、Nyquist、Nichols、开环/闭环、灵敏度等）及控制器设计；列入后续独立规划，不属于本轮基础分析工作台。
- 复杂可视化建模画布。
- 未经验证的高采样率全量浏览器推流。

### MVP-1：真实硬件只读观测与研发工具链扩展

MVP-0 通过验收后，优先打通一条最小真实硬件链路，再扩展仿真、算法和知识能力：

1. Hardware Session 与 Probe Adapter 最小框架；首个目标为 GD32G553 + J-Link（具体探针型号、驱动和接口以硬件验证结果为准）。
2. 固件 ELF/DWARF 符号解析与变量发现；SVD 外设描述作为可选元数据输入。
3. 真实硬件只读变量采集，通过统一 DataSource 接口进入 Monitor / Dataset；不得为硬件单独复制一套 Monitor。
4. UART / RTT / SWO 等诊断通道按 Adapter 插件接入；按目标 MCU、调试器和固件能力逐项验证。
5. MCP Tool Adapter：将已注册的应用用例暴露给 AI；MCP 仅为工具接入协议，不作为领域层或硬件驱动层。
6. ServoLib 最小 ABI 接入和算法资产版本追溯。
7. 离线/交互仿真最小模型集、Model Specification v0 和求解器验证。
8. MotorControl 教材读取、公式/图片/SVG 展示及 Knowledge Reference。
9. 基础 Digital Twin：设备树、参数映射、参数来源和版本。
10. 实测/仿真结果对比、参数辨识候选结果及人工审核流程。

**MVP-1 硬件安全边界：**用户于 2026-12-19 批准打开表格 Write value、写变量内存、擦除和下载。写变量只在 RUNNING 时执行。探针会话按 MCUViewer 1.1.0 的 `getRawFromDouble` 和 `writeMemory` 写入。仿真采集 RUNNING 时，Write value 改写该仿真通道的后续样本。擦除和下载必须先停止采集，并由用户确认。改变控制模式、启动电机，以及 AI 工具的物理写入仍关闭。

### V2.0 及以后

- 更多 MCU、调试器、Probe 和通信协议。
- 经安全评审的固件下载、参数写入和设备控制工作流。
- 实时仿真、HIL 和多轴耦合模型。
- 高级数字孪生、自动辨识、优化和自动化研发流程。
- Tauri 桌面封装及团队协作能力。

**D05 的含义：**先完成模拟器闭环，再接入 GD32G553。该原则不要求把真实硬件推迟到 V2.0；模拟器闭环通过后，GD32G553 只读观测进入 MVP-1。MVP-0 不因硬件未接入而阻塞，也不得把“模拟器先行”误解为取消硬件路线。

## 1.4 MVP-0 端到端验收场景

**主成功路径：**

1. 用户启动 ServoBuddy，Launcher 检查运行环境并启动本地服务。
2. 用户创建 Project。
3. 用户选择 Simulator DataSource 并连接。
4. 系统发现变量，用户选择通道并开始订阅。
5. Monitor 显示实时波形；UI 降采样不改变原始记录。
6. 用户启动录制，Data Engine 将原始数据写入 Dataset。
7. 用户停止录制，系统校验文件、Manifest、样本数和 Checksum，完成 Dataset。
8. 用户在 Chat 中要求分析该 Dataset。
9. Agent 解析当前 Project/Dataset 上下文，调用只读分析工具。
10. Task 记录输入快照、执行状态和结果。
11. 系统生成报告 Artifact，并建立其与 Dataset、Task、Agent Run 的关联。
12. 用户关闭并重新启动应用。
13. Project、Dataset、Task、Artifact 可重新打开，报告引用仍然有效。

**必须覆盖的异常路径：**

- Simulator 连接失败或运行中断。
- 变量 Schema 不匹配。
- 数据序号跳变或时间戳异常。
- 写盘失败、缓存溢出或进程异常退出。
- 用户关闭浏览器但后端仍在录制。
- AI 工具超时、返回错误或输出 Schema 不合法。
- 报告生成失败但 Dataset 仍完整。
- 应用重启时发现未完成 Dataset 或 RUNNING Task。
- 文件缺失、Checksum 不一致或数据库引用失效。

---

# 2. 需求体系与优先级

## 2.1 编号规则

- `PRD-CORE-NNN`：项目和资产基础。
- `PRD-MON-NNN`：Monitor / Data Engine。
- `PRD-AI-NNN`：AI Assistant / Agent。
- `PRD-SIM-NNN`：Simulation。
- `PRD-SERVO-NNN`：ServoLib。
- `PRD-TWIN-NNN`：Digital Twin。
- `PRD-KNOW-NNN`：Knowledge。
- `PRD-DEP-NNN`：Deployment。
- `PRD-SEC-NNN`：Security。
- `PRD-NFR-NNN`：非功能需求。
- `PRD-UI-NNN`：前端工作区、交互面板和可视化体验。
- `PRD-ANL-NNN`：基础数据分析、数值计算、信号处理和分析工作台。
- `PRD-IMP-NNN`：外部文件导入、结构识别、映射、标准化与来源追溯。

## 2.2 MVP-0 P0 需求清单

| ID | 需求 | 验收要点 | 阶段 |
|---|---|---|---|
| PRD-CORE-001 | 创建、打开、归档 Project | 重启后项目可恢复；归档不破坏引用 | MVP-0 |
| PRD-CORE-002 | 资产关联 | Project、Dataset、Task、Artifact 关系可追溯 | MVP-0 |
| PRD-CORE-003 | 稳定 ID | 资产 ID 不依赖名称/路径；唯一性测试通过 | MVP-0 |
| PRD-MON-001 | Simulator 接入 | 连接、断开、发现变量和错误状态可见 | MVP-0 |
| PRD-MON-002 | 实时波形 | 固定基准负载下满足 NFR 指标 | MVP-0 |
| PRD-MON-003 | 数据录制 | 原始样本、序号、时间基准、质量标记可保存 | MVP-0 |
| PRD-MON-004 | Dataset 完成校验 | 文件、Manifest、Schema、计数、Hash 一致 | MVP-0 |
| PRD-MON-005 | 回放 | 可按时间轴读取原始数据并重建波形 | MVP-0 |
| PRD-AI-001 | Chat 工程上下文 | Agent 能识别 Project/Dataset 的明确引用 | MVP-0 |
| PRD-AI-002 | 只读分析 + 受控派生资产写入 | 仅允许白名单工具在当前 Project 创建新的报告/图表/频谱/导出 Artifact；禁止修改源 Dataset、正式参数和设备配置；越权写入被拒绝并审计 | MVP-0 |
| PRD-AI-003 | 任务状态 | Agent Run 与 Task 状态独立且可追踪 | MVP-0 |
| PRD-AI-004 | 报告产物 | Artifact 可重新打开并追溯输入 Dataset | MVP-0 |
| PRD-DEP-001 | 本地服务健康管理 | health/ready/version 状态准确 | MVP-0 |
| PRD-DEP-002 | 重启恢复 | 数据库和文件资产引用一致 | MVP-0 |
| PRD-SEC-001 | 本地 API 保护 | 未授权请求、非法 Origin 和 CSRF 请求被拒绝 | MVP-0 |
| PRD-SEC-002 | L3 物理控制 | AI 工具仍无可调用的物理写入。用户界面可按 §3.12.11 写变量、擦除和下载 | MVP-1 |
| PRD-UI-001 | 应用工作区 Shell | 项目导航、主工作区、AI Chat、任务/连接状态入口可用 | MVP-0 |
| PRD-UI-002 | 工作区面板管理 | 面板打开、关闭、聚焦、分栏/标签切换；布局重启后恢复 | MVP-0 |
| PRD-UI-003 | Chat 与工程上下文联动 | Chat 可引用当前 Project/Dataset/Channel；资源跳转可定位到对应面板 | MVP-0 |
| PRD-UI-004 | Monitor 交互 | 通道选择、显示/隐藏、缩放/平移、游标读数和质量状态可见 | MVP-0 |
| PRD-UI-005 | 采集与显示状态区分 | 暂停显示不停止采集/录制；停止录制不隐式断开 Stream | MVP-0 |
| PRD-UI-006 | Artifact Viewer | 已完成报告/图表可从资产列表和 Chat 结果重新打开 | MVP-0 |
| PRD-UI-007 | Task Center | 长任务状态、进度、错误和取消能力可见且与后端状态一致 | MVP-0 |
| PRD-UI-008 | UI 状态恢复 | 工作区布局和选中资源可恢复；运行态连接/任务按后端真实状态重建 | MVP-0 |
| PRD-ANL-001 | 统一分析输入与结果快照 | AnalysisRun 固定 Dataset Hash、通道、样本窗口、质量策略、参数和算法版本 | MVP-0 / A1 |
| PRD-ANL-002 | 时域统计与测量 | 统计定义、单位、有效样本计数和边界行为有固定参考测试 | MVP-0 / A1 |
| PRD-ANL-003 | 频谱分析 | FFT、幅值/相位谱、PSD、ASD、窗函数和 Welch 参数可追溯且通过数值验证 | MVP-0 / A2 |
| PRD-ANL-004 | 数学运算与信号处理 | 微分、积分、滤波、去均值/趋势、归一化和重采样定义明确并通过参考测试 | MVP-0 / A3 |
| PRD-ANL-005 | 信号关系与数据对比 | 自/互相关、同一 Dataset 多通道运算和时间对齐可追溯；跨 Dataset 比较在 A5 交付 | MVP-0 / A3-A5 |
| PRD-ANL-006 | 分析工作台 | 工具库入口、动态参数检查器、多图形工作区、联动游标、结果表、布局恢复；展示模式与数据类型兼容 | MVP-0 / A4+ |
| PRD-ANL-007 | 分析流程与结果管理 | Dataset / DerivedSignal / AnalysisResult / View 分管；Artifact、工作流可重复执行；保存与展示解耦 | MVP-0 / A5 |
| PRD-ANL-009 | 可扩展工具注册 | 新算法以 Tool Registry + Parameter Schema + 默认展示策略接入，不改工作台骨架 | MVP-0 / A4+ |
| PRD-ANL-008 | 算法准确性门禁 | 每个算法有解析/参考向量、边界测试、容差和版本记录 | MVP-0 / A1-A5 |
| PRD-IMP-001 | 常见工程文件导入 | A0 首刀：CSV/TXT、XLSX；A0.1：MAT v4/v5/v7、NPY/NPZ。按版本矩阵验证 | MVP-0 / A0 |
| PRD-IMP-002 | 非规范结构识别 | 编码、分隔符、表头、数据区域、Sheet、行列方向及候选时间列识别 | MVP-0 / A0 |
| PRD-IMP-003 | 导入预览与人工映射 | 用户可确认数据区域、时间列、通道列、单位、dtype 和转置 | MVP-0 / A0 |
| PRD-IMP-004 | 时间轴与采样校验 | 识别均匀/非均匀、重复/倒序/缺失时间戳和多速率分组，不擅自重采样 | MVP-0 / A0 |
| PRD-IMP-005 | 单位与数值类型 | 保留原始单位；白名单单位可显式换算；数值落到 float32 的规则见 §7.11.1.0 | MVP-0 / A0 |
| PRD-IMP-006 | 来源追溯与复现 | 原文件 Hash、映射快照、Adapter 版本和导入诊断可追溯 | MVP-0 / A0 |
| PRD-IMP-007 | 标准 Dataset 生成 | 仅兼容既有 Dataset Profile 的数据可生成 complete Dataset；否则保留 ImportAsset | MVP-0 / A0 |
| PRD-IMP-008 | 导入安全与资源控制 | 文件、路径、压缩比、维度、内存和解析时间受控；不执行宏/脚本 | MVP-0 / A0 |

## 2.3 MVP-1 / 后续需求

| ID | 需求 | 阶段 |
|---|---|---|
| PRD-DEV-002 | Probe Adapter 与 Hardware Session 生命周期 | MVP-1 |
| PRD-DEV-003 | ELF/DWARF 变量发现；SVD 外设描述适配 | MVP-1 |
| PRD-DEV-004 | UART/RTT/SWO 诊断数据源 Adapter | MVP-1 |
| PRD-AGENT-003 | MCP Tool Adapter；仅暴露应用层注册用例 | MVP-1 |
| PRD-SERVO-001 | ServoLib 版本锁定和 C ABI 接入 | MVP-1 |
| PRD-SIM-001 | Model Specification v0 | MVP-1 |
| PRD-SIM-002 | 离线仿真和可重复执行 | MVP-1 |
| PRD-KNOW-001 | 教材章节、公式和图片读取 | MVP-1 |
| PRD-KNOW-002 | SVG/HTML 交互资源安全呈现 | MVP-1 |
| PRD-TWIN-001 | 设备树和参数映射 | MVP-1 |
| PRD-TWIN-002 | 参数辨识候选值及校准审批 | MVP-1 |
| PRD-DEV-001 | GD32G553 只读设备接入（Probe / Firmware Symbols / Variable Discovery / Monitor） | MVP-1 |
| PRD-SIM-003 | 实时仿真与 HIL | V2+ |
| PRD-SEC-003 | 受控设备写入能力 | 单独安全评审后 |

## 2.4 需求验收用例规则

每条 P0 需求必须绑定测试用例，测试用例至少包含：

- Test ID。
- 关联 Requirement ID。
- 软件版本 / Commit。
- 操作系统、CPU、内存、浏览器版本。
- 测试数据和数据规模。
- 前置条件。
- 主步骤和异常步骤。
- 预期结果。
- 实测结果。
- 通过阈值。
- 测试日志 / 截图 / 数据文件位置。
- Pass / Fail。

“流畅”“稳定”“无明显卡顿”“误差合理”等词不能单独作为验收条件。

---

# 3. 总体软件架构基线（SDD）

## 3.1 架构风格

采用**模块化 Monolith + 独立 Worker + 可插拔 Adapter** 的本地应用架构。首期不拆微服务；通过明确的领域边界、应用服务、端口接口、契约 Schema 和架构测试保持低耦合。只有当实时性、进程隔离、驱动崩溃隔离或独立发布确有需要时，才拆分独立进程。

核心原则：
- 按业务能力划分模块，不按第三方工具或技术名词组织核心领域。
- 领域模块拥有自己的模型、规则和存储接口；基础设施 Adapter 实现端口，不反向污染领域模型。
- Simulator、真实 MCU、离线 Dataset 都通过 DataSource 抽象进入统一数据管线。
- Probe/Debug、通信协议、固件符号解析彼此独立；更换 J-Link 或 MCU 不应改变 Monitor、Dataset 和 AI 分析。
- AI 通过 Tool Registry 调用 Application Use Case；MCP 是可选的工具传输/集成 Adapter，不是核心架构中心。
- 不复制或移植 McuBuddy 的代码结构。只吸收经评估有价值的能力模式，ServoBuddy 的接口、生命周期、权限和模块边界由本设计定义。

## 3.2 逻辑分层

```text
Presentation
  ├── Web Workspaces (React / TypeScript)
  ├── Chat Workspace
  └── Monitor / Analysis / Artifact Views
        |
        v
API & Interaction Adapters
  ├── REST / SSE / optional WebSocket
  ├── MCP Server Adapter (MVP-1)
  └── CLI / VS Code integration (future adapter)
        |
        v
Application Layer
  ├── Project / Device / Experiment Use Cases
  ├── DataSource / Stream / Dataset Use Cases
  ├── Hardware Session / Firmware Inspection Use Cases
  ├── Monitor / Analysis / Artifact Use Cases
  ├── Simulation / Identification / Twin Use Cases
  └── Agent / Task / Approval / Audit Use Cases
        |
        v
Domain Modules (business-owned boundaries)
  ├── Project & Asset
  ├── Hardware & Firmware
  ├── DataSource & Data Engine
  ├── Monitor & Analysis
  ├── Dataset & Experiment
  ├── ServoLib Integration
  ├── Simulation
  ├── Identification
  ├── Digital Twin
  ├── Knowledge
  └── Agent / Tool Registry
        |
        v
Ports (interfaces owned by domain/application)
  ├── ProbePort / DebugSessionPort
  ├── FirmwareSymbolPort / DeviceDescriptionPort
  ├── TelemetryTransportPort
  ├── DataSourcePort / StreamPort
  ├── SolverPort / ServoAlgorithmPort
  └── Repository / EventPublisher / ArtifactStore
        |
        v
Infrastructure Adapters
  ├── Simulator Adapter
  ├── Probe Adapters (J-Link first; ST-Link / CMSIS-DAP later)
  ├── Firmware Adapters (ELF / DWARF)
  ├── Device Description Adapter (SVD)
  ├── Telemetry Adapters (UART / RTT / SWO / future CAN or Ethernet)
  ├── Native ServoLib Loader
  ├── SQLite / Binary File Storage
  └── Worker / Logging / Audit / Backup
```

## 3.3 依赖规则

1. Presentation 只能通过 API Client / Stream Client 访问后端，不直接访问数据库、文件系统、Probe 或原生算法。
2. API / MCP / CLI 等入口只做协议适配、身份与参数校验、错误映射；业务规则统一进入 Application Service。
3. Application Layer 编排用例、事务和跨模块流程；不承载具体 J-Link、GDB、UART 或 SQLite 实现。
4. Domain Layer 定义业务规则、实体、值对象和端口，不依赖 FastAPI、React、SQLite 驱动、J-Link SDK 或具体 MCP SDK。
5. Infrastructure Adapter 实现端口；领域模块不得直接实例化具体 Adapter。
6. Hardware & Firmware 负责设备档案、连接会话、调试能力、固件元数据和变量发现；不负责高速波形缓存、绘图、Dataset 二进制写盘或 AI 推理。
7. DataSource & Data Engine 负责统一接入、采样调度、时间戳、质量码、缓冲和流生命周期；不关心数据来自 Simulator、Probe 还是 UART。
8. Monitor & Analysis 消费统一 Stream / Dataset 接口；不得依赖 J-Link、GDB、ELF 或具体 MCU。
9. Dataset & Experiment 负责原始数据持久化、实验追溯和回放；不负责 UI 绘图。
10. AI Agent 只能调用 Tool Registry 中经过授权的 Application Use Case，不直接访问 Repository、Probe SDK、进程内存或设备寄存器。
11. MCP 仅将已注册工具映射为外部调用协议；MCP Server 不拥有业务状态，不绕过权限、安全和审计。
12. Firmware Symbols、SVD、RTOS Inspector 是硬件元数据/观测能力插件；不得成为 Monitor 或 Data Engine 的必需依赖。
13. Knowledge 对 ServoLib、Simulation、Hardware 的关系是版本化引用，不是运行时依赖。
14. Digital Twin 通过 Simulation / Identification 的公开应用接口协作；Simulation 不反向依赖 Twin。
15. 高频样本不得通过普通业务 JSON API 逐点传输；采集、落盘、分析和 UI 推送必须解耦。
16. 跨模块只通过公开 Application API、稳定 DTO、Domain Event 或 Contract Schema 协作；禁止读取其他模块私有表或内部类。

## 3.4 模块协作与依赖图

领域模块之间不建立任意双向依赖。跨模块业务流程由 Application Use Case 编排；领域模块通过自己拥有的 Port / Application Contract 暴露能力。实线表示调用/编排方向，虚线表示事件或只读投影关系。

```mermaid
flowchart TB
  UI[Web / Chat / Monitor UI] --> ENTRY[REST / SSE / MCP Adapters]
  ENTRY --> APP[Application Use Cases]
  APP --> PROJECT[Workspace & Project]
  APP --> ASSET[Asset Catalog]
  APP --> HW[Hardware & Firmware]
  APP --> SOURCE[DataSource & Data Engine]
  APP --> DATA[Dataset & Experiment]
  APP --> MON[Monitor & Analysis]
  APP --> TASK[Task Service]
  APP --> ART[Artifact Service]
  APP --> AGENT[Agent & Tool Registry]
  APP --> SERVO[ServoLib Integration]
  APP --> SIM[Simulation]
  APP --> IDENT[Identification]
  APP --> TWIN[Digital Twin]
  APP --> KNOW[Knowledge]
  HW -. ProbePort / DebugSessionPort .-> ADAPTER[Probe / Firmware / Telemetry Adapters]
  SOURCE -. DataSourcePort .-> ADAPTER
  SIM -. SolverPort .-> SOLVER[Solver Adapter]
  SERVO -. ABI Port .-> NATIVE[Native ServoLib Adapter]
  SOURCE -. sample sink contract .-> DATA
  DATA -. Dataset read contract .-> MON
  SOURCE -. Stream read contract .-> MON
  SIM -. algorithm contract .-> SERVO
  TWIN -. parameter mapping contract .-> SIM
  TWIN -. identification result contract .-> IDENT
  HW -. domain events .-> ASSET
  DATA -. domain events .-> ASSET
  ART -. domain events .-> ASSET
```

约束：
- `SOURCE -> DATA` 表示通过样本写入端口/应用用例提交数据，不是 DataSource 直接写 Dataset 私有表。
- `MON -> SOURCE/DATA` 表示 Monitor 通过只读 Stream/Dataset 查询契约消费数据，不反向控制数据源生命周期。
- `SIM -> SERVO` 表示 Simulation 通过公开算法 ABI 调用 ServoLib；ServoLib 不依赖 Simulation。
- Twin 与 Simulation / Identification 的协作由应用层编排；Twin 不直接持有求解器实现。
- Asset Catalog 的事件订阅只更新索引投影，不回写领域模块。

## 3.5 模块间调用与事务规则

1. **同步查询：**跨模块只调用公开 Query/Application API，返回稳定 DTO；不得返回其他模块 ORM Entity、数据库 Session 或内部类。
2. **命令请求：**跨模块状态变更必须调用拥有方 Command API；调用方不得直接更新拥有方数据库表。
3. **事件通知：**事件用于通知已发生事实，不用于请求命令；消费者按 `event_id` 幂等处理。
4. **投影更新：**搜索索引、Asset Catalog 和 UI 缓存均为可重建投影；丢失后可由领域事实源和事件日志重建。
5. **跨模块流程：**单模块事务由模块 Repository 管理；多模块流程由 Application Use Case 编排，使用 Outbox、Saga 或补偿步骤，不承诺跨模块 ACID。
6. **高频数据路径：**采样线程不得同步等待 UI、AI 或普通业务 API；使用有界队列/环形缓冲和独立写盘 Worker。背压策略必须显式记录，不允许静默丢样。
7. **错误传播：**底层错误映射到统一 Error Contract，同时保留 `correlation_id`、`causation_id` 和原始诊断摘要；不得把驱动堆栈直接暴露给 UI/Agent。
8. **进程边界：**Probe SDK/GDB Server/厂商驱动可隔离为 Adapter Host；进程间传递版本化 DTO 和有界二进制块，不共享可变对象。

## 3.6 部署视图

MVP-0 采用本地 Launcher、Web 前端、本地 API/Stream 服务、Worker、SQLite 和文件存储。逻辑上区分以下运行单元；初期可同进程部署，但必须保留接口边界：

| 运行单元 | 职责 | MVP-0 | MVP-1 |
|---|---|---|---|
| Launcher | 启动/停止服务、健康检查、一次性会话引导、日志入口 | 必须 | 保留 |
| API Host | REST、SSE、认证、Application Use Case 入口 | 必须 | 增加硬件 API |
| Data Engine | Simulator/Hardware/Replay 数据接入、缓冲、流调度 | Simulator | 增加 Hardware Adapter |
| Worker Host | 分析、报告、导出、恢复任务 | 必须 | 承载固件解析等任务 |
| Storage | SQLite 元数据、Dataset 二进制、Artifact 文件 | 必须 | 扩展硬件/固件元数据 |
| Hardware Adapter Host | Probe SDK、GDB Server、ELF/DWARF/SVD Adapter | 不启动 | 按需独立进程 |

MVP-1 增加 Hardware Adapter Host；Probe SDK、GDB Server 或厂商驱动可运行在独立子进程，以隔离驱动崩溃和阻塞调用。所有跨进程通信通过版本化 IPC / Application Contract，必须定义超时、取消、最大消息体、二进制块上限和进程退出恢复；不共享可变内存对象。

审阅者于 2026-12-17 要求一个开发分支的云端预览，避免每次改动都下载到本机。预览仍是上面的同一进程：Python API Host 提供已构建的 Web 前端，不另拆服务，不启动 Hardware Adapter。工作区放在持久磁盘上，服务重启后 Dataset 与分析结果仍在。公网地址在现有会话令牌之外要求预览口令。本机 `python -m servobuddy.web_server` 不设置该口令，行为不变。页面显示该次部署的 Git 分支和 Commit。

## 3.7 前端应用架构

前端是本地应用的交互层和可视化层，不拥有 Project、Dataset、Task、Artifact 等领域事实。前端通过 REST、SSE 和受控的样本窗口/显示帧通道与后端协作。

**逻辑分层：**

| 层 | 职责 | 不得承担 |
|---|---|---|
| App Shell | 应用启动态、全局导航、工作区容器、全局状态入口 | 领域业务规则、直接访问存储 |
| Workspace Manager | 面板注册、布局树、打开/关闭/聚焦、布局持久化 | 修改领域资产事实 |
| Feature UI | Project、Monitor、Chat、Task、Artifact 等功能界面 | 绕过 Application API 写业务数据 |
| UI Application Layer | 用户命令、资源导航、面板命令、交互用例编排 | 直接操作数据库或文件系统 |
| Query / Event Adapter | REST 查询、SSE 订阅、缓存失效和事件映射 | 作为领域事实源 |
| Visualization Runtime | 显示帧缓存、降采样、绘制调度和图表交互 | 修改原始样本、阻塞采集/写盘 |
| Design System | Token、基础控件、状态样式、可访问性规范 | 嵌入领域状态机 |

**依赖方向：**

```text
App Shell
  -> Feature UI / Workspace Manager
       -> UI Application Layer
            -> REST / SSE / DisplayFrame Adapter
                 -> Backend Application API
```

Feature UI 不得直接 import 其他 Feature 的内部状态或 Repository。跨 Feature 协作通过稳定的 UI Command、资源引用和事件契约完成。共享组件只能承载通用展示/交互，不得形成新的跨域业务中心。

### 3.7.1 前端模块边界

MVP-0 至少划分以下 Feature：

| Feature | 权威数据来源 | UI 职责 |
|---|---|---|
| Workspace | Workspace Layout Service（本地持久化） | 面板布局、恢复和导航 |
| Project | Project API | 项目列表、创建、打开、归档 |
| DataSource | DataSource API + Event | Simulator 连接、变量发现、连接状态 |
| Monitor | DisplayFrame + Stream API | 多通道波形、通道配置、时间轴交互 |
| Analysis | AnalysisRun / AnalysisResult API + Task API / SSE | 分析请求、参数快照、结果与运行状态 |
| Dataset | Dataset API | 录制、完整性、查询和回放入口 |
| AI Chat | Agent Run / Tool Invocation API + SSE | 对话、计划/工具执行状态、结果引用 |
| Task Center | Task API + SSE | 后台任务列表、进度、错误、取消 |
| Artifact | Artifact API | 报告、图表和导出产物打开/预览 |
| Settings / Diagnostics | Config / Health API | 本地服务状态、诊断和受控配置 |

Feature 可以组合展示其他 Feature 的公开 DTO，但不得持有其私有数据模型。Analysis Workbench 是独立 Feature，复用 Dataset Query、Analysis Application 和 Artifact API；不得直接读取 Dataset 文件或 Data Engine 内部缓冲。

## 3.8 Workspace Manager 与 Panel Contract

Workspace 是当前用户围绕一个 Project 组织工作的 UI 容器；Panel 是可打开、关闭、聚焦、分栏或以标签形式停靠的功能视图。Workspace Layout 是 UI 偏好和导航状态，不是领域资产，不得替代 Project / Dataset / Artifact。

**MVP-0 面板类型：**
- `project_explorer`：项目与资产导航。
- `monitor`：实时 Stream 或 Dataset Replay 波形。
- `ai_chat`：Agent 对话与执行过程。
- `dataset_inspector`：Dataset 元数据、完整性和通道信息。
- `analysis_workbench`：信号选择、预处理、算法参数、分析图表和结果联动。
- `analysis_result`：单次 AnalysisResult 的指标、警告、参数快照和图表引用。
- `signal_inspector`：信号单位、采样信息、质量统计和来源链查看。
- `task_center`：Task 运行状态。
- `artifact_viewer`：报告、图表和导出文件查看。
- `variable_explorer`：DataSource 变量发现与通道选择。

**Panel Contract v0：**

```json
{
  "panel_id": "uuid",
  "panel_type": "monitor",
  "title": "Servo Loop Monitor",
  "resource_refs": [
    {"type": "project", "id": "uuid"},
    {"type": "stream", "id": "uuid"}
  ],
  "placement": {
    "zone_id": "workspace-zone-id",
    "mode": "tab"
  },
  "view_state": {},
  "is_pinned": false,
  "is_dirty": false,
  "schema_version": "1.0"
}
```

规则：
- `panel_id` 标识一次面板实例；`panel_type` 标识注册表中的面板实现。相同类型可打开多个实例，但必须有不同 `panel_id`。
- `resource_refs` 只保存稳定资源 ID 和必要版本，不保存整份资源 DTO；打开时重新查询并校验权限。
- `view_state` 仅保存该面板的展示偏好，例如选中通道、缩放范围、活动 Tab；禁止保存原始波形或敏感凭据。
- `is_dirty` 表示用户有尚未应用的面板配置变更，不代表后端资源已修改。
- 面板关闭只释放 UI 订阅和本地缓存，不得隐式停止 DataSource、Stream、Dataset Recording 或 Task。
- 无法解析的 `panel_type` 或过期 Schema 必须进入可恢复的降级占位状态，不得导致整个 Workspace 无法打开。

### 3.8.1 Layout Contract v0

布局采用可版本化的树结构，节点类型仅包括 `split` 和 `tabs`；MVP-0 不要求自由拖拽像素级定位。

```json
{
  "layout_schema_version": "1.0",
  "workspace_id": "uuid",
  "project_id": "uuid",
  "root": {
    "node_type": "split",
    "axis": "horizontal",
    "ratio": 0.68,
    "children": [
      {"node_type": "tabs", "active_panel_id": "panel-monitor", "panel_ids": ["panel-monitor"]},
      {"node_type": "tabs", "active_panel_id": "panel-chat", "panel_ids": ["panel-chat"]}
    ]
  },
  "updated_at": "RFC3339 UTC"
}
```

- `axis` 仅允许 `horizontal / vertical`；`ratio` 为 0～1 之间的相对比例，不保存屏幕绝对像素。
- `tabs` 节点必须至少包含一个有效 Panel ID；`active_panel_id` 必须属于 `panel_ids`。
- Layout Validator 检查树无环、Panel ID 唯一、引用存在、比例合法和最小尺寸约束。
- 面板最小尺寸由 Panel Type 声明；布局无法满足时允许折叠为 Tab，不允许将面板压缩到不可用尺寸。
- MVP-0 提供一个默认布局和用户可调整的基础分栏/标签操作；高级 Docking、跨窗口、多显示器布局后续评估。
- Layout 保存采用版本号和原子更新；并发更新冲突提示用户，不静默覆盖。
- Workspace Layout 只存 UI 状态；当前连接、录制、任务等运行态从后端恢复，不从旧 Layout 推断。

### 3.8.2 Workspace 生命周期

```text
application_start
  -> load_last_workspace
  -> validate_layout
  -> resolve_project_and_panel_refs
  -> restore_panels
  -> query_backend_runtime_state
  -> attach_event_subscriptions
  -> workspace_ready
```

若 Project 已归档、资源被删除或用户权限变化，恢复时显示明确占位和处理入口；不得自动创建同名替代资源。恢复布局失败时回退到默认布局，并保留原 Layout 供诊断/恢复。

## 3.9 前端状态所有权与数据流

前端状态按生命周期和权威性拆分，不使用一个全局 Store 承载全部数据。

| 状态类别 | 示例 | 权威来源 | 生命周期/策略 |
|---|---|---|---|
| Server State | Project、Dataset、Task、Artifact 元数据 | Backend API | Query Cache；按事件失效/刷新 |
| Workspace State | Panel Tree、活动面板、布局比例 | Workspace Manager | 本地持久化、Schema 版本化 |
| Ephemeral UI State | 弹窗、输入草稿、Hover、当前选择 | 当前 UI | 内存态；默认不持久化 |
| Stream Display State | 最新显示帧、绘图窗口、游标 | DisplayFrame Adapter | 有界环形缓冲；可丢弃并重建 |
| Analysis State | AnalysisRun、AnalysisResult、DerivedSignal 元数据 | Analysis API / Task API | 持久化快照；大数组使用有界结果引用，不放入全局 UI Store |
| Analysis View State | 图表布局、轴范围、游标、可见通道和参数草稿 | Analysis Workbench | 面板级持久化；不改变算法输入快照 |
| Form Draft State | 尚未提交的配置表单 | 对应 Feature | 局部状态；显式保存/放弃 |
| Agent Interaction State | 当前输入、流式文本、临时计划预览 | Agent Run / UI | 持久化部分由后端提供，临时部分仅内存 |

规则：
- Server State 不得由前端伪造终态；Task、Agent Run、Dataset、Artifact 状态以 API 返回为准。
- SSE 事件用于提示刷新和显示进度；事件不是资源完整 DTO。收到事件后按需查询权威资源。
- 高频样本不进入普通全局状态 Store；使用独立的有界 Buffer / Worker 消息通道，按绘制帧批量交付。
- UI 选择的 Project/Dataset/Channel 只是上下文引用，不自动授予权限。
- UI 组件卸载必须释放订阅、Observer、Worker 消息监听和绘制资源；不得停止后端录制。
- Query Cache、Workspace Layout 和 Display Buffer 三者必须分离；清空显示缓存不得影响 Dataset 或 Artifact。

## 3.10 Navigation、Deep Link 与全局状态入口

MVP-0 导航必须支持：
- 打开 Project、Dataset、Task、Artifact 的稳定资源入口。
- Chat 结果中的资源引用可打开对应 Panel，并聚焦到具体资源。
- Monitor 面板可从 Stream、Dataset Replay 两种来源打开；来源必须明确显示。
- Task Center 可从全局入口打开，并定位到触发该 Task 的 Agent Run 或 Artifact。
- 刷新页面或应用重启后，可恢复最后 Workspace；资源不存在/无权限时显示明确错误，不回退到模糊名称匹配。

Deep Link 使用资源类型和稳定 ID，不包含访问 Token、绝对文件路径或原始数据。路由只负责定位，不承担权限判断；每次资源打开仍由后端校验。

## 3.11 Design System 与 UI 交互状态

Design System v0 只冻结基础规范，不冻结最终品牌视觉：
- Design Token：间距、字体层级、边框、圆角、层级、状态颜色和动效时长。
- 基础组件：Button、IconButton、Input、Select、Tabs、SplitPane、PanelHeader、StatusIndicator、Toast、Dialog、EmptyState、ErrorState、LoadingState。
- 状态颜色必须有文字/图标辅助，不得只靠颜色表达成功、警告、失败或连接状态。
- 交互控件尺寸分为紧凑/标准两档；图表工具栏使用紧凑档，避免操作按钮占据过多绘图区。
- Panel Header、工具栏和图表绘图区分别定义高度预算；工具栏不得随面板内容无限增高。
- 表格、图表和长文本在小窗口下必须支持滚动/折叠；不得造成整个应用横向溢出。
- 键盘焦点可见；常用操作提供键盘可达性；快捷键不得覆盖浏览器/操作系统保留组合。
- 深色/浅色主题不作为 MVP-0 准入阻塞项；但 Token 设计不得把颜色写死在业务组件中。


## 3.12 前端技术栈决议与总体实施架构

本节在既有 §3.7～§3.11 前端分层、Feature 边界、Workspace/Panel Contract 和状态所有权设计上，冻结首期前端技术路线。**前端采用 React + TypeScript + Vite；沿用本地 Python 服务和现有 REST/SSE/API 契约，按 Feature 渐进迁移，不重写后端、不一次性推倒现有页面。**

### 3.12.1 技术选型

| 层次 | 冻结选型 | 职责与边界 |
|---|---|---|
| UI 框架 | React | 组件组织、交互与页面生命周期；不承载领域事实 |
| 语言 | TypeScript | UI、Panel、Tool、Chart、Result 和 API DTO 的静态类型 |
| 构建 | Vite | 开发服务器、模块构建、静态资源打包；不作为生产后端 |
| Server State | TanStack Query | REST 查询、缓存、请求去重、失效与刷新；数据权威仍在后端 |
| Workspace/UI State | Zustand | 面板树、活动面板、布局比例和轻量跨组件交互状态 |
| 局部交互状态 | React useState/useReducer | 输入草稿、弹窗、临时选择和局部表单状态 |
| 表单 | 基于版本化 Parameter Schema 的自建表单渲染器 | 统一生成输入控件；前端校验用于反馈，后端校验仍为权威 |
| 样式与控件 | 自建 Design System + CSS Variables | 统一 Token、紧凑/标准控件、主题与可访问性；避免绑定重型 UI 套件 |
| E2E | Playwright | 工作区、面板、工具参数、图表联动、恢复和 API 交互验证 |
| 图表 | 现有 Canvas Waveform + Apache ECharts（按图形类型接入） | Waveform 负责高频时域波形；ECharts 负责常规分析图表，性能边界按固定负载验证 |

React、TypeScript、Vite、TanStack Query、Zustand 与自建 Design System 作为本轮批准的技术基线。ECharts 用于常规分析图表；大规模 STFT/高密度数据的渲染方式仍须通过基准测试决定，不预先承诺所有场景均由 ECharts 承担。

不引入 Vue 与 React 双框架共存，不引入微前端，不拆分多个前端工程，不引入通用低代码平台或重量级插件市场。前端构建产物由现有 Python 本地服务托管；开发阶段可运行 Vite Dev Server，生产运行不要求额外启动 Node.js 服务。D01 本地 Web + 本地服务边界保持不变，未来 Tauri 封装不改变本节模块边界。

### 3.12.2 前端目录与模块边界

建议采用单一前端工程、Feature-based 目录组织。以下为目标结构，迁移期间允许旧模块与新模块短期并存；不得为追求目录一致而批量移动尚未迁移的代码。

```text
src/web/
├── app/
│   ├── App.tsx
│   ├── AppShell.tsx
│   ├── routes.tsx
│   └── providers.tsx
├── core/
│   ├── workspace/       # WorkspaceManager、PanelRegistry、LayoutEngine
│   ├── tool-runtime/    # ToolRegistry、参数渲染、执行适配
│   ├── visualization/  # ChartRegistry、Renderer、Waveform Adapter
│   └── design-system/  # 基础控件、Token、主题、可访问性
├── features/
│   ├── analysis/        # Analysis Workbench、工具、结果、Signal
│   ├── monitor/
│   ├── dataset/
│   ├── data-import/
│   ├── task-center/
│   └── project/
├── services/
│   ├── api/             # REST DTO 与 API Client
│   ├── events/          # SSE 订阅与事件映射
│   └── queries/         # TanStack Query 定义
└── shared/
    ├── hooks/
    ├── utils/
    └── types/
```

依赖方向固定为：`app → features/core → services/shared`。具体规则：

- `app` 负责启动、Provider、路由和全局 Shell，不包含分析算法或领域规则。
- `core` 只提供可复用基础设施，不知道 FFT、滤波、Dataset 导入等具体业务语义。
- `features` 按业务能力组织；Feature 之间不得 import 对方私有状态、Repository 或内部组件。
- `services` 负责 API、SSE 和查询缓存适配，不承载页面布局与业务算法。
- 跨 Feature 联动通过稳定资源引用、UI Command、公开 DTO 和事件契约完成。
- 不允许 Feature 直接访问 SQLite、文件系统、Dataset 文件路径或 Data Engine 内部缓冲。

### 3.12.3 六个核心前端引擎

| 引擎 | 主要职责 | 关键契约 |
|---|---|---|
| Workspace Manager | 面板注册、创建/关闭/聚焦、分栏/页签、布局保存恢复 | §3.8 Panel Contract / Layout Contract |
| Tool Runtime | 工具注册、参数 Schema、输入约束、执行请求与结果路由 | Tool Definition / Parameter Schema |
| Visualization Runtime | 图表注册、图形选择、数据适配、绘制生命周期与交互 | ChartSpec / Series Reference |
| Result Inspector | 指标、图表、表格、警告、派生资源与来源链统一呈现 | AnalysisResult |
| Data Resource Manager | Dataset、Signal、DerivedSignal、AnalysisResult 资源导航与引用 | 稳定 Resource Reference |
| Context Inspector | 根据当前工具/图表/数据/结果上下文展示属性 | Selection Context / View State |

这些引擎是前端职责边界，不要求全部建设成独立 npm 包或独立进程。优先保持模块简单、依赖单向，只有出现真实复用和独立演进需求时才抽取包。

### 3.12.4 Tool Runtime 与参数 Schema

工具页面不得继续通过大量 DOM ID、工具名称条件分支或页面私有逻辑收集参数。每个可执行工具须注册版本化定义，至少包含：

- Identity：稳定 tool_id、名称、分类、工具版本和参数 Schema 版本。
- Input：输入资源类型、通道数量、样本窗口、时间轴、单位及质量策略要求。
- Parameters：字段类型、默认值、枚举、范围、单位、条件显示、必填性和约束。
- Execution：后端 Application API / Task 类型、请求 DTO 和幂等要求。
- Output：指标、ChartSpec、表格、派生 Dataset/Signal、警告和 Artifact 引用。
- Presentation：默认展示模式（overlay / stack / focus / grid / metrics）、是否创建 DerivedSignal、是否默认打开结果面板、兼容的用户覆写选项。

工具入口不得继续依赖顶部平铺按钮作为唯一扩展方式。Tool Registry 同时服务分类菜单、可搜索工具库和常用工具收藏；UI、Chat 与未来 AI Agent 共用同一注册表。新增算法原则上只增加算法实现、参数 Schema 与注册信息，不修改工作台骨架。

参数 Schema 的权威约束由后端维护或发布；前端可基于 Schema 动态生成 select、number、text、checkbox、slider、单位输入和条件参数组。前端校验只用于即时反馈，后端必须再次完整校验，不能信任客户端提交值。修改影响计算结果的参数必须创建新的 AnalysisRun/Task，禁止覆盖历史运行和结果。

工具执行不得调用任意 Python、JavaScript、Shell 或动态代码。只允许 Tool Registry 中已登记、经后端授权的白名单操作；AI Chat 与 UI 共用相同的后端 Tool/Application Contract。

### 3.12.5 Visualization Runtime 与 ChartSpec

算法服务返回结构化结果与图表描述，Renderer 负责显示；Renderer 不执行权威数值计算，不修改原始样本。统一 ChartSpec 至少包含：

- chart_id、chart_type、result_ref / source_refs；
- series_refs、X/Y 轴定义、单位和质量说明；
- 图例、显示模式、必要的显示元数据；
- 面板级 view_state 引用或默认视图配置。

ChartRegistry 将 chart_type 映射到对应 Renderer。首期图形映射如下：

| 图形 | 首选 Renderer | 约束 |
|---|---|---|
| 高密度时域波形 | 现有 Canvas Waveform | 保留现有绘制、游标和有界缓存能力，以 Adapter 接入 React |
| FFT 幅值/相位谱 | ECharts | 原始频谱数据来自后端结果 |
| PSD / ASD | ECharts | 明确物理单位与归一化标度 |
| STFT / Spectrogram | ECharts 候选 | 大矩阵必须有界；性能不满足时采用专用 Canvas/WebGL Renderer |
| 直方图、相关函数、指标趋势 | ECharts | 仅负责显示与交互 |
| 多通道对比 | Waveform / ECharts 按数据规模选择 | 不同物理单位使用独立 Y 轴或分图显示 |

同一时间基准的时域图可共享游标和缩放；频域图通过 source_ref 关联分析窗口。精确游标读数必须读取原始/派生样本窗口或权威数据接口，不得将显示降采样点作为测量真值。高频显示使用独立有界 Buffer / Worker 消息通道，不进入普通 React Store。Renderer 卸载必须释放 Canvas、Observer、事件监听、Worker 消息订阅和绘制资源。

### 3.12.6 AnalysisResult 与资源呈现

前端统一消费后端 AnalysisResult，不为每种分析工具建设独立结果页面。结果呈现至少覆盖：

| 字段 | 前端呈现 |
|---|---|
| result_id / analysis_run_id | 结果身份、运行记录与打开入口 |
| input_snapshot | Dataset/Manifest Hash、通道、样本窗和质量策略 |
| algorithm / parameters | 算法名称、版本与冻结参数 |
| metrics[] | 指标卡片或指标表 |
| charts[] | 通过 ChartRegistry 渲染的图形 |
| tables[] | 峰值、谐波、特征和比较数据表 |
| derived_signals[] | 派生 Dataset/Signal 资源入口 |
| warnings[] | 质量、边界、算法和资源限制警告 |
| provenance | 原始输入、派生链、算法版本和 Artifact 来源追溯 |

AnalysisResult、AnalysisRun、Task 和 Artifact 的权威状态仍由后端 API 提供。前端不得伪造成功终态，不得将大数组放入普通 API DTO、Agent 上下文或全局 Store；大数据通过有界查询窗口、序列引用或 Artifact 读取。

### 3.12.7 Context Inspector 与工作台布局

工作台骨架保持统一，内容随当前工具、选中资源和 AnalysisResult 动态变化；详细交互与对象边界见 §7.12.6。区域职责：

- 顶部：工具库入口（分类 / 搜索 / 收藏）与运行控制，不把全部工具平铺为永久按钮。
- 左侧：Data Resource Tree（原始 Dataset、DerivedSignal、AnalysisResult、工作流与导出入口）。
- 中央：Chart Workspace——多分析页签 + 页签内多图形面板，而不是单一固定波形槽位。
- 右侧：Context Inspector，按选中对象切换职责，不把所有工具参数堆在同一静态表单中。
- 底部：Result Inspector，与当前选中的 AnalysisResult 绑定显示指标、特征表、警告与来源。

右侧 Inspector 按当前选择上下文切换：

- Tool Context：输入资源、算法参数、质量策略、执行设置与默认/可选展示模式。
- Chart Context：坐标轴、线型、颜色、显示范围、图例与曲线可见性。
- Data Context：采样率、单位、时间基准、通道、质量统计与来源链。
- Derived Context：生成算法、参数、父信号引用与单位传播。
- Result Context：历史参数、算法版本、警告、指标定义与追溯信息。

MVP-0 工作区交互范围：

| 能力 | 优先级 |
|---|---|
| 多分析页签、页签内单图/上下/左右/四宫格布局 | P0 |
| 面板关闭/聚焦/最大化与恢复 | P0 |
| 布局保存、版本校验和重启恢复 | P0 |
| 左右面板与底部结果区折叠 | P0 |
| 图表复制、独立图表分屏、拖动排序 | P1 |
| 撤销/重做、复杂自由拖拽停靠 | P2 |
| 浮动窗口、多显示器 | P2 |

不在首期实现复杂 IDE 级自由拖拽停靠系统。布局仍按 §3.8 的 split/tabs 树结构存储，保存相对比例而非屏幕绝对像素。面板关闭或隐藏曲线仅释放/改变 View，不得隐式删除 Dataset、DerivedSignal、AnalysisResult，也不得隐式停止 DataSource、Recording 或 Task。

### 3.12.8 前端状态管理与性能隔离

继续执行 §3.9 的状态所有权规则，并明确技术落点：

| 状态 | 实现方式 | 禁止事项 |
|---|---|---|
| Server State | TanStack Query | 不在 Zustand 复制一份权威 DTO |
| Workspace State | Zustand + 版本化 Layout 持久化 | 不保存原始波形、大型结果数组或凭据 |
| Ephemeral UI State | React 局部状态 | 不把临时输入草稿当作已提交资源 |
| Stream Display State | 有界 Buffer / Worker / Renderer 私有状态 | 不进入普通 Store，不反向阻塞采集/写盘 |
| Analysis State | 后端 AnalysisRun/Result API + Query Cache | 不由浏览器生成权威计算结果 |
| Analysis View State | 面板级 view_state | 不修改 AnalysisRun 输入快照 |
| Form Draft State | Feature 局部状态 | 显式提交前不改变后端资源 |

SSE 事件只作为状态变化提示，收到事件后按需查询权威资源；不得把事件直接当成完整资源 DTO。Query Cache、Workspace Layout、Display Buffer 必须彼此分离。大数组、波形点和 STFT 矩阵不得通过普通 Store 触发全局组件重渲染。

### 3.12.9 渐进迁移策略与兼容约束

迁移采取 Strangler / Adapter 方式，按 Feature 逐步替换，不进行一次性全站重写。**在可扩展工作台六个基础机制落地前，暂停以“再加一个顶部分析按钮/条件表单分支”的方式扩展新工具。**

1. 建立 Vite + React + TypeScript 基础工程、类型检查、构建和 Playwright 入口；保持 Python 本地服务、REST/SSE 和现有 API 不变。
2. 先接入 App Shell、Design System、Workspace Manager 和 API/Query Adapter；使用既有 Panel/Layout Contract。
3. 以 Analysis Workbench 作为首个迁移 Feature，按 §7.12.6 统一重构：Tool Registry、Parameter Schema、AnalysisResult 绑定、Chart Workspace、Result Inspector、Data Resource Tree；逐步替换旧 `workbench.js`、`tools.js`、`results.js`、`layout.js`、`nav.js` 的 UI 编排。
4. 按需保留 `charts.js` 和 Waveform，通过 React Adapter 管理实例生命周期；把工具参数收集迁移到 Schema 驱动的 Tool Runtime。
5. 接入 ChartRegistry、五种展示模式路由、Result Inspector 与资源树；验证“选中某次 AnalysisResult 时图形/指标/参数/来源同步切换”。
6. Analysis 通过独立 E2E 与回归后，再评估 Monitor 等 Feature 的迁移；不要求同一批次重写 Monitor。

迁移期间允许旧五区页面与新工作台并存，但同一资源不得出现两套写入权威。不得复制 Python 分析算法到浏览器，不得改变 Dataset Binary/Manifest、Task 生命周期、Artifact 不可变性、API 安全边界或 D01～D05。未完成测试的迁移不得标记为完成；旧实现只有在新实现覆盖既有功能和测试后才能删除。

### 3.12.10 前端验收与架构门禁

| 验收项 | 最低要求 |
|---|---|
| 工程构建 | TypeScript typecheck、Vite production build 在 CI 通过 |
| 依赖边界 | Feature 不访问其他 Feature 私有实现；core 不依赖业务 Feature |
| API 兼容 | 现有 REST/SSE DTO、错误、幂等和权限语义不回退 |
| Workspace | Panel/Layout Schema 校验、布局恢复、失效资源降级、面板卸载清理 |
| Tool Runtime | Schema 动态渲染、条件参数、前后端校验、幂等执行；工具库分类/搜索/收藏共用注册表 |
| Result | 指标、图表、表格、警告、派生资源和来源追溯完整；选中结果时视图同步切换 |
| Visualization | 五种展示模式路由、共享游标、单位/轴语义、精确读数、过期响应丢弃和资源释放 |
| Resource Tree | Dataset / DerivedSignal / AnalysisResult / View 分管；关闭图形不删数据；删除派生前检查依赖 |
| 性能 | 固定数据集下测量帧率、交互延迟、内存峰值和大数据绘制；不得影响采集/写盘 |
| 回归 | 现有 Analysis / Monitor Playwright 用例继续通过；迁移前后结果和行为一致 |

本节为前端设计与技术基线，不代表 React 迁移已经实施或 Gate 2 已通过。实现进度和验收证据必须在对应 TASK、CI 与 Gate 记录中维护。

### 3.12.11 顶层页面

MCUViewer 1.1.0 只有两个顶层页面。ServoBuddy 按这两页各做一页，标签和分区用源码里的英文：

- **Var Viewer**：菜单、STOPPED / RUNNING、变量表（Name / Address / Type）、Plots。File 的 Open 打开 *.servo.json，也可以打开 MCUViewer 1.1.0 的 *.cfg：变量、图、图组、采集设置和 Trace 设置读进当前工程。打开 *.cfg 后，Save 和 Ctrl+S 下载 *.cfg，MCUViewer 1.1.0 可以再打开。新建工程的 Save 仍下载 *.servo.json。Save As 的名字以 .cfg 结尾时写出 *.cfg。打开 *.cfg 时保留里面的 *.elf 路径，Acquisition Settings 显示这条路径。表的 Read value 格式按该图上的序列保存，同一变量在不同图上可以分别是 dec、hex 或 bin。打开 *.cfg 后，变量表只列出该工程的变量。新建工程仍显示仿真通道。打开 *.cfg 后，浏览器还没有这份 *.elf 时，Import variables from *.elf 和 Update variable addresses 先请用户选择该文件，再列出或更新符号。Options 只有 Acquisition settings。Window 只有 Preferences。没有选定 *.elf 时，Import variables from *.elf 和 Update variable addresses 禁用。变量右键只有 New、Copy、Delete、Properties。Add variable 和 New 立即加入 `-newN`，默认地址 0x20000000，类型 unknown。变量表为空时也可以加。Copy 立即加入 `名字_copy_N`。再复制 `名字_copy_N` 时，先去掉 `_copy_` 再取下一个空号，所以 `speed_copy_0` 的副本是 `speed_copy_1`。Delete 直接移除。Properties 打开 Variable Edit：name、specify tracked name、tracked variable、select...、update from *.elf、address、base type、shift right、mask，以及 Interpretation 的 type、fractional bits、base 和 select...。曲线、statistics 和 Export plot to *.csv 使用 MCUViewer 1.1.0 的后处理：先 `(value >> shift) & mask`，再按 base type 或定点解释。Variable Edit 把 shift right 和 fractional bits 限制在该变量宽度减一以内，unknown 按 1 字节。Copy 复制 tracked name、address、base type、shift 和 Interpretation 的定点类型，并重新随机颜色。mask、fractional bits、base 和 update from *.elf 不复制。update from *.elf 关闭后，Update variable addresses 不改这个变量的地址。图组和图形的 New 是侧向子菜单。Acquisition Settings、Variable Edit 和 Import Variables 带有 MCUViewer 的帮助说明。Import variables from *.elf 打开 Import Variables：Refresh、search、Name / Address、Import (N)、Done。Import 之后立即按当前 *.elf 执行 Update variable addresses。Update variable addresses 也可以单独按当前 *.elf 更新已导入符号的地址。图组和图形右键是浮层。图组为 New（Group / Plot）、Delete group、Properties。图形为 New（Plot）、Delete plot、Properties。Delete plot 只从当前组移除。拖到其他图组仍然共享该图。仿真通道显示稳定地址。没有地址的符号显示 NOT FOUND!。Update variable addresses 在新的 *.elf 里找不到已导入符号时，该符号保留，地址显示红色 NOT FOUND!。update from *.elf 关闭的变量不受这次更新影响。导入的符号可以拖到曲线、柱状图、表格、XY 图和序列列表，也可以被 XY 的 select... 选中。这些符号在探针按地址采样之前没有样本。仿真通道类型为 float。导入符号按 DWARF 显示 MCUViewer 的类型名：uint8_t、int8_t、uint16_t、int16_t、uint32_t、int32_t 或 float。结构体展开为 `名字.成员`。没有 DWARF 类型时仍按字节数回退。表的 Read value 右键可选 dec、hex、bin；float 和定点不切换。图序列列表、变量表和 Statistics 里的颜色改的是该变量的颜色，曲线、柱状图、表格和 XY 图用这个颜色。RUNNING 时，当前没有被采样的序列在图列表里禁用。update from *.elf 关闭后，该变量不显示 NOT FOUND!。Acquisition Settings 按 MCUViewer 1.1.0 排出 General、Debug Probe、Logging 和 Advanced。Sampling [Hz] 范围 1 到 1000000，Max points 和 Max view points 范围 100 到 20000，且 Max view points 不超过 Max points。改完后下一次 STOPPED 启动按新采样率和显示环采集。默认仍是仿真 1000 Hz、显示环 2048 点。菜单上的 sampling: 显示 MCUViewer 1.1.0 的实测平均采样率，窗口 1000 个采样周期。运行时曲线视口宽度是 Max view points 除以该实测采样率。曲线横轴按 MCUViewer 标成秒，轴名为 time[s]。还没有样本时，横轴从 -1 秒到 10 秒，纵轴从 -0.1 到 0.1。还没有成对样本时，XY 图用同一组空图范围。曲线和 XY 图在每个样本上画圆点。探针类型、序列号、SWD speed，以及 JLINK 的 Target name 和 Mode 可以改。刷新只列出本机已发现的探针，没有设备时显示 No debug probes found!，不编造序列号。未选序列号时，STOPPED 仍可启动仿真采集。选定序列号后，START 打开探针会话。采样列表跟 MCUViewer 1.1.0：当前组里可见图上的可见序列，XY 图在已有可见序列时再加上 X 轴变量，以及定点变量的 base。没有地址的序列不读。列表可以为空，START 仍进入 RUNNING。样本进入现有 Stream。NORMAL 模式逐地址读取。读取失败或连接失败时采集停止，STOPPED 按钮变红并附上读取错误。JLINK 的 Target name 旁 ... 在本机有 J-Link 库时列出器件名供选择，读不到时显示错误，不编造名称。JLINK 的 HSS 按探针高速采样读取，曲线、statistics、Export plot to *.csv 和 logfile.csv 的时间使用探针时间戳乘以 1 微秒，与 MCUViewer 1.1.0 相同。停止后画面仍保留这次采样的变量和探针时间，下一次启动再按新的数据源换目录。录制的 Dataset 仍按采样周期记时间。ST-LINK 选择 HSS 时拒绝。本机有 J-Link 库时，JLINK 的序列号、NORMAL 读内存和 HSS 都走该库。没有库时，NORMAL 仍可在本机有 JLinkExe 时连接；HSS 和目标名返回错误。ST-LINK 在本机有 OpenOCD 时连接。驱动或探针不在时返回错误。日志数值使用与曲线相同的移位、掩码和定点解释。表格列为 Name、Address、Read value、Write value。还没有被这次启动采样的序列，Read value 显示 -。表格 Write value 在 RUNNING 时可以输入数字，按回车后写入当前采样地址。探针会话按 MCUViewer 1.1.0 把该值写成变量原始字节。仿真采集 RUNNING 时，Write value 改写该仿真通道的后续样本。STOPPED 时输入不会写入。RUNNING 时当前没有被采样的序列禁用写入。写入使用变量类型和定点解释，不反向应用 shift 和 mask。图上的序列名使用变量名，不附加单位。曲线图例叠在图内，单击切换显示，右键打开样式。曲线、柱状图和 XY 图的标题居中画在图内。柱状图纵轴标 Value，横轴刻度是序列名，柱宽为 0.5，数值标在柱高一半处并显示 5 位小数。Var Viewer 与 Trace Viewer 的可见标签使用英文。XY 图横轴标出 X 变量名，图内标出 Y 序列名。Acquisition Settings 在已选序列号且采集停止时提供擦除和下载。操作前要确认。固件文件只接受 `.bin`、`.hex`、`.ihex` 和 `.elf`，并保存在工作区 `firmware` 目录内。`.bin` 使用填写的 Flash 地址，默认 `0x08000000`。`.elf` 先转成 ihex 再下载。Log to file 打开后，启动会在工作区内覆盖写入 logfile.csv。表头为 `time` 加上当前组里可见图的序列名，行尾不保留逗号，数值按 MCUViewer 的 `std::to_string` 写成 6 位小数。没有对应样本的列写成 0.000000。GDB command 可改并保存在工程里，最长 512。本机服务按这条命令启动 GDB，不经过 shell。路径里的空格用引号包住，引号只分隔参数。命令输出必须含 GNU 或 gnu，否则提示 `GDB executable error! Please check the GDB path in the acqusition settings!`。Import variables 和 Update variable addresses 用该命令读取当前 *.elf：`info variables` 列出全局量，`p /d &name` 取地址，`ptype` 映射为 uint8_t、int8_t、uint16_t、int16_t、uint32_t、int32_t 或 float，结构体展开为 `名字.成员`，全名长度小于 100。Update 在导入前使用当前保存的命令。GDB 命令无效、GDB 不在本机、或这份 *.elf 没有 GDB 能列出的变量时，仍用离线符号表和 DWARF，页面已有的导入能力保持可用。发布出去的页面没有本机 GDB，继续用 DWARF。GDB 不写目标内存。选中的 *.elf 记在本机浏览器里，重新打开工程后 Import 和 Update 继续用这份文件。浏览器能拿到文件句柄时，磁盘上的 *.elf 变更会显示 Click to reload *.elf changes!，并按 Refresh vars on *.elf change 和 Stop on *.elf change 生效。左侧 Plots 占满变量表下面的剩余高度。当前组里可见的图上下排列。Plot Edit 只有 name、type，以及 XY 的 X-axis variable 和 select...。Add plot 加进当前组并选中，Add group 新建组并把它变成当前组。名字按 `new plotN`、`new groupN` 全局递增。组和图按名称排序。取消可见性后，当前组的图区不再画这张图。游标、statistics 和 CSV 跟选中的那张图走。新建的图自己的序列是空的，第一张 `new plot0` 也一样。旧工程里 `seriesIds` 为空的图仍跟随画面上可见的通道。这些操作不改采集计划，也不拆分析页的 Chart Workspace。
- **Trace Viewer**：同一菜单和启动按钮，菜单上不显示 sampling。File 与 Var Viewer 共用当前工程，加上 Settings、Indicators、Channels 和 Trace Plots。第一张可见的 Trace 图按 MCUViewer 更高，并在上方标出时间刻度。新建工程的 Trace 通道默认可见，还没有样本时也画出空图，图内标出通道 alias。Acquisition Settings 有 Max points、Viewport width、Timeout、探针、序列号、SWD speed、JLINK 的 Target name，以及 Log to file。没有选定序列号时 START 禁用，不生成假样本。Settings 在停止时可以改。RUNNING 时 Channels 的可见性不能改，alias、domain 和 type 仍可以改。选定序列号后，START 读取 SWO。ITM 解码跟 MCUViewer 1.1.0：软件源帧、本地时间戳、延时时间戳计数和错误帧。时间等于累计时间戳除以 core frequency。数字通道把 0xAA 显示为 1，其余为 0。新建通道的模拟类型默认 float。模拟通道按所选整数或 float 解释。可见的触发通道超过 trigger level 后开始计 90% Max points，到点后停止。默认 core frequency 160000 kHz，prescaler 10，Max points 10000，Viewport width 10%，Timeout 2 秒，trigger OFF，trigger level 0.9。JLINK SWO 需要本机 J-Link 库。ST-LINK SWO 需要本机 libstlink，启动时只写 ITM、DWT 和 TPIU 这些跟踪寄存器。库或探针不在时 STOPPED 显示错误。视口内错误帧或 delayed timestamp 3 超过 100 时停止。电平触发只属于这一页。停止后，Channels 旁的 statistics 跟 MCUViewer 1.1.0：默认 OFF，选中当前通道后，模拟通道显示 t0、t1、t1-t0、min、max、mean、stddev，数字通道显示 Lmin、Lmax、Hmin、Hmax、fmin、fmax。select range 打开后用图上可拖动的区间。通道 markers 仍单独开关，并显示 x0、x1、x1-x0 和 1/dt。停止后曲线标出错误帧和 delayed timestamp 3。RUNNING 时 statistics 回到 OFF。点击曲线选中该通道。模拟通道和数字通道都按 MCUViewer 用阶梯线，并填充到基准。通道颜色跟 MCUViewer 1.1.0。新建时 CH0 为青色，后面依次偏洋红。打开 *.cfg 后按 MCUViewer 的加载顺序，CH0 为洋红。Statistics 里可以改通道颜色。通道 markers 各自保存，x0 为红色，x1 为青色，并在 x0 处标出当时的样本。触发通道的电平线可以上下拖动，RUNNING 时也可以拖。Settings、探针、日志和各通道的 alias、domain、type、可见性随工程保存，重新打开或切回 Trace Viewer 后仍在。Preferences 的 font size 范围 0.8 到 2.0，步进 0.005，并显示两位小数。改这个值会缩放 Var Viewer 和 Trace Viewer 的页面文字。Channels 和 Indicators 旁的帮助标记留在对应标题右侧。Trace Viewer 不写变量内存。擦除和下载在 Var Viewer 的 Acquisition Settings 中，且只在采集停止后执行。

分析是 ServoBuddy 自己的页面，保留导入、资源树、Chart Workspace、属性检查器、工具库和底栏。以后增加的产品页面同样单独存在。默认打开 Var Viewer。Help 的 About 显示 ServoBuddy、version 0.1.0、提交哈希、copy、Releases 和 Done。哈希优先用部署环境，没有时读当前检出。File 菜单为 New、Open（Ctrl+O）、Save（Ctrl+S）、Save As..、Quit。Open 打开工程文件，不改成数据集导入。有未保存内容时，New 和 Quit 先问是否保存当前配置，按钮是 Yes、No、Cancel。Cancel 放弃这次 New 或 Quit。关闭页签时浏览器提示离开。Ctrl+S 保存后显示 Saving successful!。Delete 会把指向被删变量的 tracked name 改回变量自己的名字，并把定点 base 恢复为 1。Var Viewer 的 Export plot to *.csv 把当前图缓冲里的原始样本写成 CSV：表头 `time [s]`，序列按名称排序，数值用 iostream 默认 6 位精度，行尾保留逗号，顺序从最旧样本到最新样本。缺样本的位置不写入。这个文件不创建、不修改 Dataset。RUNNING 时也可以导出当前显示环。同一块 Plots 区在 STOPPED 后提供 statistics：默认 OFF；选中一条序列后按 MCUViewer 1.1.0 的 AnalogResults 显示 t0、t1、t1-t0、min、max、mean、stddev。Var Viewer 的 statistics 只显示模拟量的 t0、t1、t1-t0、min、max、mean、stddev。select range 用图上的区间；未选区间时 min、max、mean、stddev 统计整段缓冲，t0、t1 和 t1-t0 显示 0。RUNNING 时 statistics 回到 OFF。

---

# 4. 统一领域对象与资产生命周期

## 4.1 核心对象定义

| 对象 | 定义 | 归属 |
|---|---|---|
| Workspace | 用户工作空间和偏好集合 | 全局 |
| Project | 一项研发项目的边界 | 用户/工作区 |
| Device | 物理设备或模拟设备档案 | 通常属于 Project |
| FirmwareImage | 固件文件、构建 ID、Hash、目标芯片和构建元数据 | Project / 全局资产 |
| Probe | 调试探针类型、标识和能力描述 | 本机基础设施资源 |
| HardwareSession | 一次设备连接/调试会话及能力快照 | Project / 运行时 |
| VariableDefinition | 变量名称、类型、地址/符号引用、单位和访问能力 | Firmware / Device Revision |
| DataSource | 统一数据源及连接配置引用 | Project 或运行时 |
| ImportJob | 一次文件导入执行、配置快照和诊断结果 | Project |
| ImportSource | 原始文件不可变来源记录、Hash 和存储引用 | Project |
| ImportProfile | 可复用、版本化的解析与列映射配置 | Project / 全局模板 |
| ImportPreview | 候选数据区域、结构、时间轴和单位的临时识别结果 | Import Service |
| ImportAsset | 暂不符合 Dataset Profile、但已保留来源和解析诊断的导入资产 | Project |
| ImportReport | 一次导入的结构化识别、校验、警告和提交结果 | Import Service |
| Stream | 一段实时数据订阅及采集会话 | Project / 运行时 |
| Signal | 对原始或派生样本窗口的不可变分析引用，携带时间基准、单位和质量策略 | Analysis 引用，不拥有原始样本 |
| DerivedSignal | 由明确数学/信号处理操作生成的派生信号及其来源链 | Analysis Service |
| AnalysisRun | 一次带不可变输入与参数快照的分析执行 | Project |
| AnalysisResult | 一次分析计算的结构化指标、序列引用、警告和算法元数据 | Analysis Service |
| Algorithm | 算法定义和版本 | 可为全局资产 |
| Model | 模型定义和版本 | 可为全局资产或项目派生资产 |
| Twin | 设备与模型的映射实例 | Project |
| Experiment | 实验方案/配置 | Project |
| ExperimentRun | 一次实验执行实例 | Project |
| Dataset | 原始采样数据及元数据 | Project |
| AgentRun | 一次 AI 编排执行 | Workspace/Project |
| Task | 可调度的工程任务 | Workspace/Project |
| Artifact | 报告、频谱、图表、快照等结果产物 | Project |
| KnowledgeReference | 教材、章节、公式或资源引用 | 全局引用，可关联 Project |

## 4.2 领域模块职责与数据所有权

| 模块 | 核心职责 | 权威数据/状态（唯一写入方） | 明确不负责 |
|---|---|---|---|
| Workspace & Project | 工作区、项目生命周期、项目设置 | Workspace、Project | 设备、Dataset 等领域对象的业务字段 |
| Asset Catalog | 跨模块资产目录、标签、搜索索引、引用关系投影 | Asset Index / Reference Projection（非领域事实源） | 接管各领域实体的权威数据 |
| Hardware & Firmware | Device Profile/Instance、Probe 能力、Hardware Session、固件登记、符号发现 | Device、FirmwareImage、Probe Capability、HardwareSession、VariableDefinition | 波形缓存、Dataset 写盘、UI 绘图 |
| DataSource & Data Engine | DataSource 生命周期、变量绑定、采样调度、时间基准、质量码、缓冲、流控制 | DataSource、Stream、Acquisition State | Probe 厂商协议、Dataset 最终持久化、UI 绘图 |
| Dataset & Experiment | 实验运行追溯、原始样本持久化、Manifest、完整性、回放与导出 | Experiment、ExperimentRun、Dataset、Dataset Manifest | 设备连接、波形绘制 |
| Data Import | 外部文件探测、解析、预览、映射、校验和标准化提交 | ImportJob、ImportSource、ImportProfile | 分析算法、修改原始 Dataset、静默猜测时间轴/单位 |
| Monitor & Analysis | 实时显示会话、视图配置、基础数值分析、频谱、数学处理、数据对比及结果 | Monitor View/Session、Signal Reference、DerivedSignal、AnalysisRun/Result | 直接连接硬件、持有原始样本事实、修改 Dataset 原始样本 |
| Agent & Tool Registry | Agent 编排、工具注册、权限策略执行、上下文与审计关联 | AgentRun、Tool Invocation、Tool Registry | 直接访问 Repository、Probe SDK 或设备内存 |
| Task Service | 后台任务排队、租约、重试、取消和恢复 | Task、Task Attempt、Task Lease | 业务分析算法和资源领域数据 |
| Artifact Service | 派生产物元数据、内容提交、Hash 和生命周期 | Artifact Metadata / Content Reference | 原始 Dataset 样本所有权 |
| ServoLib Integration | ServoLib 版本锁定、ABI 加载、算法调用与兼容性验证 | Algorithm Binding、Library Manifest | 伺服算法源码所有权（属于独立 ServoLib 仓库） |
| Simulation | 模型执行、求解器、虚拟设备和激励 | Model Revision、Simulation Run | Hardware Probe 管理 |
| Identification | 参数估计、可辨识性、残差和候选参数 | Identification Run / Candidate | 未经审批发布正式 Twin 参数 |
| Digital Twin | 设备/模型参数映射、版本、校准状态 | Twin Revision、Parameter Mapping | 自行实现底层求解器 |
| Knowledge | 教材、公式、图表和版本化引用 | Knowledge Index / Reference | 运行时控制算法 |

**数据所有权规则：**Asset Catalog 只维护跨模块索引和引用投影，不是所有业务资产的主表。每个领域实体只有一个权威写入模块；其他模块只能通过其公开 Application API 读取/请求变更，或消费事件建立本地只读投影。共享 SQLite 文件不等于共享数据所有权，禁止跨模块直接写表。跨模块用例由 Application Layer 编排；涉及多个持久化边界时使用 Outbox / Saga 或可恢复步骤，不假设跨模块分布式原子事务。

## 4.3 ID 策略

**候选方案：UUIDv7 作为持久化资产主 ID。状态：PROPOSED。**

要求：
- ID 与显示名称、文件名、目录路径解耦。
- 创建后不可因重命名而改变。
- 跨模块引用使用同一 ID。
- 外部协议 ID 通过映射表管理，不覆盖内部 ID。
- 需要可读短编号时另设 human-readable key，不替代主 ID。
- 导入资产需处理 ID 冲突和来源标识。

### 4.3.1 领域 ID 与外部标识边界

- `device_id` 标识项目中的设备实例；`device_profile_id` 标识可复用的设备型号/能力模板，两者不可混用。
- `probe_id` 标识本机探针实例，默认只在当前主机范围有效；序列号以 Hash/脱敏形式保存。
- `firmware_image_id` 标识不可变固件文件版本；同一文件以 SHA-256 去重，但不同构建元数据仍保留各自来源记录。
- `variable_id` 只在所属 FirmwareImage / Build ID 范围内稳定；不得把符号地址当作全局变量 ID。
- `datasource_id` 标识连接配置/来源实例；`stream_id` 标识一次订阅/采集会话；`dataset_id` 标识已持久化的数据集。三者不可合并。
- `experiment_id` 是可复用实验配置；`experiment_run_id` 是一次实际执行；MVP-0 允许 `experiment_id = null`。
- 外部工具 ID、厂商 Probe ID、ELF 符号名均通过映射字段关联，不替代 ServoBuddy 内部 ID。

## 4.4 全局资产与项目资产

- 全局资产：算法定义、通用模型模板、教材章节、设备型号库等。
- 项目资产：设备实例、Twin 实例、实验、Dataset、Artifact、项目参数快照等。
- 项目资产引用全局资产时必须记录版本/Commit/内容哈希。
- 全局资产升级不能悄悄改变历史实验所引用的版本。

## 4.5 删除、归档与垃圾回收

- Project 默认归档，不立即物理删除。
- Dataset/Artifact 被其他有效对象引用时禁止直接物理删除。
- 软删除记录删除时间、操作者和原因。
- 物理 GC 仅清理无引用、超过保留期且备份策略允许的文件。
- 报告需要引用 Dataset 的稳定版本或内容哈希；Dataset 被归档后报告仍应能显示元数据和可用产物。
- 删除流程必须先计算引用关系，再给出影响清单。

---

# 5. 核心契约（SDD-009 统一基线）

> 本章是跨模块实现的统一契约候选。JSON 示例用于表达字段和语义，不代表 Schema 已经通过机器验证。完成评审后，应在代码仓库中将同一 Schema 用于 API 校验、持久化校验和 Contract Test；设计文档仍只维护在本文件。

## 5.1 通用字段与版本

所有持久化核心实体至少包含：

```json
{
  "id": "uuid",
  "schema_version": "1.0",
  "version": 1,
  "created_at": "RFC3339 UTC timestamp",
  "updated_at": "RFC3339 UTC timestamp"
}
```

约定：
- ID 使用不透明字符串；当前候选 UUIDv7。
- `version` 为从 1 开始的单调递增整数；每次成功的可变元数据更新递增 1。内容不可变的 Artifact 在 `complete` 后不得修改内容字段，但生命周期状态变化仍更新实体版本。
- REST 资源的 ETag 固定由版本生成，格式为带引号的 `"v{version}"`；更新请求必须携带 `If-Match`。版本不匹配返回 412 Precondition Failed，并返回当前 ETag。不得同时实现含义不一致的 version 与 ETag。
- 时间戳使用 UTC RFC3339。
- 高频样本时间另用单调时钟/采样序号表达，不能只依赖墙上时钟。
- Schema 版本与软件版本分开管理。
- 新增可选字段优先保持向后兼容；删除/改义字段必须提升主版本或提供迁移。
- 未知字段的处理策略由 Schema 版本约定，禁止静默改变字段含义。

## 5.2 Dataset Contract v0（MVP-0）

Dataset 是原始实验数据的事实来源，负责保存原始样本、通道定义、时间基准、质量信息和存储位置。Artifact 不拥有原始样本，只通过 Dataset ID、版本和内容哈希引用数据。

### MVP-0 支持范围

MVP-0 仅支持 Simulator 的统一时间基准、统一采样率和逐通道规则采样：
- 单一 Simulator DataSource、单一 monotonic clock domain。
- 所有通道共享采样率和 sample_index；不支持异步通道、不同采样率、不规则采样和多时钟域。
- 数值类型固定为 IEEE-754 `float32`，little-endian。
- 数据按 sample-major 交织存储；每个通道样本由 `float32 value (4 bytes) + uint8 quality_code (1 byte)` 组成。
- 时间戳由 `t0_ns + sample_index × period_ns` 推导。无法满足本 Profile 的输入必须返回 `DATASET_PROFILE_UNSUPPORTED`，不得静默重采样。

### Binary Chunk v0

每个 Chunk 由固定 48-byte Header 和 Payload 组成，所有多字节整数均为 little-endian。

| Header 字段 | 类型 | 字节 | 说明 |
|---|---:|---:|---|
| magic | bytes[8] | 8 | ASCII `SBDSCH0` + `0x00` |
| format_version | uint16 | 2 | 固定 0 |
| header_bytes | uint16 | 2 | 固定 48 |
| chunk_index | uint32 | 4 | 从 0 递增 |
| first_sample_index | uint64 | 8 | Chunk 首样本全局序号 |
| sample_count | uint32 | 4 | 本 Chunk 样本数 |
| channel_count | uint16 | 2 | 必须与 Manifest 一致 |
| flags | uint16 | 2 | v0 保留，必须为 0 |
| payload_bytes | uint64 | 8 | Payload 字节数 |
| payload_crc32 | uint32 | 4 | Payload CRC-32/ISO-HDLC |
| reserved | bytes[4] | 4 | 必须为 0 |

Payload 按 sample-major 排列，通道顺序由 Manifest 的 `layout_index` 确定。长度必须满足：
`payload_bytes = sample_count × channel_count × 5`。

CRC 固定采用 **CRC-32/ISO-HDLC**：width=32、poly=`0x04C11DB7`（reflected implementation polynomial=`0xEDB88320`）、init=`0xFFFFFFFF`、RefIn=true、RefOut=true、XorOut=`0xFFFFFFFF`；标准测试向量 ASCII `123456789` 的结果必须为 `0xCBF43926`。CRC 仅覆盖 Payload，不覆盖 Header。Header 中 `payload_crc32` 按 uint32 little-endian 写入。

质量码按每通道每样本保存：
- `0 = VALID`
- `1 = MISSING`
- `2 = SATURATED`
- `3 = DECODE_ERROR`
- `4 = CLOCK_UNCERTAIN`

其他值非法。质量码为 `MISSING` 或 `DECODE_ERROR` 时，Binary 中 value 固定写为 `0.0f`，实际有效性以 quality code 为准；其他质量码的 value 必须是有限 float32。样本序号跳变、重复或乱序属于采集完整性错误，必须通过 Manifest 完整性字段和采集事件记录，不得扩展或滥用 MVP-0 quality code。

### Dataset Manifest v0

Manifest 必须包含：
- `schema_version`、`profile_id = "simulator.uniform.float32.v0"`、`format_version = 0`
- `dataset_id`、`project_id`、`experiment_run_id`、`source`
- `created_at`、`finalized_at`
- `time_base`：`kind`、`unit = "ns"`、`t0_ns`、`period_ns`、`clock_domain`
- `sampling.rate_hz`
- `channels[]`：`channel_id`、`name`、`dtype`、`unit`、`layout_index`、`sample_count`、`missing_count`、`saturated_count`、`decode_error_count`、`clock_uncertain_count`
- `storage`：`container`、`container_layout`、`byte_order`、`chunk_header_bytes`、`chunk_payload_layout`
- `chunks[]`：`chunk_index`、`relative_path` 或 `offset`、`byte_size`、`first_sample_index`、`sample_count`、`payload_crc32`
- `integrity`：`status`、`total_sample_count`、`total_chunk_count`、`dropped_sample_count`、`sequence_error_count`、`duplicate_sample_count`、`source_restart_count`、`integrity_events[]`、`total_bytes`
- `manifest_hash`：`algorithm = "sha256"`、`value`

`storage.container_layout` 只能为 `single_file` 或 `multi_file`：
- `multi_file`：每个 Chunk 独立一个文件，`chunks[].relative_path` 必填，`offset` 不得出现。
- `single_file`：所有 Chunk 顺序写入一个容器文件，`chunks[].offset` 必填，`relative_path` 不得出现。
- MVP-0 固定采用 `multi_file`，不实现 single_file 写入；读取器可以预留后续扩展。

Manifest 中的 `payload_crc32` 固定为 JSON unsigned integer，范围 `0..4294967295`，与 Binary Header 的 uint32 数值完全一致；不得用 `"hex"` 字符串或带前缀字符串代替。展示层如需十六进制，只能由该整数格式化生成 8 位大写十六进制文本。

`integrity.total_bytes` 定义为所有 Chunk 文件的实际字节数之和，包含每个 48-byte Header 和 Payload，不包含 Manifest、索引、目录项或其他旁路元数据。`chunks[].byte_size` 同样包含 Header + Payload。

`integrity.integrity_events[]` 用于记录样本质量码之外的采集完整性事件，字段至少包括 `event_type`、`sample_index`（可空）、`count`、`occurred_at`。MVP-0 允许 `OUT_OF_ORDER`、`DUPLICATE`、`SOURCE_RESTARTED`；这些值不得写入 Binary quality code。`dropped_sample_count` 只累计因 sample_index 序号缺口而缺失的样本数；重复样本和乱序样本分别计入 `duplicate_sample_count` 与 `sequence_error_count`，不得重复计入 dropped_sample_count。

Manifest Hash 使用 RFC 8785 JSON Canonicalization 后计算，计算时排除 `manifest_hash.value` 字段本身。实现必须提供跨语言测试向量，保证相同 Manifest 得到相同 Hash。

Manifest 示例（单通道、60,000 个样本；示例 Payload 为 300,000 个 `0x00` 字节，因此 CRC 值可复算）：

```json
{
  "schema_version": "1.0",
  "profile_id": "simulator.uniform.float32.v0",
  "format_version": 0,
  "dataset_id": "uuid",
  "project_id": "uuid",
  "experiment_run_id": "uuid",
  "source": {
    "type": "simulator",
    "source_id": "uuid",
    "source_version": "string"
  },
  "created_at": "RFC3339 UTC",
  "finalized_at": "RFC3339 UTC",
  "time_base": {
    "kind": "monotonic",
    "unit": "ns",
    "t0_ns": 0,
    "period_ns": 1000000,
    "clock_domain": "simulator"
  },
  "sampling": {"rate_hz": 1000},
  "channels": [{
    "channel_id": "uuid",
    "name": "axis_yaw.speed",
    "dtype": "float32",
    "unit": "rad/s",
    "layout_index": 0,
    "sample_count": 60000,
    "missing_count": 0,
    "saturated_count": 0,
    "decode_error_count": 0,
    "clock_uncertain_count": 0
  }],
  "storage": {
    "container": "binary-chunked",
    "container_layout": "multi_file",
    "byte_order": "little-endian",
    "chunk_header_bytes": 48,
    "chunk_payload_layout": "sample-major:value-f32-quality-u8"
  },
  "chunks": [{
    "chunk_index": 0,
    "relative_path": "chunks/00000000.bin",
    "byte_size": 300048,
    "first_sample_index": 0,
    "sample_count": 60000,
    "payload_crc32": 4138918651
  }],
  "integrity": {
    "status": "complete",
    "total_sample_count": 60000,
    "total_chunk_count": 1,
    "dropped_sample_count": 0,
    "sequence_error_count": 0,
    "duplicate_sample_count": 0,
    "source_restart_count": 0,
    "integrity_events": [],
    "total_bytes": 300048
  },
  "manifest_hash": {"algorithm": "sha256", "value": "hex"}
}
```

### 写入、Finalize 与状态机

Dataset 状态：
`pending -> recording -> finalizing -> complete`
- `pending`：数据库已创建 Dataset 元数据和临时存储位置，但采集尚未正式开始。
- `recording`：采集已启动，允许追加 Chunk。
- `finalizing`：停止采集，正在校验并提交 Manifest。
- `complete`：所有 Chunk、Manifest、CRC、Hash、样本计数均通过校验。
- `incomplete`：采集或 Finalize 中断、发生不可恢复丢样/序号异常，或恢复程序无法证明数据完整。
- `corrupt`：发现已写数据的 Header、长度、CRC、Manifest Hash 等结构性损坏。
- `archived`：已完成或不完整的数据集被逻辑归档；归档不改变原始数据内容。

允许的异常迁移：`pending -> incomplete`、`recording -> incomplete`、`finalizing -> incomplete|corrupt`；`complete|incomplete|corrupt -> archived`。启动恢复确认已完成 Dataset 的关键文件缺失或完整性校验失败时，允许 `complete -> corrupt`，记录诊断并禁止回放，保留文件与引用。终态不得回退为 recording。MVP-0 不支持从 incomplete 自动续录。

写入与 Finalize：
1. 创建 Dataset 数据库记录，初始状态为 `pending`，分配临时目录。
2. Simulator 开始产生可录制数据时，先创建并关联 ExperimentRun，再将 Dataset 状态改为 `recording`。
3. 每个 Chunk 写完后计算 Payload CRC-32，并记录文件路径、长度和样本序号范围。
4. 停止采集后进入 `finalizing`，校验 Header、长度、CRC、序号连续性、逐通道计数和总计数。
5. 生成 Manifest 并计算 SHA-256。
6. Flush 文件并执行平台支持的持久化同步，将临时目录原子重命名为正式 Dataset 目录。
7. 数据库状态更新为 `complete`，写入 `finalized_at`、Manifest Hash 和总字节数。
8. 任一步失败，标记 `incomplete` 或 `corrupt`，保留诊断信息，不得标记 complete。

### 背压与缓冲

- Acquisition Buffer 初始容量按当前输入带宽缓存 10 秒数据，启动时计算并展示内存需求。
- 达到 70% 记录 `BUFFER_WARNING` 并降低 UI 推送频率；不得影响原始样本落盘。
- 达到 90% 且无法安全缓存时，停止录制并标记 Dataset 为 `incomplete`，不得静默丢弃数据后继续声称完整。
- 记录 `buffer_peak_bytes`、`buffer_warning_count`、`buffer_overflow_count`、`dropped_sample_count`、`writer_lag_ms`。
- 10 秒/70%/90% 为 MVP-0 初始配置，必须通过 §10.2 基准负载测试；不通过时经评审调整。

异步/多速率数据不属于 MVP-0 支持范围，必须明确拒绝；MVP-1 再定义逐通道时间索引、多时钟域和异步通道布局。

## 5.3 Model Specification v0（MVP-1 候选）

```json
{
  "schema_version": "0.1",
  "model_id": "uuid",
  "model_version": "semver",
  "model_type": "plant|controller|sensor|load|composite",
  "parameters": [
    {"name": "J", "value": 0.0001, "unit": "kg*m^2", "source_ref": "asset-or-dataset-id"}
  ],
  "ports": [
    {
      "name": "torque",
      "direction": "input",
      "signal_kind": "physical",
      "quantity": "torque",
      "unit": "N*m",
      "data_type": "float64",
      "time_semantics": "continuous"
    }
  ],
  "states": [],
  "initial_conditions": {},
  "execution": {
    "kind": "continuous|discrete|hybrid",
    "sample_time_s": null
  },
  "implementation_ref": "model-code-or-expression-ref"
}
```

### Port Contract

端口必须定义方向、信号类型、物理量、单位、数据类型、连续/离散语义和兼容规则。不能仅凭端口名称判断是否可连接。单位换算必须显式执行并记录。

### 求解器语义

MVP-1 先确定最小模型和执行语义，再验证 Forward Euler / RK4 等候选方法。必须定义：
- 固定步长/可变步长。
- 连续状态更新。
- 离散采样触发。
- ZOH 和插值。
- 多速率调度。
- 事件和状态重置。
- 饱和/限幅。
- 数值容差与终止条件。

仿真求解器通过解析解、可信参考模型、步长收敛和典型刚性/开关工况测试后才可标记 ACCEPTED。

## 5.4 Task Contract v0

Task 表示由后台执行器运行的可追踪工作单元。状态迁移由 Task Service 控制，客户端不得直接写状态；终态不可回退。任务输入必须形成可追溯快照，写操作必须使用幂等键，非幂等操作不得自动盲目重试。

```json
{
  "schema_version": "1.0",
  "task_id": "uuid",
  "project_id": "uuid-or-null",
  "task_type": "analysis.statistics",
  "priority": "normal",
  "status": "queued",
  "created_by": {"type": "user|agent|system", "id": "id"},
  "agent_run_id": "uuid-or-null",
  "experiment_run_id": "uuid-or-null",
  "input_refs": [{"type": "dataset", "id": "uuid", "version": null, "content_hash": "sha256"}],
  "input_snapshot_hash": "sha256",
  "idempotency_key": "opaque-key",
  "attempt": 1,
  "max_attempts": 3,
  "retry_of": null,
  "recovery_policy": "retry_if_idempotent",
  "supports_cancel": true,
  "cancellation_policy": "cooperative",
  "cancel_requested": false,
  "resource_limits": {
    "timeout_ms": 60000,
    "memory_bytes": 536870912,
    "cpu_cores": 2,
    "max_read_bytes": 104857600
  },
  "lease": null,
  "progress": {"current": 0, "total": 1, "unit": "step"},
  "result_refs": [],
  "error": null,
  "created_at": "RFC3339 UTC",
  "started_at": null,
  "finished_at": null
}
```

Task Attempt 是独立持久化记录，最少字段如下：

```json
{
  "attempt_id": "uuid",
  "task_id": "uuid",
  "attempt_number": 1,
  "worker_id": "worker-id",
  "status": "running",
  "lease": {
    "lease_token_hash": "sha256",
    "acquired_at": "RFC3339 UTC",
    "heartbeat_at": "RFC3339 UTC",
    "expires_at": "RFC3339 UTC"
  },
  "started_at": "RFC3339 UTC",
  "finished_at": null,
  "result_ref": null,
  "error": null,
  "recovery_reason": null
}
```

`priority` 仅允许 `low / normal / high`；MVP-0 用户和 Agent 默认只能创建 `normal`，`high` 仅由系统策略授予。`max_attempts` 包含首次执行，必须受服务端上限约束。`cancellation_policy` 仅允许 `cooperative / non_cancellable`；不支持取消的任务必须在创建时明确声明。

状态机：

```text
created -> validating -> queued -> running
queued -> cancelled
running -> succeeded | failed | cancelling | retry_wait
cancelling -> cancelled | succeeded | failed
retry_wait -> queued
```

状态值统一使用小写 snake_case。`queued` Task 的 `lease` 必须为 null；Worker 原子领取任务并将状态改为 `running` 时才创建 lease，`running/cancelling` 期间续租，进入终态后清空。MVP-0 不开放审批型 Task；需要用户审批的流程由 Agent Run 等待用户，不创建未定义的 Task 状态。进度允许未知，不得伪造百分比。

`recovery_policy` 取值：
- `retry_if_idempotent`：仅当输入快照仍可读取且任务声明幂等时自动重试。
- `fail_on_restart`：进程重启后终止为 `failed`，错误码 `TASK_INTERRUPTED`。
- `manual_recovery`：进程重启后进入可识别的失败终态并提示用户处理，不得静默保留 `running`。

MVP-0 恢复规则：

| Task 类型 | 恢复规则 |
|---|---|
| `analysis.statistics`、`analysis.fft` 及 V1.12 登记的其他 `analysis.*` | 过期 lease 转 `retry_wait`，以新 attempt 幂等重试；`analysis.transform`/`analysis.workflow` 重试会生成新的派生 Dataset，旧的未引用派生 Dataset 保留为孤立数据 |
| `artifact.create_report` | 先按幂等键检查 Artifact 是否已原子提交；已提交则任务成功，否则新 attempt 重试 |
| Dataset 录制 | 不按分析任务重试；恢复时将 Dataset 标记 `incomplete` |
| 未声明恢复策略的任务 | 标记 `failed`，错误码 `TASK_INTERRUPTED`，提示用户 |

启动时扫描过期 lease。每次重试递增 `attempt`，设置 `retry_of`，并记录恢复原因和 `correlation_id`。崩溃恢复不得自动拼接未经验证的数据片段。

### 5.4.1 Task / Attempt / Lease 的关系

- `Task` 是用户可见的逻辑工作单元；同一个 Task 可包含多个 `TaskAttempt`。
- `attempt` 从 1 开始递增，表示当前/最近一次执行序号；每次执行的开始、结束、Worker、耗时和错误必须写入独立 Attempt 记录。
- `retry_of` 仅用于“新建 Task 取代旧 Task”的显式重试场景，值为原 `task_id`；同一 Task 内自动重试不设置 `retry_of`，只递增 `attempt`。
- `TaskLease` 是短期执行权，不是任务所有权。至少包含 `worker_id`、`lease_token_hash`、`acquired_at`、`heartbeat_at`、`expires_at`。
- Lease Token 明文只在领取响应中短暂返回；持久化只保存 Hash。续租和完成提交必须同时匹配 Task ID、Attempt 和 Lease Token。
- Worker 不得仅凭 `task_id` 更新状态；过期 Worker 的迟到结果必须被拒绝，防止旧 Attempt 覆盖新 Attempt。

### 5.4.2 Worker 调度与领取

MVP-0 采用单机 Worker Pool，逻辑上支持多个 Worker；初始并发数由配置限制，默认候选值为 2，必须经 Benchmark 验证。

1. Task Service 在同一数据库事务中完成 `queued` 任务的原子领取、Attempt 创建和 Lease 创建。
2. 领取顺序为 `priority DESC, created_at ASC, task_id ASC`；MVP-0 仅开放有限优先级枚举，不接受 Agent 任意指定高优先级。
3. Worker 领取后先校验 `resource_limits`，再加载输入引用和快照；任一输入缺失或 Hash 不符，任务转 `failed`，错误码 `TASK_INPUT_INVALID`。
4. Worker 按固定心跳周期续租；心跳间隔必须小于 Lease TTL 的三分之一。MVP-0 候选为 TTL 15 s、心跳 5 s，需故障注入验证后冻结。
5. Worker 正常结束时，Task Service 校验 Lease 与 Attempt 仍有效，再原子提交 Task 终态、Attempt 结果和 Outbox 事件。
6. Worker 进程崩溃或 Lease 过期后，恢复扫描器接管；同一过期 Lease 只能被一个恢复事务处理。

### 5.4.3 重试与错误分类

| 错误类别 | 示例 | 默认处理 |
|---|---|---|
| `permanent` | 输入引用失效、Schema 错误、权限拒绝 | 不重试，Task `failed` |
| `transient` | 临时 I/O、Worker 短暂不可用 | 仅幂等 Task 可按退避策略重试 |
| `resource_exhausted` | 超出内存/读取字节/执行时间限制 | 终止并返回可操作错误；不自动放宽限制 |
| `cancelled` | 用户取消且执行器确认停止 | Task `cancelled` |
| `interrupted` | 进程/机器异常退出 | 按 recovery_policy 处理 |

MVP-0 自动重试候选策略：最多 2 次重试，退避 1 s、4 s；随机抖动范围 0～20%。达到上限后转 `failed`。该数值为 `PROPOSED`，必须由故障注入测试验证。不得重试权限拒绝、输入校验失败、Schema 不兼容或资源限制超限。

### 5.4.4 取消语义

- `POST /tasks/{id}/cancel` 只提交取消请求，返回当前 Task 状态和 `cancel_requested`；不虚报任务已取消。
- `queued` 任务可直接转 `cancelled`；`running` 任务转 `cancelling`，向 Worker 发出协作式取消信号。
- Worker 必须在安全检查点轮询取消标志；无法安全中断的原子写入阶段应完成或回滚该阶段，再确认取消。
- 超时未确认取消时，Task 保持 `cancelling` 并产生告警；不得伪造 `cancelled`。
- 取消与成功并发时，由 Task Service 在同一状态版本上进行 Compare-and-Swap；先提交的合法终态获胜，后到请求返回冲突或当前状态。

### 5.4.5 Task Service 对外接口

| 操作 | 输入 | 输出 | 约束 |
|---|---|---|---|
| `create_task` | TaskCreateCommand | Task DTO | 幂等键 + 输入快照校验 |
| `get_task` | task_id | Task DTO | 资源权限检查 |
| `list_tasks` | project/filter/cursor | TaskPage | 稳定排序和分页 |
| `cancel_task` | task_id、If-Match | Task DTO | 协作式取消 |
| `claim_task` | worker_id、capabilities | TaskLease | Worker 内部接口，不暴露给普通客户端 |
| `heartbeat` | task_id、attempt、lease_token | LeaseResult | 过期或令牌错误拒绝 |
| `complete_attempt` | task_id、attempt、lease_token、result | Task DTO | 原子提交 Attempt/Task/Outbox |
| `recover_expired_leases` | now | RecoverySummary | 幂等、可重复执行 |

## 5.5 Agent Run Contract

Agent Run 表示一次 AI 编排过程，不等于后台 Task。

最少字段：
- `agent_run_id`
- `conversation_id`
- `project_id`（可空）
- `context_refs[]`
- `plan_version`
- `status`
- `task_refs[]`
- `tool_call_refs[]`
- `started_at / finished_at`
- `final_response_ref`
- `audit_ref`

Agent Run 状态统一使用小写 snake_case：
`created -> context_resolving -> planning -> executing -> waiting_user -> completed | failed | cancelled`

取消规则：`POST /api/v1/agent/runs/{id}/cancel` 请求取消后，Agent Run 停止创建新的 Tool Call；正在执行且支持取消的 Task 收到取消请求，不支持取消的 Task 可继续执行，但必须保留 `agent_run_id` 来源关联并在 Agent Run 结果中标明仍在运行。Agent Run 只有在所有可取消调用完成取消处理后才进入 `cancelled`；正常完成、失败和取消均为终态。

Agent Run 可以创建多个 Task；Task 可以在 Agent Run 结束后继续执行，但必须保持来源关联。

### 5.5.1 Tool Invocation Contract

每次工具调用必须创建独立 `ToolInvocation` 记录，不得只保存在模型对话文本中。

```json
{
  "tool_invocation_id": "uuid",
  "agent_run_id": "uuid",
  "tool_id": "analysis.statistics",
  "tool_version": "1.0",
  "status": "created",
  "input_hash": "sha256",
  "resource_refs": [{"type": "dataset", "id": "uuid", "content_hash": "sha256"}],
  "permission_decision": {
    "decision": "allow",
    "policy_id": "policy-id",
    "scope": "project-id",
    "reason_code": "DERIVED_ANALYSIS_ALLOWED"
  },
  "task_id": "uuid-or-null",
  "output_ref": null,
  "error": null,
  "started_at": null,
  "finished_at": null
}
```

状态统一为 `created -> validating -> denied | dispatched -> running -> succeeded | failed | timed_out | cancelled`。同步只读工具可由 `dispatched` 直接进入执行终态，但仍必须持久化调用记录。权限拒绝必须记录 `denied`，不得伪装成工具执行失败。

### 5.5.2 Agent Plan Contract

多步骤计划必须形成可校验的 Plan，不允许模型直接输出任意函数调用序列。每个 Step 至少包含：
- `step_id`、`tool_id`、`tool_version`。
- `depends_on[]`：前置 Step ID。
- `input_template`：仅允许引用已解析上下文和前置步骤的结构化输出。
- `expected_output_schema`。
- `risk_level`、`required_permissions`。
- `timeout_ms`、`resource_limits`。
- `on_failure`：`stop` 或 `continue_if_independent`。

Plan Validator 必须检查工具是否注册、依赖图是否无环、参数 Schema 是否有效、权限是否满足、资源预算是否超限。MVP-0 不支持任意并行分支；按拓扑顺序串行执行，后续可在不改变 Plan Contract 的前提下增加受控并发。

### 5.5.3 Agent Run 完成条件

- 所有必需 Step 均成功，且最终答复引用真实 ToolInvocation / Task / Artifact 结果，Agent Run 才可 `completed`。
- 任一必需 Step 失败且没有合法恢复路径，Agent Run 为 `failed`；独立可选 Step 失败可在结果中标记部分完成，但不得隐去失败。
- Agent Run 进入 `waiting_user` 时必须记录等待原因、请求内容、关联资源和过期策略；用户回复后恢复原 Run 或创建有明确 `parent_agent_run_id` 的新 Run，策略必须一致。
- Agent Run 取消后停止派发新工具；已派发 Task 按 Task 取消语义处理。
- 最终答复只能引用持久化的结构化结果；没有 ToolInvocation 证据的数字、分析结论或“已完成”状态不得呈现为执行事实。

### 5.5.4 Context Resolver 输出

Context Resolver 输出固定的 `ResolvedContext`，至少包含：
`project_ref`、`selected_resource_refs[]`、`resolved_versions[]`、`user_intent`、`missing_inputs[]`、`ambiguities[]`、`permission_scope`、`context_hash`。

若资源名称匹配多个对象、Project 不一致、版本缺失或引用 Hash 不符，必须进入澄清/拒绝路径；不得自动选择“最新”对象。当前 UI 选中对象只提供上下文，不自动授予访问权限。

## 5.6 Experiment Run Contract

ExperimentRun 是一次仿真、硬件或回放实验的执行记录，至少包含：
- `experiment_run_id`、`experiment_id`（MVP-0 可为 null）。
- `execution_type`：`simulation / hardware / replay`。
- 设备、固件、算法、模型和参数快照引用（不适用时为空）。
- 输入激励和工况。
- 执行开始/结束时间、状态和终止原因。
- Dataset、Task、Agent Run 和 Artifact 引用。

MVP-0 不实现完整 Experiment 方案管理器。每次 Simulator 启动并产生可录制数据的执行实例，创建最小 ExperimentRun，`execution_type = "simulation"`、`experiment_id = null`；Dataset、Task 和 Artifact 均可关联该 Run。仅临时预览且未录制 Dataset 时，可不创建持久化 ExperimentRun。

MVP-0 追溯链路为：
`Project -> Simulator DataSource -> ExperimentRun -> Dataset -> Task -> Artifact`。

完整 Experiment 配置模板和硬件实验生命周期后移 MVP-1。

## 5.7 Artifact Contract

Artifact 是分析、报告、图表、频谱、表格和导出文件等结果产物的索引与元数据，不是源数据的统一容器。原始样本归 Dataset 所有。

必需字段：
- `artifact_id`、`schema_version`、`project_id`
- `artifact_type`：`report / plot / spectrum / table / model_snapshot / export`
- `title`、`media_type`、`storage_ref`
- `artifact_version`（初始为 1）、`content_hash`
- `source_refs[]`：每项为 `{type, id, version, content_hash}`；无版本概念时 version 为 null
- `generator`：工具名、版本和参数快照
- `created_by`、`idempotency_key`
- `created_at`、`lifecycle_status`
- `supersedes_artifact_id`（可空）

`lifecycle_status` 仅允许：
- `pending`：已创建元数据/临时内容，尚未完成原子提交。
- `complete`：内容持久化、Hash 校验和元数据提交全部成功。
- `failed`：生成或校验明确失败。
- `incomplete`：进程中断或提交过程未完成，完整性无法证明。
- `archived`：逻辑归档，不删除内容。

状态迁移为 `pending -> complete | failed | incomplete`，以及 `complete | failed | incomplete -> archived`；`archived` 不可恢复。不得直接创建 `complete` Artifact。

规则：
- Artifact 进入 `complete` 后不可变，不得原地覆盖内容、来源引用、生成器或参数。
- 重新生成报告必须创建新的 Artifact ID；同一逻辑产物可通过 `supersedes_artifact_id` 指向被替代产物。
- Artifact 创建采用临时文件、Hash 校验和原子提交；只有文件持久化和元数据提交均成功后才能标记 `complete`。
- 失败产物标记 `failed` 或 `incomplete`，不得呈现为成功结果。
- 波形视图可作为 Artifact，但原始样本仍归 Dataset。
- FFT Artifact 必须记录 Dataset、通道、时间窗、窗函数、NFFT、重叠率、幅值归一化和算法版本。
- 报告必须记录引用的 Dataset/Artifact 版本或内容哈希。
- 删除源 Dataset 前必须检查 Artifact 和报告引用；不得隐式复制全部原始 Dataset。

### 5.7.1 Artifact Storage Contract

Artifact 文件与 SQLite 元数据分离存储，元数据记录相对 `storage_ref`，不得持久化任意绝对路径。MVP-0 文件布局：

```text
workspace/
  projects/{project_id}/
    artifacts/
      .staging/{artifact_id}.{attempt_id}.tmp
      {artifact_id}/
        content
        manifest.json
```

- 文件名和目录名由服务端生成；客户端不得提交可用于拼接路径的文件系统路径。
- `storage_ref` 只允许由 Artifact Storage Adapter 解析；路径必须经过 canonicalization，并确认仍位于当前 Workspace 根目录。
- `manifest.json` 至少记录 Artifact ID、Schema Version、Media Type、大小、SHA-256、来源引用、生成器版本和完成时间。
- 单个 Artifact 最大字节数由 NFR 配置控制；MVP-0 默认候选 100 MiB，超过限制返回 `ARTIFACT_SIZE_LIMIT_EXCEEDED`。
- 文件写入使用分块流式方式；禁止将大文件整体读入内存再写入。

### 5.7.2 原子提交流程

1. 创建 `pending` 元数据并分配唯一 `artifact_id`、`idempotency_key`。
2. 在 `.staging` 写入临时内容；同时计算 SHA-256 和字节数。
3. Flush 文件并执行持久化同步；写入临时 Manifest。
4. 校验 Media Type、大小、Hash、来源引用权限和必需元数据。
5. 在同一文件系统内原子 rename 到正式 Artifact 目录；若目标已存在，按幂等键核验是否为同一内容，不得覆盖不同内容。
6. 在数据库事务中将 Artifact 更新为 `complete`，写入最终 `storage_ref`、Hash、大小和 Outbox `artifact.created`。
7. 若数据库事务失败，文件进入可恢复的孤儿候选区；启动恢复器根据 Artifact 元数据与 Manifest 判断继续提交或隔离，不能直接向用户显示完成。
8. 任一阶段无法证明内容完整，状态为 `incomplete` 或 `failed`，保留诊断信息。

数据库和文件系统不具备共同 ACID 事务；上述协议以 staging、原子 rename、Hash、恢复扫描和 Outbox 实现可验证的一致性，不宣称跨资源原子事务。

### 5.7.3 Artifact 下载与访问

- 下载前校验 Project 权限、Artifact 状态必须为 `complete`、文件 Hash/长度与 Manifest 一致。
- 下载接口只返回内容，不触发生成、修订或状态变化；访问记录可写审计日志。
- 浏览器预览仅允许白名单 Media Type；HTML/SVG 不得作为可信主动内容直接同源执行。
- Artifact 的逻辑归档不立即删除文件；物理 GC 必须通过 §4.5 引用检查和 §12 存储策略。

## 5.8 Event Contract

事件用于跨模块通知，不作为唯一事实存储。公共字段：

```json
{
  "event_id": "uuid",
  "event_type": "dataset.completed",
  "event_version": "1.0",
  "occurred_at": "RFC3339 UTC",
  "producer": "data-engine",
  "correlation_id": "uuid",
  "causation_id": "uuid-or-null",
  "aggregate_ref": {"type": "dataset", "id": "uuid"},
  "payload": {}
}
```

规则：
- 事件版本独立管理；消费者必须按 `event_id` 去重，支持至少一次投递，不承诺 exactly-once。
- MVP-0 必须可靠发布 `dataset.completed`、`dataset.incomplete`、`task.succeeded`、`task.failed`、`artifact.created`；存在持久化失败记录时可发布 `artifact.failed`。
- `dataset.completed`、`dataset.incomplete`、`task.succeeded`、`task.failed` 和 `artifact.created` 必须与对应数据库状态变更保持事务一致，优先使用 Transactional Outbox；等价机制必须证明进程崩溃时不会出现状态已提交但事件永久丢失。`artifact.created` 只能在 Artifact 已进入 `complete`、文件持久化且 Hash 校验成功后发布；`pending/failed/incomplete` 不得发布 `artifact.created`。
- `stream.started`、UI 光标移动和临时进度刷新等瞬态事件不要求 Outbox，不得作为资产完整性的唯一依据。
- 事件 payload 保持小型；大文件通过引用传递。
- 事件不能取代资源查询 API。

## 5.9 Error Contract

```json
{
  "error": {
    "code": "DATASET_CHECKSUM_MISMATCH",
    "category": "integrity",
    "message": "Dataset integrity validation failed.",
    "retryable": false,
    "correlation_id": "uuid",
    "details": {}
  }
}
```

错误分类：
- validation
- authentication
- authorization
- not_found
- conflict
- resource_exhausted
- timeout
- transport
- device
- integrity
- internal

HTTP 映射原则：
- 400：请求格式/字段非法。
- 401：未认证。
- 403：无权限。
- 404：资源不存在。
- 409：状态冲突/幂等冲突。
- 412：If-Match/ETag 版本前置条件不满足。
- 413：请求体过大。
- 422：语义校验失败。
- 429：限流。
- 5xx：服务端错误。

错误码必须注册，前端按 code 显示可理解提示；不得只依赖自由文本 message。

## 5.10 API Contract 共通要求

- REST 资源命名保持一致，统一使用 `/api/v1`。
- 列表接口支持稳定分页（cursor 优先）、过滤和确定性排序。
- 有副作用的请求支持幂等键；非幂等操作不得自动重放。
- 资源更新必须携带 `If-Match`，使用 §5.1 定义的 ETag；版本冲突返回 412。
- 错误统一使用 Error Contract。
- 长任务接口立即返回 Task ID，不保持 HTTP 请求直到任务完成。
- 高频样本不走逐点 JSON REST。
- OpenAPI 3.1 是 API 机器可读契约，必须与实现自动一致性检查。

MVP-0 最小端点：

| 资源 | 端点 | 用途 |
|---|---|---|
| Health | `GET /api/v1/health`、`GET /api/v1/ready` | 服务存活/就绪 |
| Session | `POST /api/v1/session/exchange`、`POST /api/v1/session/refresh`、`DELETE /api/v1/session` | 会话生命周期 |
| Projects | `GET/POST /api/v1/projects`、`GET/PATCH /api/v1/projects/{id}` | 项目管理 |
| DataSources | `GET/POST /api/v1/projects/{id}/datasources`；连接/断开子资源 | 数据源管理 |
| Variables | `GET /api/v1/datasources/{id}/variables` | 变量发现 |
| Streams | `POST /api/v1/datasources/{id}/streams`、`GET /api/v1/streams/{id}`、`POST /api/v1/streams/{id}/stop` | 订阅和停止 |
| ExperimentRuns | `GET/POST /api/v1/projects/{id}/experiment-runs`、`GET /api/v1/experiment-runs/{id}` | ExperimentRun 创建和追溯查询 |
| Datasets | `GET/POST /api/v1/projects/{id}/datasets`、`GET /api/v1/datasets/{id}`、`GET /api/v1/datasets/{id}/manifest`、`GET /api/v1/datasets/{id}/samples` | Dataset 管理、Manifest 和有界样本窗口读取/回放 |
| Dataset Exports | `POST /api/v1/datasets/{id}/exports` | 创建导出 Task；返回 202、Task ID，完成后生成 Export Artifact |
| Tasks | `GET /api/v1/tasks`、`GET /api/v1/tasks/{id}`、`POST /api/v1/tasks/{id}/cancel` | 任务查询和取消 |
| Agent Runs | `POST /api/v1/agent/runs`、`GET /api/v1/agent/runs/{id}`、`POST /api/v1/agent/runs/{id}/cancel` | AI 编排、查询和取消 |
| Tool Invocations | `GET /api/v1/agent/runs/{id}/tool-invocations`、`GET /api/v1/tool-invocations/{id}` | 工具调用审计与结果引用查询 |
| Analysis Runs | `POST /api/v1/projects/{id}/analysis-runs`、`GET /api/v1/analysis-runs/{id}`、`POST /api/v1/projects/{id}/analysis-workflows`、`POST /api/v1/analysis-runs/{id}/rerun` | 创建分析/工作流 Task 或以冻结请求重跑，均需 Idempotency-Key，返回 202 + Location |
| Event Tickets | `POST /api/v1/events/tickets` | 为已认证 Session 申请一次性 SSE Ticket |
| Artifacts | `GET /api/v1/projects/{id}/artifacts`、`GET /api/v1/artifacts/{id}`、`GET /api/v1/artifacts/{id}/content` | 产物查询和内容下载 |
| Events | `GET /api/v1/events/stream` | SSE 事件流 |
| Probes | `GET /api/v1/hardware/probes` | 枚举本机 Probe 及能力（MVP-1） |
| Hardware Sessions | `POST /api/v1/projects/{id}/hardware-sessions`、`GET /api/v1/hardware-sessions/{id}`、`POST /api/v1/hardware-sessions/{id}/disconnect` | 创建只读会话、查询和断开（MVP-1） |
| Firmware Images | `POST /api/v1/projects/{id}/firmware-images`、`GET /api/v1/firmware-images/{id}` | 固件登记、Build ID/Hash 和元数据查询（MVP-1） |
| Firmware Variables | `GET /api/v1/firmware-images/{id}/variables` | ELF/DWARF 符号变量发现（MVP-1） |
| Hardware Reads | `POST /api/v1/hardware-sessions/{id}/variable-reads`、`POST /api/v1/hardware-sessions/{id}/register-reads` | 有界只读变量/白名单寄存器读取（MVP-1） |

MVP-1 Hardware API 仅在 Hardware Read-only 准入通过后启用。创建 Hardware Session 必须显式请求 `access_mode=read_only`；服务端基于 Probe 能力、目标芯片、固件 Build ID 和用户权限校验后创建会话。任何未知或非只读 access_mode 均拒绝。变量读取请求必须引用已登记 FirmwareImage 和 VariableDefinition，不接受任意地址作为普通变量读取参数。寄存器读取仅允许设备描述与策略共同批准的白名单范围，并返回证据记录。MVP-1 不提供通用 GDB 命令透传端点。

`GET /api/v1/datasets/{id}/samples` 必须要求 `from_sample_index`、`sample_count`，可选 `channel_ids`；服务端实施最大窗口限制，不允许一次请求无界读取整个 Dataset。响应使用 `application/vnd.servobuddy.samples-v0`，样本编码沿用 Dataset v0 的 sample-major `float32 + uint8 quality_code` 布局，并通过响应头返回起始序号、样本数、通道顺序和时间基准。Monitor 回放按时间轴分段读取，不把高频样本转换为逐点 JSON。`GET /api/v1/monitor/samples` 用同一编码读取当前显示历史里仍保留的原始样本，单次窗口不超过当前显示环点数，显示环默认 2048，可在 100 到 20000 之间调整；已经滚出显示环的序号以 quality code 1 占位。启动仿真流时可带 `rate_hz` 和 `max_points`。`GET /api/v1/probes?kind=STLINK|JLINK` 只返回发现到的序列号，不创建调试会话。`POST /api/v1/probe/write` 在探针会话 RUNNING 时写入当前采样变量。`POST /api/v1/probe/erase` 和 `POST /api/v1/probe/download` 只在采集停止后执行，下载文件保存在工作区内。停止后的区间统计读取这些原始值，不把 min/max 包络当成样本。

导出必须使用 `POST`，不得通过 GET 产生持久化副作用。请求携带 Idempotency-Key，创建导出 Task 并返回 `202 Accepted` 与 `task_id`；Task 成功后创建新的 Export Artifact。`GET /api/v1/artifacts/{id}/content` 只负责下载已完成 Artifact，不创建或修改资源。

API 模块在 Gate 2 验收前须生成所负责端点的 OpenAPI 3.1 定义，并执行适用的 Schema 正反例、状态码、权限、分页、幂等、并发冲突和前后端类型一致性测试；Gate 3 对全部 MVP-0 端点复核。

Dataset 导出采用 CSV + sidecar JSON Manifest：
- CSV 列顺序固定为 `sample_index,time_ns`，随后按 `layout_index` 为每个通道输出 `<channel_name>,<channel_name>__quality_code` 两列。
- `time_ns = t0_ns + sample_index × period_ns`。
- `quality_code` 输出 0～4 的整数。`MISSING` / `DECODE_ERROR` 对应的 value 列留空，不得静默填 0；有效性由 quality code 列表达。
- sidecar 包含 Dataset ID、Manifest Hash、采样率、t0、period、通道定义、质量计数、导出格式版本和原始 Chunk Hash。
- 导出生成新的文件 Artifact，不修改原 Dataset。
- 导出操作必须校验 Project 权限和文件大小限制。

## 5.11 Schema 冻结要求

以下契约是 MVP-0 / MVP-1 的准入对象：
- MVP-0：Asset ID、Dataset、Task、Agent Run、Artifact、Event、Error、Permission。
- MVP-1：Hardware Session、Probe Capability、FirmwareImage、VariableDefinition、ProbePort / DebugSessionPort、DataSource Adapter Capability、Model Specification、ServoLib ABI。
- 每个 Schema 必须有正例、反例、边界值和兼容性测试。
- Schema 变更需记录版本、迁移策略和影响模块。

---

## 5.12 跨领域引用与快照不变量

本节为 Dataset、Task、ExperimentRun、Artifact、HardwareSession 等跨模块对象提供统一约束；具体字段仍以各自 Contract 为准。

1. 所有跨领域引用必须使用 `{type, id}`；如引用对象可变，必须同时记录 `version`；如引用内容不可变，必须记录 `content_hash`。
2. 引用不存在、版本不匹配或 Hash 不匹配时，消费者必须拒绝执行或将结果标记为不可验证，不得静默改用“最新版本”。
3. 运行类对象（ExperimentRun、Task、AgentRun、Simulation Run、HardwareSession）创建后必须冻结关键输入快照；后续配置变化不得回写历史 Run。
4. Dataset、FirmwareImage、ServoLib Manifest、Model Revision 和已完成 Artifact 均按不可变内容处理；元数据生命周期状态可变化，但不得篡改内容事实。
5. 级联删除默认禁止。删除/归档前必须执行引用检查并返回影响清单；物理文件 GC 与业务删除分离。
6. Asset Catalog、搜索索引和 UI 缓存是可重建投影；其丢失不得导致领域事实丢失。
7. 任何跨模块异步处理必须携带 `correlation_id`；由某一命令触发的事件/Task 还应携带 `causation_id`。

## 5.13 Hardware / Probe / Firmware Contract（MVP-1）

本节定义 ServoBuddy 自己的端口契约，不继承第三方调试工具的内部对象或调用结构。

### ProbePort

Probe Adapter 必须实现以下逻辑操作：
- `enumerate() -> ProbeDescriptor[]`
- `get_capabilities(probe_id) -> ProbeCapabilities`
- `open_session(probe_id, target_profile, options) -> DebugSession`
- `close_session(session_id) -> Result`
- `get_health(session_id) -> SessionHealth`

`ProbeDescriptor` 至少包含 `probe_id`、`vendor`、`product`、`serial_hash`、`adapter_id`、`adapter_version`、`transport` 和 `capabilities`。序列号默认脱敏或 Hash 化，不进入普通日志和 AI 上下文。

### DebugSessionPort

只读会话必须实现：
- `get_target_info(session_id)`：目标芯片、内核、连接状态和调试能力。
- `get_firmware_identity(session_id)`：运行固件 Build ID；无法可靠识别时返回 `identity_status=unknown`。
- `read_variables(session_id, variable_refs, sample_options)`：只接受已验证 FirmwareImage 下的 VariableDefinition。
- `read_registers(session_id, register_refs)`：只接受策略白名单中的寄存器定义。
- `start_read_stream(...) / stop_read_stream(...)`：若底层支持连续采集，则输出统一 DataSource 样本。
- 所有操作必须支持 timeout、cancel 或明确声明不可取消；错误映射到统一 Error Contract。

### Firmware Symbol Contract

- ELF/DWARF 解析结果绑定 `firmware_image_id`、文件 SHA-256、Build ID、目标架构、编译器信息和解析器版本。
- `VariableDefinition` 至少包含稳定 `variable_id`、符号名、数据类型、维度、单位（未知可空）、读写能力、地址定位信息、所属 FirmwareImage 和来源位置。
- 地址不是稳定身份；固件重新编译或 Build ID 变化后，旧地址映射必须失效并重新解析。
- 不支持的类型、优化掉的符号、不可安全读取的变量必须显式标记，不得猜测地址或类型。

### Adapter 隔离与能力协商

- Adapter 启动时声明协议版本、能力集合、最大并发会话数和已知限制。
- Application Service 根据能力协商决定是否开放功能；不支持的能力返回明确错误，不得静默降级。
- 厂商 SDK、GDB Server 和 Probe 进程不得成为 Domain Module 的依赖；通过 Adapter Host / IPC 接入。
- 同一 DataSource Contract 用于 Simulator、Hardware Telemetry 和 Dataset Replay；不同来源只允许在 Adapter 层存在差异。

# 6. 权限、安全与信任边界

## 6.1 权限模型：分层 + 资源范围 + 动作范围

L0～L3 仅表示风险等级，不足以单独构成完整授权。每次工具调用必须同时校验：

1. **主体**：用户、Agent、系统服务。
2. **资源范围**：Workspace、Project、Device、Dataset、Model 等。
3. **动作**：read、analyze、derived_artifact.create、update、delete、export、device_write。
4. **风险等级**：L0～L3；派生资产写入是受限动作能力，不构成通用 L2 授权。
5. **上下文**：当前 Project、设备连接状态、数据版本。
6. **审批策略**：是否要求用户确认。
7. **审计策略**：是否记录参数和结果摘要。

## 6.2 风险等级与派生资产写入能力

| 等级/能力 | 含义 | 示例 | MVP-0 |
|---|---|---|---|
| L0 | 只读 | 查看项目、变量、参数、Dataset 元数据 | 允许 |
| L1 | 分析 | 统计、FFT、滤波分析、生成摘要 | 允许（受资源限制） |
| L1-D | 派生资产写入（受限能力，不等同于通用 L2） | 在当前 Project 内创建新的报告、图表、频谱等派生 Artifact；不修改源 Dataset、正式参数或设备配置 | MVP-0 允许白名单工具；明确用户意图、资源范围和审计 |
| L2 | 虚拟工程写入 | 修改仿真参数、创建/修改虚拟实验、生成候选配置 | MVP-0 不开放；MVP-1 按策略开放 |
| L3 | 物理写入/控制 | 写真实设备参数、擦除或下载 Flash、启动/停止电机、改变运行模式 | 用户界面已开放变量写入、擦除和下载；电机控制和 AI 工具写入仍关闭 |

## 6.3 人工操作与 AI 操作区分

- 用户在正常 UI 中创建项目、保存文档等常规操作，不应被不必要地要求逐项审批。
- AI 发起的有副作用操作，按风险和资源策略审批。
- AI 不得将用户对话中的模糊表达视为物理设备写入授权。
- L3 即使未来开放，也必须由独立 Device Safety Service 执行硬性联锁；Agent 不参与实时安全闭环。

## 6.4 MVP-0 本地 API 安全

- 审阅者于 2026-12-17 要求公开查看：服务监听 0.0.0.0，本机仍可用 127.0.0.1 打开。
- Launcher 使用安全随机源生成一次性 Bootstrap Token，通过本机启动流程交给浏览器；不得写入 URL、Referer、日志或持久化明文。
- Browser 通过 `POST /api/v1/session/exchange` 交换短时 Session Token；Bootstrap Token 只能使用一次并立即失效。
- Session Token 默认仅保存在前端内存，不写 localStorage/sessionStorage。初始过期策略为 30 分钟无操作、最长 8 小时绝对过期，最终值经安全评审确认。
- REST 使用 Authorization Bearer Header；SSE 使用带 Authorization Header 的 fetch 流式请求，不得把 Token 放入 query string。
- 若 MVP-0 启用 WebSocket，必须通过已认证 REST 获取一次性短时 Stream Ticket；连接后首帧提交，服务端立即消费并绑定连接。Ticket 不得出现在 URL。MVP-0 默认采用 SSE；未启用 WebSocket 时不实现 Stream Ticket。
- 审阅者于 2026-12-17 要求网上发布、任何人可打开：不再因 Host 或 Origin 不是本机而拒绝请求。会话令牌校验仍然保留。
- 审阅者于 2026-12-17 要求登录已发布的查看页后，在浏览器里导入 CSV 并运行已交付的 V1.5 分析。该页面不启动本机 Python 服务：导入、数据集、样本和 V1.5 算法在当前标签页内存中完成，算法实现仍是 `signal_tools`，由浏览器内的 Pyodide 与 NumPy 执行。刷新页面后数据消失。本机 127.0.0.1 服务路径保持不变。波形数据不发给外部模型。
- 审阅者于 2026-12-17 要求 Render 预览跑完整的现有服务。未设置 `SERVOBUDDY_ACCESS_PASSWORD` 时不增加口令。设置后，页面和 API 在会话交换之前先校验 HttpOnly 口令 Cookie；健康检查不要求口令，也不返回数据。口令不得写入仓库、日志或页面。
- 文件上传/下载必须通过资源 ID 授权，不接受任意绝对路径；执行 canonical path 检查，拒绝路径穿越和越出受控数据根目录的符号链接。
- 首期优先采用内存 Bearer Token；若采用 Cookie，必须额外实施 SameSite、CSRF Token 和 Origin 校验。
- 限制请求体大小、上传文件类型和资源访问范围；危险动作必须记录审计日志。
- 日志和错误响应不得泄露 Token、密钥或敏感文件路径。

安全自动化测试必须覆盖：
- 无效、过期、撤销 Token 和重复使用 Bootstrap Token。
- 非本机 Host 与 Origin 可以打开查看页；无效会话仍然拒绝。
- 跨 Project 资源访问、路径穿越、符号链接越权。
- 上传超限和非法文件类型。
- SSE 无效 Session；若启用 WebSocket，再覆盖无效或重复 Stream Ticket。
- Token/密钥泄露检查。
- MVP-0 Tool Registry 不存在 L3 设备控制工具，后端伪造调用也必须拒绝。

ADR-110 只有在上述测试全部通过并附测试报告后才能转为 ACCEPTED。

## 6.5 教材资源安全

- HTML 交互 Demo 使用 sandbox iframe 或等效隔离容器。
- 默认不授予顶层导航、弹窗、下载、同源脚本等高权限。
- 通过受限 postMessage Schema 与宿主通信，校验 origin、source 和消息结构。
- 不允许 Demo 直接访问宿主文件系统、数据库或命令执行。
- 外部资源默认禁用或白名单化。
- SVG 若包含脚本、外部引用或交互内容，按不可信活动内容处理；静态 SVG 也需清理危险属性和外链。
- 内容路径必须限制在教材根目录内。

## 6.6 Prompt Injection 与不可信内容

网页、教材、CSV、日志、设备返回文本和文件内容都视为不可信数据，不得改变系统策略、权限、审批规则或工具注册表。工具授权由宿主策略代码执行，不由模型自行决定。

## 6.7 审计字段

至少记录：
- actor / actor_type
- project_id / resource_ref
- action / risk_level
- agent_run_id / task_id / correlation_id
- tool_id / tool_version
- 参数摘要（敏感字段脱敏）
- 授权结果
- 审批人、审批时间、拒绝原因
- 执行结果、错误码和 Artifact 引用
- 时间戳

---

# 7. AI Workflow Orchestration（新增核心设计）

## 7.1 定位

AI Agent 是跨模块任务编排入口，不是业务逻辑执行容器。Agent 理解用户意图、解析上下文、制定计划、调用受控工具、展示执行过程并总结结果。真正的业务规则和数据处理由领域服务实现。

## 7.2 运行流程

```text
User Message
  -> Context Resolver
  -> Intent / Plan
  -> Plan Validator
  -> Permission Policy
  -> Approval Gate (if required)
  -> Tool Registry
  -> Application Service
  -> Task / ExperimentRun
  -> Artifact / Event
  -> Agent Summary
  -> Workspace Deep Link
```

## 7.3 上下文对象

Agent 可引用：
- Workspace / Project。
- Device / Axis。
- DataSource / StreamSession。
- Dataset / Channel。
- Experiment / ExperimentRun。
- Algorithm / Model / Twin Revision。
- Knowledge Reference。
- Artifact。
- 当前工作区布局和选中对象（仅作为上下文，不自动赋予权限）。

每个引用都必须校验资源存在、归属和版本；不能只凭名称推测资源 ID。

## 7.4 工具注册表

每个工具必须声明：
- tool_id / name / version。
- input_schema / output_schema。
- domain。
- required_permissions。
- risk_level。
- side_effects。
- timeout_ms。
- idempotent。
- supports_cancel。
- resource_limits。
- audit_policy。

工具调用结果必须由宿主校验 Schema。模型不得自行声明工具成功；只有真实工具返回成功才可向用户报告成功。

## 7.5 MVP-0 工具白名单

允许：
- `project.get`
- `dataset.list`
- `dataset.get_manifest`
- `dataset.get_summary`
- `dataset.read_window`（受数据量限制）
- `analysis.statistics`
- `analysis.fft`（通过精度与资源验证后启用）
- `artifact.create_report`：仅允许创建新的派生报告 Artifact；权限为 `derived_artifact.create`（L1-D），作用域限定当前 Project；不得覆盖既有 Artifact 或修改源 Dataset；必须记录 source_refs、generator、参数快照和审计记录。
- `artifact.get`

禁止：
- 任意文件读写。
- 任意 Shell / Python 执行。
- 未登记 MCP Tool。
- 真实设备写入。
- L3 物理控制。
- 绕过 Application Service 直接访问数据库。

### MVP-1 Hardware Read-only Tool 白名单

MVP-1 首批工具只允许：
- `hardware.list_probes`
- `hardware.connect_readonly`
- `hardware.get_session_info`
- `firmware.inspect_image`
- `firmware.list_variables`
- `hardware.read_variables`
- `hardware.read_registers`（仅限明确白名单地址/外设范围，并按设备能力和权限检查）
- `telemetry.start_read_stream`
- `telemetry.stop_stream`
- `rtos.inspect_tasks`（目标与插件支持时）

所有硬件工具必须声明 `required_permissions`、`risk_level`、`side_effects`、`timeout_ms`、`cancellation_policy`、`evidence_schema`。MVP-1 禁止写入类工具注册；禁止通过通用 GDB 命令、脚本执行或任意内存读写接口绕过白名单。变量读取必须绑定 FirmwareImage / Build ID，禁止把旧固件符号表用于新固件地址空间。

## 7.6 大数据上下文与 Provider 数据边界

大波形不能整体塞入模型上下文。Agent 先取得 Dataset 元数据和统计摘要；需要分析时由工具在后端按时间窗、通道和采样预算读取；模型收到摘要、指标和 Artifact 引用。数据窗口、下采样参数和分析版本均需记录。

MVP-0 必须提供确定性 Test/Mock Provider，并通过与生产 Provider 相同的 Provider Adapter 接口接入。Mock 测试覆盖正常只读分析、工具参数生成、越权拒绝、工具超时/错误、多工具顺序编排，以及 Task/Artifact 结果总结。MVP-0 E2E 验收 Provider Adapter、上下文解析、工具路由、权限、Task、Artifact、审计和恢复，不以 Mock 输出证明真实模型质量；真实模型供应商不阻塞 MVP-0。

默认禁止向外部模型发送原始波形、完整 Dataset 文件、固件镜像、密钥和本地文件内容。默认仅允许发送完成任务所需的最小化指令、去标识化资源类型和统计摘要。Project 名称、设备序列号、客户名称、路径和源码片段默认脱敏或不发送。Provider 必须声明 `local_only`、`metadata_only` 或 `user_approved_payload` 模式；超出 metadata-only 范围的数据发送前必须展示数据范围并取得用户明确授权。审计记录 Provider、数据类别、脱敏策略和授权结果，不记录秘密本身。

## 7.7 人机协同

- 计划展示：复杂多步骤任务展示步骤和输入对象。
- 运行展示：显示工具名、状态、耗时、进度和错误。
- 审批展示：明确展示动作、资源、参数差异和风险。
- 用户可取消可取消任务。
- 用户可从结果打开 Monitor / Simulation / Knowledge / Artifact 工作区。
- AI 不能静默更改正式参数；参数修改先形成候选版本或变更集。

## 7.8 MVP-0 示例：分析速度环 Dataset

1. 用户：“分析这个速度环实验的波形，看看有没有明显振荡。”
2. Context Resolver 确认当前 Dataset ID、Project 和选择的通道。
3. Agent 检查 Dataset 完整性和通道单位。
4. Agent 创建 Agent Run。
5. Agent 调用 `dataset.get_summary`。
6. Agent 根据结果创建 `analysis.statistics` Task。
7. 分析服务输出均值、峰峰值、RMS、稳态区间等结构化结果。
8. 如 FFT 已启用，调用 `analysis.fft` 并记录窗函数、NFFT、重叠率。
9. 创建报告 Artifact，引用 Dataset ID、哈希、分析工具版本和参数。
10. Agent 汇总结果，并提供打开频谱/波形/报告的工作区入口。
11. 全流程写入审计记录。

---

## 7.9 Task Service 与 Worker Pool 详细设计

Task Service 是所有长耗时后台工作的统一执行入口。Analysis、FFT、报告、导出和固件解析（MVP-1）只能提交 Task，不得自行创建线程池或绕过任务状态机。

```text
Application Use Case
  -> Task Service (validate / idempotency / persist)
  -> Task Queue (DB-backed MVP-0)
  -> Worker Pool
       -> Input Resolver
       -> Domain Service (Analysis / Export / Report)
       -> Result Validator
       -> Artifact Service (if needed)
       -> Task Service (complete / fail)
```

**模块边界：**
- Task Service 拥有 Task、Attempt、Lease 和调度状态。
- Worker Pool 只负责领取、执行和报告结果；不得自行修改 Task 数据库记录。
- 业务服务只接收已解析的输入 DTO 和资源预算，不持有 Task Repository。
- MVP-0 使用数据库持久化队列；进程内队列仅用于唤醒 Worker，不作为任务事实源。
- Worker 崩溃后由 Lease 恢复机制接管；不得依赖进程内内存队列恢复任务。

**执行步骤：**
1. Application Use Case 校验 Project 权限、输入资源、幂等键和资源预算。
2. Task Service 保存 Task 与输入快照，状态依次为 `created`、`validating`、`queued`。
3. Worker 原子领取并创建 Attempt / Lease。
4. Input Resolver 校验 Dataset Manifest Hash、Artifact Hash 和引用版本。
5. Worker 调用对应 Domain Service；执行期间报告进度和心跳。
6. Result Validator 校验输出 Schema、引用完整性和资源限制。
7. 需要产物时调用 Artifact Service；Artifact 完成后 Task 才可成功。
8. Task Service 原子提交终态、Attempt 记录和 Outbox 事件。

**MVP-0 Worker 类型：**`analysis.statistics`、`analysis.fft`、`analysis.stft`、`analysis.compare`、`analysis.correlation`、`analysis.transient`、`analysis.transform`、`analysis.workflow`、`artifact.create_report`、`dataset.export`、`dataset.import`（V1.12-A0A5 登记 A2～A5 类型）。未登记类型一律拒绝，不允许模型动态创建 Worker 类型。

## 7.10 Artifact Service 与报告生成流程

Artifact Service 是派生产物的唯一创建入口。任何模块不得直接向 Artifact 目录写入正式文件或自行修改 Artifact 元数据。

**报告生成流程：**
1. Agent 将报告意图转换为结构化 `ReportRequest`，包括标题、报告类型、Dataset/AnalysisResult 引用和模板版本。
2. Tool Registry 检查 `derived_artifact.create` 权限、Project 作用域和当前用户授权。
3. Application Use Case 创建 `artifact.create_report` Task，固定输入引用与 Hash。
4. Worker 读取已完成的 AnalysisResult，不重新猜测或补造测量值。
5. Report Renderer 使用受控模板生成 HTML/PDF（MVP-0 只启用已验证格式）；所有数字必须来自输入 AnalysisResult 或明确标记为用户描述。
6. Artifact Service 执行 staging、Hash、原子提交和 Outbox。
7. Task 成功后 Agent Run 汇总 Artifact ID、来源和工作区入口。

报告必须区分“测量结果”“算法计算结果”“AI 解释”和“用户备注”；AI 解释不得伪装为测量值。若分析结果缺失、Dataset incomplete 或来源 Hash 不匹配，默认拒绝生成正式分析报告，或明确标记为非正式诊断草稿。

## 7.11 Agent Orchestrator 执行细节

## 7.11.1 Data Import & Normalization（A0 外部数据导入与标准化）

Data Import 位于外部文件与 Dataset/Analysis 之间，是独立的导入应用能力。它负责解析、结构解释、校验和标准化，不负责分析算法。统一流程：文件探测 → 有限预览 → 用户确认映射 → 全量校验 → 标准化 → 原子提交。自动识别只提供候选建议，不能替代用户对关键语义的确认。

### 7.11.1.0 A0 实施决议（已冻结）

下列决议用于收敛实现，避免过度防御导致无法开工。A0 首刀范围批准见 §15.3（V1.11-A0-Gate）；**不改变 D01～D05，不修改 Binary Chunk v0 / quality code 枚举。**

| # | 议题 | 决议 |
|---|---|---|
| 1 | Gate | A0 **单独**做范围批准，不绑进 TASK-001 Simulator 切片。 |
| 2 | 首刀格式 | **A0 = CSV/TXT + XLSX**。MAT v4/v5/v7、NPY/NPZ 定为 **A0.1**，首刀不做。旧 XLS / HDF5 / TDMS / MDF / 厂商 Binary 更后。 |
| 3 | Dataset 身份 | 导入成功后复用现有 `simulator.uniform.float32.v0` 存储布局；`source.type = "import"`，并写入 provenance（源 Hash、映射快照、Adapter 版本）。**不新开 Profile。** |
| 4 | 数值落地 | 通道写入前转为 float32。可表示则转换并在 ImportReport 记精度警告；溢出或非有限 → 该样本 `DECODE_ERROR`（value=0.0f）；整列全失败则拒绝提交 Dataset。 |
| 5 | 均匀容差 | 判定 Uniform：时间严格单调；`period = median(Δt)`；每个间隔满足 `abs(Δt - period) ≤ max(1 ns, 1e-6 × period)`。否则 Non-uniform，不得生成 complete Dataset。 |
| 6 | Task/API | Probe/Preview/Map **同步**。Commit 走长任务 **`dataset.import`**（Idempotency-Key）；结果进 Task Center。 |
| 7 | 单位 | 首刀白名单：`s/ms/us/ns`、`A/mA`、`V/mV`、`deg/rad`、`Hz/kHz`、无量纲/`1`。白名单外允许用户填比例+偏置；量纲冲突拒绝。只记录、不猜。 |
| 8 | 缺失/异常 | 空单元格/`NaN` → `MISSING`；无法解析的文本 → `DECODE_ERROR`；`Inf` → `DECODE_ERROR`。禁止填 0 冒充有效。饱和仅当用户给出阈值时标记 `SATURATED`。 |
| 9 | 时间默认 | 相对时间：`t0_ns=0`，`clock_domain=import_relative`。绝对时间无时区：提交前必须选时区，禁止默认 UTC。 |
| 10 | ImportAsset | 不兼容数据可查看与导出 ImportReport；与 Project 同寿并纳入备份。重采样/对齐只能显式新 Task（属 A3），生成新 Derived Dataset。 |
| 11 | 导出往返 | 必须能无歧义导入本产品导出的 CSV + sidecar。第三方文件仍走映射向导。 |
| 12 | 明确不做 | 自动插值、滤波、去趋势、静默重采样、多文件乱合并、执行宏/公式/脚本。 |

### 7.11.1.1 格式范围

**A0 首刀（本决议）：**
- CSV/TXT：编码、分隔符、引号/转义、注释行、十进制符号；必须兼容本产品导出 CSV+sidecar。
- XLSX：多 Sheet、区域选择、多行表头、空行和合并单元格诊断；只读缓存值，不执行公式。

**A0.1（紧随，不堵 A0 Gate 2）：** MAT v4/v5/v7（不含 v7.3）、NPY/NPZ。

**2026-12-17 补充（许）：** 导入向导在 CSV/TXT/XLSX 上增加说明行、自定义表头行与数据起始行、无表头时的 `col_N` 或手动命名、无时间列时必须填写采样率、时间单位 s/ms/μs/ns、行列转置、同一文件多组时间轴由用户指定其中一列、非均匀采样识别并标记、空值与无法解析单元格按既有质量码处理、通道单位。多文件可按同一列映射分别导入；表头一致的 CSV/TXT 可追加合并为一个新数据集。对齐与重采样不在导入里静默执行，仍由既有处理生成派生 Dataset。同日将 MAT v4/v5/v7（不含 v7.3/HDF5）纳入该向导。NPY/NPZ 仍不做。上述补充不改写本表第 2 行在 2026-12-16 的冻结表述。

**更后 Adapter：**旧式 XLS、MAT v7.3/HDF5、TDMS、MDF/MF4、厂商专有 Binary。凭内容/签名识别，不凭扩展名宣称兼容。

### 7.11.1.2 导入流程与映射

1. **Source**：用户明确选择文件；记录文件名、大小、探测类型和 SHA-256。原始文件只读保留。
2. **Probe**：Adapter 探测格式版本、编码/分隔符、Sheet、候选表头和数据区域。
3. **Preview**：展示有限样本与候选映射；大文件不得整体载入内存。
4. **Map**：用户确认数据区域、Sheet、表头、行列方向、时间列、通道列、名称、dtype、单位。
5. **Validate**：分块校验全量数据（类型、时间轴、缺失、NaN/Inf、资源上限）。
6. **Normalize**：仅执行已确认的列映射、转置、白名单/显式单位换算、float32 落地；不得插值/滤波/重采样/填缺。
7. **Commit**：均匀且合规 → `dataset.import` Task → Dataset staging/finalize。否则保留 ImportAsset + ImportReport，不伪造 complete Dataset。

列名缺失/重复时先给导入作用域临时显示名，确认后再生成稳定 `channel_id`。ImportProfile 可复用；结构不匹配必须重新预览，禁止盲套。

### 7.11.1.3 时间轴与 Dataset Profile 边界

时间只来自用户指定时间列、文件明确采样率/起始时间，或用户输入；不得按行数或列名猜采样率。

- **Uniform**：满足 §7.11.1.0 容差 → 可写 complete Dataset（`period_ns` 取自 median Δt）。
- **Non-uniform / Multi-rate / Invalid**：保留为 ImportAsset（`profile_incompatible` / `analysis_not_ready`），不得进要求均匀采样的分析。

A0 不修改 Binary v0。后续重采样/对齐属 A3，必须生成新 Derived Dataset，不得覆盖原始导入结果。

### 7.11.1.4 单位、类型、缺失值和安全

- 保留原始列名、单位字符串、dtype；规范单位与换算按 §7.11.1.0。
- 缺失/异常映射按 §7.11.1.0；非数值列只作元数据。
- 路径限制在授权 Workspace；防 Zip Slip/压缩炸弹；限制大小、维度、解析时间与内存（具体阈值 Benchmark 后写入 NFR，实现先用保守默认并在配置中明示）。
- 预览与正式导入共用同一解析语义。

### 7.11.1.5 追溯与输出

ImportJob 固定：源 SHA-256、Adapter 名/版本、映射快照、时间轴与通道映射、单位换算、异常计数、目标 Dataset ID/Manifest Hash 或失败原因。

输出：ImportSource、ImportJob、ImportProfile、ImportReport；成功时另有 standard Dataset（`source.type=import` + provenance）。A1+ 只消费 complete 且 Profile 兼容的 Dataset，不直接读原文件或 ImportAsset。

Agent Orchestrator 采用状态驱动编排，不把模型对话历史当作事务状态。

**执行阶段：**
- Resolve：解析 Project、选中资源、版本和权限范围。
- Plan：生成有向无环 Plan；MVP-0 串行执行。
- Validate：检查工具白名单、Schema、依赖、资源预算和权限。
- Dispatch：为每一步创建 ToolInvocation；长任务创建 Task。
- Observe：订阅 Task/Event，更新进度；不轮询高频数据。
- Recover：对超时、断连和 Worker 重启按 Task/ToolInvocation 契约恢复。
- Summarize：只基于持久化结果生成答复，附资源引用和失败项。

**模型与工具隔离：**
- 模型只生成受 Schema 约束的计划和参数，不直接访问 Repository、文件系统、Shell、Probe 或数据库。
- Tool Registry 在每次调用前重新执行权限检查；不能只依赖 Plan 阶段的一次检查。
- 工具输出必须经 Schema Validator；超过上下文预算的输出转为 Artifact/摘要引用。
- 模型超时或 Provider 断连不应自动取消已经成功创建的 Task；Agent Run 状态可等待恢复或标记失败，但 Task 保持自身真实状态。
- 同一 Agent Run 的 ToolInvocation 按 `step_id` + `tool_id` + 输入 Hash 建立幂等键，避免 Provider 重试造成重复副作用。

## 7.12 基础 Analysis Service 与 Analysis Workbench 详细设计

基础分析按 A0→A1→A2→A3→A4→A5 依赖顺序交付。A0 将外部文件解析并标准化为符合既有 Dataset Profile 的 Dataset；A1 及后续分析只通过 Dataset Query Port 读取已完成 Dataset。Analysis Service 不直接解析用户文件、不连接 DataSource、不操作 UI、不直接写 Artifact。它读取已验证、有界的样本窗口，返回统一 AnalysisResult / DerivedSignal。浏览器只负责交互与绘制，不承担权威数值计算。

### 7.12.0 AnalysisRun 与 Task 的关系

`AnalysisRun` 保存一次分析请求的不可变输入快照和结果引用；`Task` 负责调度执行。两者一对一关联：
- AnalysisRun 创建后绑定 Dataset Manifest Hash、通道、样本窗口、时间基准、质量策略、算法参数、参数 Schema 版本和算法版本。
- Task 可重试多次，但 AnalysisRun 的输入快照不变；每次 attempt 记录实际执行环境和依赖版本。
- AnalysisRun 状态由 Task 状态投影为 `queued / running / succeeded / failed / cancelled`，不得维护两套相互矛盾的执行状态。
- 用户修改任一影响结果的参数，必须创建新的 AnalysisRun 和 Task，不得覆盖旧结果。
- AnalysisRun 完成后保存 result_ref；大数组使用有界序列引用或 Artifact，不放入普通 API 响应或 Agent 上下文。

### 7.12.1 统一 Signal、输入与结果模型

**Signal Reference** 是数据引用，不是第二份原始数据。至少包含：
- `signal_id`、`source_dataset_id`、`source_manifest_hash`、`channel_id`。
- `from_sample_index`、`sample_count`、`time_base`、`sampling_rate` 或显式时间戳引用。
- `unit`、`dtype`、质量策略和有效样本计数。
- 若为派生信号，包含 `derived_signal_id`、操作定义版本及完整 source_refs。

AnalysisRun 输入至少包含 Dataset/Manifest Hash、Signal Reference 列表、样本窗口、quality_policy、analysis_type、参数 Schema 版本、参数值、algorithm_version、resource_limits 和 correlation_id。

**DerivedSignal** 记录输入 Signal 引用、操作名称/版本、参数、时间轴处理、单位传播规则、输出数据类型、输出样本范围和内容 Hash。原始 Dataset 永远不可被分析操作覆盖；派生结果必须作为新资产或有界临时结果保存。

**AnalysisResult** 是一次分析计算的统一输出对象；前端以“一个结果、多个关联视图”消费，而不是按工具拆独立结果页。至少包含：
- `analysis_result_id`、`analysis_run_id`、`analysis_type`、`algorithm_version`、`implementation_version`、参数 Schema 版本与冻结参数。
- 输入 Dataset/Manifest Hash、Signal/Channel、样本窗口、时间范围和质量策略。
- `metrics[]`：名称、数值、单位、有效样本数、排除样本数和定义标识。
- `tables[]`：峰值、谐波、特征或比较表（可为空）。
- `series_ref[]` / `charts[]` / `artifact_ref[]`：有界序列、ChartSpec 或 Artifact 引用。
- `derived_signal_refs[]`：若该次运行创建了派生信号，记录其稳定引用（可为空）。
- `presentation_hint`：工具默认展示模式及兼容覆写；不强制覆盖用户 View。
- `warnings[]`、`limitations[]`、`computed_at`、依赖库版本、执行环境摘要与 provenance。

选中某条 AnalysisResult 时，中央图形、底部指标/特征表、右侧参数与来源信息必须同步切换到该结果；禁止出现“图是本次、指标是上次”的状态撕裂。

### 7.12.2 时域统计与测量

基础指标至少包括：
- 样本信息：总样本数、有效样本数、排除样本数及各质量码计数。
- 位置/幅值：Mean、Median、Min、Max、Peak、Peak-to-Peak、RMS。
- 离散程度：总体/样本 Variance、总体/样本 Standard Deviation。
- 分布特征：Skewness、Kurtosis（明确 Pearson 或 excess 定义及偏差修正）。
- 信号质量：SNR、Noise RMS、Crest Factor；仅在输入和噪声定义充分时提供。
- 瞬态测量：Rise Time、Fall Time、Overshoot、Settling Time、Peak Time；阈值、参考值、稳态区间和容差带必须作为参数显式输入。

冻结的基础定义：
- Mean = `sum(x_i) / N`。
- RMS = `sqrt(sum(x_i^2) / N)`。
- Peak-to-Peak = `max(x_i) - min(x_i)`。
- 总体方差分母为 N；样本方差分母为 N-1，API 参数必须明确选择，不允许含糊的默认值。
- 无有效样本返回 `ANALYSIS_NO_VALID_SAMPLES`；N 不满足算法最小要求时返回明确错误，不以 0、NaN 或空数组伪装成功。
- 所有结果携带单位；未知单位保持 null，不得根据变量名推断。

### 7.12.3 频谱分析

频谱工具集包括：
- FFT：复数双边谱、单边谱、幅值谱、功率谱和相位谱。
- PSD / ASD：Periodogram、Welch PSD、ASD。
- 预处理：去均值、常数/线性去趋势、窗函数。
- 窗函数：Rectangular、Hann、Hamming、Blackman、Flat Top；其他窗函数按验证结果扩展。
- 谱处理：分段、重叠、线性功率平均；幅值平均不得冒充功率平均。
- 峰值：峰值频率、幅值、峰宽和显著度；峰值检测参数必须记录。
- 谐波与频带：基频/谐波幅值、THD、指定频带积分和频带 RMS。
- 时频：STFT / Spectrogram，记录窗长、Hop Size、窗函数和幅值/功率标度。

输入必须为明确的统一采样率连续窗口。MVP-0 不支持异步/多速率 FFT；不得用显示帧或降采样数据作为正式分析输入。缺失、饱和、时钟不确定样本按 quality_policy 处理，默认不跨越缺失区间拼接。频率轴只能由 Dataset 时间基准和实际采样率计算。

FFT、PSD、ASD 是不同物理量，必须分别定义单位与归一化。单边谱的 DC、Nyquist 和内部频点倍增规则必须明确；幅值谱记录窗函数 coherent gain，PSD 记录采样率、窗函数能量归一化及等效噪声带宽。NFFT 不足、输入过短或资源超限时返回明确错误，不得静默补零/截断改变分析语义；若用户显式选择 zero-padding，必须记录其仅加密频率采样网格、不提高真实分辨率。

### 7.12.4 数学运算与信号处理

支持的基础操作：
- 逐点运算：加、减、乘、除、绝对值、平方、开方、比例和偏置。
- 微积分：一阶/二阶微分、定积分和累积积分。
- 预处理：去均值、常数/线性去趋势、归一化。
- 滤波：FIR / IIR 低通、高通、带通、带阻/Notch；记录滤波器族、阶数、截止频率、系数、初始状态和执行方向。
- 重采样：插值、降采样、升采样；降采样必须先执行满足要求的抗混叠滤波。
- 时间处理：时间偏移、延迟和显式时间对齐。

必须定义并测试：
- 微分方法、端点处理和不等时间步长行为；微分对高频噪声的放大必须通过警告或预处理参数体现。
- 积分方法、初始条件、积分常数和缺失区间处理；不允许跨缺失区间静默累积。
- 实时因果滤波与离线零相位滤波是不同操作；零相位滤波不得用于声称实时行为。
- IIR 初始状态、FIR 边界填充、滤波延迟/相位影响必须可追溯。
- 除法零值、开方负值、溢出和非有限输出采用明确错误或质量标记策略。
- 单位按运算传播；例如角度对秒微分得到角速度单位，两个不兼容单位不得直接相加。
- 两信号逐点运算前必须具有兼容时间轴；重采样/对齐策略显式记录，不自动猜测。

#### 7.12.4.1 派生信号持久化（V1.12-A0A5 实现，待评审确认）

每次信号处理（`analysis.transform`）的结果写为一个新的完整 Dataset，复用 `simulator.uniform.float32.v0` 存储布局，`source.type = "derived"`，并在 Manifest `source.derivation` 中记录：`derived_signal_id`、`operation` 与 `operation_version`、白名单参数、`source_refs`（源 Dataset ID、Manifest Hash、通道、起始样本与样本数，1～2 个）、`unit_rule`、`time_axis`（t0、周期与变换规则）、`details`（滤波器族/系数/方向/初始状态/群延迟等）及 `warnings`。源 Dataset 永不修改；A1/A2/对比/回放直接消费派生 Dataset，无需新的读取路径。`contracts/dataset-minimal.schema.json` 以 `allOf` 约束 `import` 必带 `provenance`、`derived` 必带 `derivation`。

约定：
- 逐点运算按 quality 传播；除零、负数开方、float32 溢出标记为 DECODE_ERROR（值 0.0）并给出警告；不兼容单位相加/相减返回 `ANALYSIS_UNIT_MISMATCH`。
- 微分（中心差分，端点二阶单侧）、积分（梯形）、去趋势、归一化、滤波、重采样要求窗口内样本全部有效，否则 `ANALYSIS_NONCONTIGUOUS`，不跨缺失区间。
- 滤波：FIR 为 Hamming 窗 sinc（奇数阶，≤255 taps，线性相位，群延迟 (N-1)/2 样本）；IIR 低/高通为 Butterworth（2/4/6/8 阶，双线性预畸变二阶节），带通/带阻/Notch 为 RBJ 二阶节；`direction=zero_phase` 为前后向滤波 + 奇对称延拓，明确标注非因果。
- 降采样先执行零相位 FIR 抗混叠（截止 0.8·Nyquist/factor）；升采样为线性插值，输出上限 131072 样本。
- 互相关滞后约定：正滞后表示第二信号滞后于第一信号；`coefficient` 归一化为有偏估计 / (σx·σy)。

### 7.12.5 相关性与数据对比

支持自相关、互相关、协方差、信号差值、误差序列、同一 Dataset 多通道比较及不同 Dataset 对比。比较结果必须记录：
- 输入 Dataset/Manifest Hash、通道和各自样本窗口。
- 时间对齐方法、插值/重采样方法、共同有效区间和质量策略。
- 相关系数定义、归一化方式、滞后范围和滞后符号约定。
- 差值/误差的单位、参考信号和计算方向。

时间轴不一致时禁止直接逐点运算；不能证明同步关系时必须显示对齐限制，不得将相关性解释为因果关系。

实现约定（V1.12-A0A5）：对比与双信号运算支持两种显式对齐——`offset`（按各自选定窗口的相对样本序号配对）与 `time`（同一时钟域下按绝对时间求共同区间；要求采样周期相同且 t0 差为周期整数倍，否则 `ANALYSIS_ALIGNMENT_UNSUPPORTED`，不隐式重采样）。误差定义为 `comparison - reference`，输出平均误差、RMSE、最大绝对误差及配对数；单位不同时不计算误差指标并给出警告。

### 7.12.6 Analysis Workbench 与可视化边界

Analysis Workbench 作为独立 Feature，复用 Workspace Manager、Panel Contract、Analysis API、Dataset Query API 和 Artifact Viewer，不另建平行工作区框架。

**产品确认（V1.14）：**分析页面不能继续按固定「左侧数据、中央单一波形、右侧参数、下方结果」做永久性交互骨架。随着工具数量增加，固定五区与顶部平铺按钮会迅速拥挤，并迫使每个新算法同时改命令条、条件表单、绘图槽位和结果区。目标是：**布局骨架统一，内容随分析任务动态变化；工具、图形、计算结果和派生数据相互关联但独立管理。**

现有五区命令条实现视为过渡脚手架，保留其已验证的 A0～A5 能力与测试；后续统一工作台重构以本节与 §3.12 为准，而不是继续逐个按钮打补丁。

#### 7.12.6.1 六个基础机制（优先于继续堆工具）

在继续大规模增加分析小工具之前，先冻结并实现以下机制：

| # | 机制 | 职责 |
|---|---|---|
| 1 | Tool Registry | 统一工具身份、分类、输入/输出类型、参数 Schema、默认展示策略 |
| 2 | Parameter Schema | Schema 驱动动态表单与前后端校验 |
| 3 | AnalysisResult | 一次运行的统一输出：指标、序列/图表、特征表、派生引用、警告、provenance |
| 4 | Chart Workspace | 多分析页签 + 页签内多图形面板；布局模板与联动 |
| 5 | Result Inspector | 与当前 AnalysisResult 绑定的通用指标/表格/警告面板 |
| 6 | Data Resource Tree | 原始 Dataset、DerivedSignal、AnalysisResult、工作流与导出的资源导航 |

原则：以后新增第 N 个工具，主要增加算法实现、参数定义和注册信息，而不是重构工作台。UI 与 AI 共用同一 Tool/Application Contract。

#### 7.12.6.2 推荐布局骨架

| 区域 | 内容 | 约束 |
|---|---|---|
| 顶部 | 工具库入口、常用工具、运行/停止、保存/导出 | 不把全部工具永久平铺 |
| 左侧 | 数据资源树：原始数据 / 派生信号 / 分析结果 / 工作流 / 报告导出 | 可折叠；支持搜索过滤 |
| 中央 | Chart Workspace：多页签；页签内单图、上下、左右或四宫格等多图布局 | 每张图独立管理数据引用与 View |
| 右侧 | Context Inspector：随选中对象动态切换 | 同一时刻只展示当前需要的信息 |
| 底部 | Result Inspector：指标、特征表、消息/警告；可折叠 | 必须绑定当前 AnalysisResult |

所有面板可独立调整与折叠。中央区域不是固定的一个波形显示器，而是可容纳多个图形面板的分析画布。

#### 7.12.6.3 工具库入口

不建议把所有工具平铺在顶部。工具入口采用三类共用同一 Tool Registry 的方式：

1. 分类菜单：时域分析、频域分析、信号处理、数学运算、数据比较等。
2. 可搜索工具库：按名称、别名、输出类型检索。
3. 常用工具收藏：用户或默认配置的快捷入口。

每个工具注册至少包含：稳定 `tool_id`、分类、显示名、输入类型、参数 Schema、输出类型集合、`execution`（`client` / `server` / `worker` + handler）、默认 `presentation`（展示模式、是否创建 DerivedSignal、是否打开结果面板）。UI 与后端共用同一注册契约；参数 Schema 是表单、客户端校验与请求构造的唯一事实来源，后端仍必须做可信校验。示例（契约示意，非已实现 JSON 文件）：

```json
{
  "id": "analysis.fft",
  "category": "spectral",
  "name": "FFT 频谱分析",
  "input": "uniform_time_signal",
  "parameters_schema": "fft_parameters",
  "outputs": ["frequency_series", "scalar_metrics", "feature_table"],
  "execution": {"mode": "server", "handler": "fft"},
  "presentation": {
    "default_layout": "focus",
    "chart_type": "spectrum",
    "metrics_panel": true,
    "create_derived_signal": false
  }
}
```

工程类小工具（如 PID 参数计算器）使用 `execution.mode = "client"`，不经 `/analysis-runs`，但仍走同一 Tool Registry、Parameter Schema、`executeTool` 入口与结果指标展示。

#### 7.12.6.4 五种图形展示模式

工具输出的图形放置方式不得使用单一固定规则；按物理含义、坐标域、单位和分析目的选择。每个工具有默认策略，用户可在数据类型兼容的前提下选择叠加、新建图形、新建分析页签或仅计算结果。

| 模式 | 含义 | 适用 | 示例 |
|---|---|---|---|
| Overlay | 原图叠加同坐标域、同物理量系列 | 相同单位与坐标域比较 | 滤波前后、指令 vs 实际、多通道同单位 |
| Stack | 上下分图，共享时间轴与光标 | 同时间域但不同物理量，或需清晰对比处理前后 | 微分、积分、误差、滤波前后 |
| Focus | 结果成为主图，原图缩小为预览 | 结果与输入属于不同坐标域 | FFT、PSD、STFT、直方图、相关函数 |
| Grid | 多图组合同时观察 | 一个工具产生多个相关图形 | 幅频+相频、多轴频谱、多滤波效果 |
| Metrics | 不产生新图，保留当前图，只更新结果面板 | 纯标量/表格计算 | Mean、RMS、Std、Peak-Peak、偏度、峭度 |

兼容性规则：不同坐标域不得默认 Overlay；不同物理单位叠加必须使用独立 Y 轴或改用 Stack/Grid；频域/时频结果不得伪装成时域 Dataset 通道。

#### 7.12.6.5 图形 + 指标的统一结果绑定

多数工具同时产生图形与计算指标（例如 FFT 的频谱曲线 + 主峰频率/幅值/THD/分辨率/噪声底 + 谐波表）。采用 **一个 AnalysisResult，多个关联视图**：

- 中央画布渲染 `charts[]` / `series_ref[]`；
- 底部 Result Inspector 渲染 `metrics[]`、`tables[]`、`warnings[]`；
- 右侧 Inspector 显示该结果的冻结参数与 provenance；
- 资源树中的分析记录条目打开同一 `analysis_result_id`。

点击某次分析记录时，图形、指标、参数、来源同步切换。禁止跨结果拼凑视图状态。

#### 7.12.6.6 动态参数与 Context Inspector

右侧检查器由当前工具的 Parameter Schema 动态生成，而不是在同一 HTML 中堆叠全部工具表单再靠显示/隐藏分支维护。典型结构：

- 公共输入：分析信号、采样频率、分析范围/窗口；
- 算法参数：随 Schema 变化的字段与条件参数组；
- 高级参数：默认折叠；
- 输出方式：自动默认展示策略，允许兼容范围内的用户覆写。

前端校验只做即时反馈；后端完整校验仍为权威。修改影响计算结果的参数必须创建新的 AnalysisRun/Task。

#### 7.12.6.7 四类对象与保存 / 展示解耦

不得把所有输出都叫作 Dataset。工作台明确区分：

| 对象 | 含义 | 持久化 | 典型来源 |
|---|---|---|---|
| Dataset | 原始录制或外部导入的时域数据 | 持久；不可覆盖 | 录制、A0 导入 |
| DerivedSignal | 滤波、微分、积分、重采样、数学运算等产生的新信号 | 持久为派生资产（当前实现可为 `source.type=derived` 的 Dataset，语义上仍是 DerivedSignal） | `analysis.transform` 等 |
| AnalysisResult | 统计指标、频谱、相关、时频矩阵、特征表等分析结果 | 持久；与 AnalysisRun 绑定 | FFT/PSD/STFT/统计/相关等 |
| View | 曲线叠加、颜色、缩放、布局、光标等显示状态 | 本地/工作区布局；不冒充领域结果 | 用户交互 |

默认保存策略：

| 操作 | 生成 DerivedSignal | 保存 AnalysisResult | 默认展示 |
|---|---|---|---|
| RMS / 基础统计 | 否 | 是 | Metrics |
| FFT / PSD / STFT | 否（频域/时频结果不是默认时域 Dataset） | 是 | Focus |
| 低通滤波 / 微分 / 积分 / 重采样 / 两信号运算 | 是 | 是 | Stack 或 Overlay（按单位兼容性） |
| 信号叠加显示 / 图形缩放 / 显隐曲线 | 否 | 否 | 仅改 View |

解耦规则：
- 保存了的数据不必立即显示在画布上；
- 关闭图形 ≠ 删除数据；隐藏曲线 ≠ 删除分析结果；
- 正式运行默认保存；临时预览可不落持久结果；
- 删除 DerivedSignal 前必须检查是否存在依赖它的 AnalysisResult / 工作流节点；
- 连续执行多次分析时，默认更新或追加结果记录，而不是自动堆满中央画布。

资源树建议组织：原始数据 → 派生信号 → 分析结果 → 分析工作流 → 报告与导出。

#### 7.12.6.8 Chart Workspace

中央画布支持多个分析页签；每个页签内部可有多个图形面板。MVP-0 布局模板：

- 单图；
- 上下分图；
- 左右分图；
- 四宫格。

每张图独立管理：数据/结果引用、坐标轴、缩放、光标和显示状态。同一时间域图形可联动游标与缩放；频域图通过 `source_ref` 关联对应时域分析窗口。图形面板支持最大化、关闭、复制、拖动排序、导出图片、添加或移除曲线。精确游标读数必须读取原始/派生样本或权威结果接口，不得把显示降采样点当测量真值。Renderer 只负责绘制，不执行权威数值计算。

#### 7.12.6.9 与当前实现的过渡关系

| 项目 | 当前过渡实现 | 目标设计（本节） |
|---|---|---|
| 工具入口 | 固定命令条按钮 / 下拉 | 分类工具库 + 搜索 + 收藏 |
| 参数面板 | 手工条件表单 | Schema 驱动动态 Inspector |
| 图形布局 | 预定义槽位（时域/对比等） | 动态多图工作区 + 五种展示模式 |
| 分析结果 | 按工具分支渲染 | 统一 AnalysisResult 多视图绑定 |
| 派生数据 | 主要以派生 Dataset 落盘 | DerivedSignal 语义 + 来源管理（存储可继续复用 Dataset Profile） |
| 多次分析 | 切换“当前结果” | 多页签 / 多图 / 独立历史记录 |
| 扩展方式 | 改多个前端模块 | 以 Tool Registry 为主要扩展入口 |

交互底线仍保持：
- 同一时间基准的时域图共享游标和缩放；
- 不同物理单位使用独立 Y 轴或分图；
- 修改计算参数必须创建新的 AnalysisRun；
- 工作区布局可保存/恢复；左右与底部可折叠，中央绘图区优先获得空间；
- 高频显示使用有界缓存与 Worker/批量消息，不进入普通 UI Store。

### 7.12.7 Analysis Workflow 与结果管理

基础工作流为：Dataset/Channel 选择 → 预处理 → 数学/信号处理 → 统计/频谱/相关性分析 → 图表与结果 → 保存/导出。工作流步骤使用白名单操作及版本化参数，不执行任意 Python、JavaScript 或 Shell 代码。

每个节点记录输入引用、参数、算法版本、输出引用和警告。相同输入快照与相同版本应可重复执行；用户修改步骤必须生成新结果，不覆盖历史结果。工作流编排采用简单有向无环步骤序列，暂不引入通用可视化编程语言、任意插件执行环境或分布式计算。

实现约定（V1.12-A0A5）：`analysis.workflow` Task 接收 1～8 个白名单 `transform` 步骤加一个终端分析（非 transform）；全部参数在入队前校验。每步生成派生 Dataset，节点记录输入/输出引用、参数和版本；Artifact `source_refs` 包含原始输入与全部派生 Dataset。`POST /api/v1/analysis-runs/{id}/rerun`（需 Idempotency-Key）以原冻结请求创建新的 AnalysisRun/Task，历史结果不变。

### 7.12.8 可复现性与数值约定

同一 Dataset Hash、通道、样本窗口、质量策略、参数、算法版本和依赖版本必须产生可比较结果。每个算法定义绝对/相对误差、频率/相位容差或序列误差度量；不同算法不得套用单一容差。浮点结果不要求跨硬件逐位一致，但必须满足固定容差。所有随机算法（若未来引入）必须记录种子。

## 8.9 Data Import 输入边界与验收数据

A0 固定测试样本覆盖 CSV/TXT 的不同编码、分隔符、十进制符号、前置说明、多行表头、无表头、空行和转义；XLSX 多 Sheet、合并单元格及公式缓存值缺失；MAT 支持版本的多变量/独立时间向量；NPY/NPZ 多键、多维数组和 dtype。还需覆盖行列转置、任意时间列、重复/倒序/缺失时间戳、非均匀/多速率、缺失值、NaN/Inf、混合类型、重复列名、未知/不兼容单位及人工映射覆盖自动建议。

安全测试覆盖 ZIP 路径穿越、压缩炸弹限制、异常数组维度、超大文件、解析超时及宏/公式/脚本不执行。必须验证相同源 Hash + 映射快照 + Adapter 版本得到可比较结果；失败不产生伪 complete Dataset；不兼容数据保留为 Import Asset 并阻止进入不支持的分析算法；原文件和原 Dataset 不被覆盖。

## 8.10 Analysis Service 输入边界与验收数据

Analysis Service 通过 Dataset Query Port 获取有界窗口，不允许直接访问 Dataset 文件路径、SQLite 表或 Data Engine 内部缓冲。

固定测试向量包括常量、对称、脉冲、阶跃、斜坡、单/双频正弦、非整周期正弦、白噪声、已知方差噪声、趋势叠加信号、解析导数/积分信号、已知滤波响应和延迟信号对。必须覆盖 FFT/PSD/ASD、窗函数增益、频带积分、微积分、滤波、相关性、重采样、时间对齐和质量策略。

边界测试覆盖空窗口、样本不足、NaN/Inf、质量全无效、缺失区间、非均匀时间轴、零除数、负数开方、数值溢出和资源超限。每个向量固定输入、单位、采样率、参数、参考结果、容差及算法版本。解析解优先；SciPy 固定版本为首选交叉参考，MATLAB 用于关键算法抽样复核。截图和人工观察不能代替数值证据。

## 7.13 Chat 与 Workspace 联动契约

AI Chat 和工程面板是两个不同的交互表面：Chat 负责理解意图、展示计划和解释结果；Workspace 负责呈现、操作和持续观察工程资源。二者通过显式 UI Command 与资源引用联动，不允许 Agent 直接操作 DOM、组件实例或前端 Store。

**UI Command v0：**

| 命令 | 输入 | 行为 | 风险/约束 |
|---|---|---|---|
| `workspace.open_resource` | resource_ref、preferred_panel_type | 打开资源对应面板 | 只读导航；服务端重新鉴权 |
| `workspace.focus_panel` | panel_id | 聚焦面板 | 仅 UI 状态 |
| `monitor.add_channels` | stream/dataset_ref、channel_ids | 在 Monitor 添加通道 | 只读显示；校验来源和通道归属 |
| `monitor.set_time_range` | source_ref、range | 调整显示时间范围 | 仅视图状态，不修改原始数据 |
| `artifact.open` | artifact_ref | 打开已完成 Artifact | 下载/预览仍走 Artifact API |
| `task.open` | task_id | 打开 Task Center 并定位任务 | 只读导航 |

- UI Command 必须由前端 Command Registry 校验 Schema 和允许的命令类型。
- Agent 可提出 UI Command，但执行结果必须由前端返回 `accepted / rejected / unavailable`；不得仅凭模型输出宣称面板已打开或数据已显示。
- UI Command 不替代后端 Tool Invocation；涉及分析、导出、写入或设备动作仍走后端 Application Use Case 和权限策略。
- 对用户当前未选定的资源，Agent 可展示候选资源并请求选择；不得通过名称猜测并自动打开。
- UI Command 需要带 `correlation_id`、`agent_run_id`、`source_message_id` 和目标资源引用，便于诊断与回放。
- Chat 内容和面板状态解耦：清空/折叠 Chat 不关闭工程面板；关闭面板不删除对话历史。

**Chat 消息中的结果引用：**
- 文本结论、数值指标、Task、Artifact 和资源引用使用不同的结构化片段。
- Artifact 卡片必须显示标题、类型、完成状态、来源 Dataset 和打开动作。
- Task 进行中显示真实状态和后端进度；未知进度显示阶段/状态，不伪造百分比。
- 失败结果显示 Error Code、可操作说明和关联 Task；不把失败包装成成功答复。
- Chat 引用资源时显示稳定资源类型和可读名称；底层 ID 可用于导航，但不必暴露给普通用户。

## 7.14 Agent 与 Workspace 的用户确认边界

以下操作允许 Agent 直接提出并执行 UI 级只读导航命令：打开 Project/Dataset/Artifact、聚焦面板、选择已授权的显示通道、调整显示时间范围。

以下操作必须通过后端 Tool/Task 流程，并按对应权限执行：创建报告/导出、启动或停止录制、连接/断开 DataSource、修改正式参数、任何未来设备写入。MVP-0 不提供物理设备写入工具。

若用户在 Chat 中要求“暂停”，Agent 必须确认对象：暂停显示、暂停回放、停止采集或停止录制语义不同；不得把一个命令映射到多个副作用。UI 的“暂停显示”只冻结/降低绘制，不得停止数据采集和录制。

## 7.15 Artifact Viewer 与 Task Center 交互

**Artifact Viewer：**
- 仅打开 `lifecycle_status=complete` 的 Artifact；`pending / incomplete / failed` 显示状态和诊断入口，不渲染为正式结果。
- Viewer 通过 Artifact ID 加载元数据和内容；禁止依赖 Chat 消息中缓存的旧内容。
- 报告、图表、频谱和导出文件按 `media_type` 选择受控 Renderer；HTML/SVG 按 §6.5 安全隔离。
- Viewer 显示来源 Dataset / AnalysisRun / Generator 版本和创建时间。
- 同一 Artifact 可在多个 Panel 中打开；Viewer 不复制或修改 Artifact 内容。

**Task Center：**
- 列表由 Task API 提供，SSE 只触发刷新/更新提示。
- 显示 queued/running/cancelling/retry_wait 和终态；进度未知时显示状态文本。
- 取消按钮仅对 `supports_cancel=true` 且当前状态允许取消的 Task 显示；点击后显示“取消请求已提交/等待确认”，最终状态以 API 为准。
- Task 结束后可跳转到关联 Agent Run、AnalysisRun 或 Artifact。
- 任务中心关闭或离开页面不影响 Worker 执行。

---

# 8. Data Engine、Dataset 与 Monitor 领域详细设计（DDD）

本章定义 MVP-0 可直接实现的运行时数据链路。DataSource Adapter 负责“从哪里取数”，Data Engine 负责“如何规范化、校验和分发”，Dataset Writer 负责“如何可靠落盘”，Monitor 负责“如何显示”。四者通过稳定 DTO 和有界队列协作，不共享内部对象，也不互相越权写入。

## 8.1 模块职责与运行边界

| 组件 | 输入 | 输出 | 权威职责 | 不得承担 |
|---|---|---|---|---|
| DataSource Adapter | Simulator 配置/外部数据 | RawSampleBatch | 来源连接、变量发现、原始数据读取、来源时钟信息 | Dataset 文件格式、UI 绘图 |
| Normalizer | RawSampleBatch、VariableDefinition | NormalizedSampleBatch | 单位/类型规范化、时间基准转换、通道顺序绑定 | 伪造缺失样本、静默重采样 |
| Quality & Sequence Validator | NormalizedSampleBatch | ValidatedSampleBatch + IntegrityEvent | 质量码检查、序号连续性和时钟合法性检查 | 修改历史样本、静默排序 |
| Stream Coordinator | ValidatedSampleBatch | Stream 消费分发 | Stream 生命周期、订阅者管理、批次顺序 | 原始数据持久化 |
| Dataset Writer | ValidatedSampleBatch | Chunk + Manifest | Dataset 写入、CRC、Finalize、恢复标记 | UI 缓存、分析算法 |
| Monitor Pipeline | ValidatedSampleBatch / Dataset Samples | DisplayFrame | 显示缓存、窗口、降采样、视图数据 | 反向阻塞采集或写盘 |
| Analysis Service | 完成的 Dataset / 有界样本窗口 | AnalysisResult | 统计、FFT 等分析任务 | 直接连接 DataSource |
| Replay Service | 已完成 Dataset | SampleBatch | 按样本窗口读取、回放时钟和播放控制 | 修改原始 Dataset |

**MVP-0 运行边界：**
- DataSource Adapter 仅实现 Simulator；其他 Adapter 作为同一接口的后续实现，不得改变下游契约。
- Data Engine、Dataset Writer、Monitor Pipeline 可在同一进程，但必须独立模块、独立队列和独立错误边界。
- Dataset Writer 是 Dataset 内容的唯一写入者；Monitor 只读消费。
- Analysis Service 通过 Dataset Query/样本窗口接口读取数据，不读取 Writer 的内部缓冲。
- 浏览器关闭、页面切换或 Monitor 组件卸载，不得隐式停止 DataSource、Stream 或 Dataset 录制。

## 8.2 DataSource Adapter Contract 与样本批次

Adapter 必须提供以下逻辑操作：

| 操作 | 输入 | 输出 | 语义 |
|---|---|---|---|
| `connect` | DataSourceConfig | ConnectionInfo | 建立来源连接；失败返回统一 Error |
| `get_capabilities` | connection_id | DataSourceCapabilities | 返回可支持的通道数、采样率、数据类型、时钟和触发能力 |
| `discover_variables` | connection_id | VariableDefinition[] | 返回稳定变量标识及类型/单位 |
| `start_stream` | connection_id、StreamConfig | stream_handle | 开始读取；重复请求须幂等或返回冲突 |
| `read_batch` | stream_handle、timeout | RawSampleBatch | 有界等待返回一批数据；不得返回无界数据 |
| `stop_stream` | stream_handle | StopResult | 停止产生新批次并返回最后一个有效 sample_index |
| `disconnect` | connection_id | Result | 释放来源资源 |

### 8.2.1 MVP-0 RawSampleBatch

Adapter 内部传输采用批次而非逐样本 RPC。MVP-0 Simulator 的最小批次结构：

```json
{
  "stream_id": "uuid",
  "source_id": "uuid",
  "source_version": "simulator-build",
  "clock_domain": "simulator",
  "first_sample_index": 0,
  "sample_count": 100,
  "channel_ids": ["uuid-1", "uuid-2"],
  "dtype": "float32",
  "layout": "sample-major",
  "values": "binary-buffer",
  "quality_codes": "binary-buffer",
  "produced_at": "RFC3339 UTC"
}
```

- `values` 和 `quality_codes` 在进程内可使用连续内存 Buffer；不得将高频数据逐点序列化为 JSON。
- MVP-0 所有通道共享 `first_sample_index`、`sample_count`、`clock_domain` 和采样周期；与 §5.2 Dataset Profile 不一致时拒绝。
- 批次内数据排列为 sample-major；每个样本按 `channel_ids` 顺序排列，每个通道值为 float32，质量码为 uint8。落盘时必须按 §5.2 定义的 value/quality 交织布局编码，内存布局与磁盘布局之间必须有明确编码器，不得假定二者字节布局天然相同。
- `first_sample_index` 是全局样本序号。下一批首序号必须等于上一批 `first_sample_index + sample_count`。
- `produced_at` 仅用于诊断，不作为样本时间轴。样本时间由 `t0_ns + sample_index × period_ns` 推导。
- 每批次必须携带 `source_id`、`source_version` 和 `clock_domain`；任一变化都触发 Stream 分段或终止，不能无标记拼接。
- Adapter 必须声明最大批次字节数、最大通道数和最大采样率；Data Engine 在启动前校验配置，不支持时返回 `CAPABILITY_UNSUPPORTED`。

### 8.2.2 VariableDefinition 最小字段

`variable_id`、`source_id`、`name`、`data_type`、`unit`、`dimensions`、`access_mode`、`sample_semantics`、`quality_supported`、`source_mapping_ref`。MVP-0 的 `data_type=float32`、`sample_semantics=uniform_sampled`；其他类型或语义必须拒绝或由显式、可测试的转换器处理，不得隐式强转。

## 8.3 Data Engine 处理流水线

```text
Simulator Adapter
  -> Raw Batch Queue
  -> Normalizer
  -> Sequence / Quality Validator
  -> Validated Batch Fan-out
       ├── Lossless Recording Queue -> Dataset Writer
       ├── Bounded Display Queue -> Monitor Pipeline -> Browser
       └── Live Metrics Queue -> Runtime Metrics
```

### 8.3.1 处理顺序

1. Adapter 返回批次后，验证 `stream_id`、`source_id`、通道数量、批次长度和数据类型。
2. Normalizer 将变量顺序映射为当前 Stream 固定的 `layout_index`，完成单位规范化；MVP-0 不允许动态改变通道顺序。
3. Validator 检查 `sample_index` 连续性、质量码范围、有限数值和时间基准。
4. 合法批次进入 Fan-out；记录队列和显示队列相互独立。
5. Runtime Metrics 记录吞吐、队列深度、处理延迟和完整性事件，不持有原始样本事实。

### 8.3.2 样本序号与质量处理

- `sample_index` 连续且质量码为 0～4：按原值传递。
- 质量码为 `MISSING` / `DECODE_ERROR`：保留对应质量码，落盘 value 固定为 `0.0f`，不代表真实测量值。
- 非有限 float32、非法 quality code、批次长度不匹配：拒绝该批次并记录 `BATCH_INVALID`；若可能影响录制完整性，当前 Dataset 标记 `incomplete`。
- 序号出现缺口：记录缺失数量及完整性事件，当前 Dataset 标记 `incomplete`；不得伪造补齐样本。
- 重复或乱序：拒绝异常样本/批次，记录 `DUPLICATE` / `OUT_OF_ORDER`，当前 Dataset 标记 `incomplete`；不得静默重排或覆盖。
- `clock_domain`、`source_version` 或采样周期改变：停止当前 Stream 或建立新的 Stream/Run；当前 Dataset 不得跨边界继续写入。
- 任一批次被拒绝时，必须区分“批次未接收”“部分样本有效”和“已落盘”三种状态，避免同一批次部分写入后重试导致重复数据。

### 8.3.3 批次原子性

MVP-0 以完整 RawSampleBatch 为最小接收单元：
- Validator 通过前，不得向 Dataset Writer 暴露批次。
- Writer 对一个批次要么完整追加，要么完全不追加；若底层文件写入中途失败，当前 Chunk 不得计入 Manifest，Dataset 转为 `incomplete` 或 `corrupt`。
- 每批次分配单调递增的内部 `batch_sequence`，用于日志、诊断和队列去重；它不替代 Dataset 的 `sample_index`。
- Writer 记录最后成功持久化的 `sample_index` 范围。恢复时不得把来源不明或状态不明的批次拼接到已完成数据后面。

## 8.4 Stream 与 Dataset 录制生命周期

Stream 与 Dataset 是两个不同生命周期：Stream 表示数据订阅；Dataset 表示被持久化的数据资产。允许先实时监控、后开始录制，也允许停止录制后继续监控。

### 8.4.1 Stream 状态

```text
created -> starting -> streaming -> stopping -> stopped
                 \-> failed
streaming -> interrupted
```

- `created`：Stream 配置已校验，尚未读取。
- `starting`：Adapter 正在启动。
- `streaming`：批次持续进入 Data Engine。
- `stopping`：停止请求已接受，等待 Adapter 停止并处理已返回批次。
- `stopped`：最后批次边界已确认，资源释放。
- `interrupted`：来源丢失或进程中断，无法保证连续性。
- `failed`：启动或运行发生不可恢复错误。

Stream 终态不得回退。重新连接必须创建新 Stream ID，不复用旧 Stream。

### 8.4.2 Dataset 录制启动

1. 校验 Stream 为 `streaming`，确认 Dataset Profile 与通道定义兼容。
2. 创建 Dataset 元数据，状态为 `pending`，分配临时存储目录。
3. 若当前没有 ExperimentRun，为本次 Simulator 执行创建最小 ExperimentRun；已存在时校验其 Project、DataSource 和 source_version 一致。
4. Dataset 记录 `experiment_run_id`、Stream ID、通道快照、采样率、时钟域和 `t0_ns`。
5. Writer 完成初始化后，将 Dataset 改为 `recording`，从明确的下一个批次边界开始接收数据。
6. API 返回 Dataset ID 和录制状态；不得在 Writer 尚未准备好时向用户显示“录制中”。

### 8.4.3 Dataset 停止与 Finalize

1. 接受停止请求并设置录制停止标志，拒绝新的录制批次。
2. 请求 Adapter 在批次边界停止；记录最后一个已产生的 sample_index。
3. 等待 Recording Queue 排空；超时或写盘失败时标记 `incomplete`。
4. Writer 完成当前 Chunk，执行文件 Flush / 持久化同步。
5. 按 §5.2 校验 Chunk Header、Payload CRC、样本序号、逐通道计数和总字节数。
6. 生成 Manifest、计算 Canonical Hash，执行原子提交。
7. 数据库事务将 Dataset 标记 `complete` 并写入 `finalized_at`；同一事务写入 Outbox 事件。
8. 若任一步无法证明完整性，Dataset 标记 `incomplete` 或 `corrupt`，保留诊断信息；不得以成功状态返回。

停止录制不等于停止 Stream。用户明确停止 Stream 时，系统先完成或中止当前 Dataset 录制，再释放 Adapter。

### 8.4.4 重启恢复

启动扫描：
- `pending`：未开始有效录制，清理可证明未提交的临时内容并标记 `incomplete`。
- `recording` / `finalizing`：检查临时目录、Chunk 和数据库记录；MVP-0 不自动续录，标记 `incomplete`，保留可诊断文件。
- `complete`：校验 Manifest Hash 和必要的文件存在性；发现损坏转 `corrupt` 并记录审计事件。
- 孤儿文件：没有有效 Dataset 元数据引用的文件进入隔离区，不立即物理删除。
- 孤儿数据库引用：引用文件不存在时标记对应 Dataset `incomplete` / `corrupt`，不得显示为可回放的完整数据。

恢复程序必须幂等；重复启动扫描不得重复创建 Dataset、重复发布完成事件或删除仍被引用的数据。

## 8.5 缓冲、背压与吞吐预算

### 8.5.1 队列职责

| 队列 | 数据 | 满载策略 | 是否允许覆盖 |
|---|---|---|---|
| Raw Batch Queue | Adapter 原始批次 | 停止读取/施加来源背压；不支持背压时终止 Stream 并标记录制 incomplete | 否 |
| Recording Queue | 已验证批次 | 优先阻塞生产者或安全停止录制；记录 Writer Lag | 否 |
| Display Queue | 显示用批次/摘要 | 丢弃旧显示帧、保留最新视图 | 是 |
| Runtime Metrics Queue | 计数器/延迟摘要 | 合并计数或采样记录 | 可合并，不影响原始数据 |

队列满载策略不得混用：显示丢帧不能被记为 Dataset 丢样；Dataset 录制不允许用覆盖旧数据的策略。

### 8.5.2 内存预算计算

MVP-0 Dataset v0 每样本每通道占 5 bytes（float32 + quality uint8）。设通道数为 \(C\)，统一采样率为 \(f_s\)，录制缓冲时长为 \(T\) 秒，则仅样本缓冲的理论下限为：

\[
M_{\text{raw}} = C \times f_s \times T \times 5\ \text{bytes}
\]

实际容量还必须计入批次对象、队列索引、Chunk 暂存、显示缓存和运行时开销。启动录制前计算并展示预计内存；若超过用户配置的内存预算或系统安全阈值，拒绝启动并给出可执行的降配建议。

§5.2 的 10 秒缓存、70% warning、90% critical 是初始候选配置，不代表固定常数。实际缓冲容量按通道数、采样率和内存预算计算；阈值由 Benchmark Profile 验证后批准。

### 8.5.3 背压决策

- `warning`：达到配置的 Warning 水位；记录 `BUFFER_WARNING`、当前队列深度、Writer Lag 和内存占用；降低显示推送频率，不改变原始采样率。
- `critical`：达到 Critical 水位；暂停来源读取（若 Adapter 支持），否则安全停止录制并标记 Dataset `incomplete`。
- `overflow`：发生实际队列溢出；记录 `BUFFER_OVERFLOW` 和丢失范围，Dataset 不得标记 `complete`。
- 写盘吞吐持续低于输入吞吐时，必须在队列耗尽前触发背压；不得等到内存耗尽后才告警。

运行时必须观测 `input_bytes_per_sec`、`writer_bytes_per_sec`、`queue_depth_bytes`、`queue_high_watermark_bytes`、`writer_lag_ms`、`buffer_warning_count`、`buffer_overflow_count` 和 `dropped_sample_count`。

## 8.6 Monitor 显示管线与交互契约

Monitor 是数据消费者，不是采集控制器。它可以发起 Stream/录制命令，但命令必须进入 Application API，由 Data Engine / Dataset Service 执行。

### 8.6.1 显示数据与原始数据分离

- 显示路径允许降采样、丢弃过期帧和限制历史窗口；Dataset 路径不允许因此丢样。
- 每个 DisplayFrame 必须带 `stream_id`、通道 ID、首尾 sample_index、时间范围和降采样方式。
- 显示数据必须可追溯回原始 sample_index 范围；光标读数若要求精确值，应向 Dataset/Stream Query 请求原始样本，不得把降采样点当作原始测量值。
- 对振动、尖峰和瞬态信号，优先使用 min/max envelope 或保峰算法；简单固定间隔抽点不得作为唯一默认方式。
- 降采样只作用于显示支路；不得回写 Dataset，也不得作为 AI 分析输入的默认数据源。

### 8.6.2 DisplayFrame 最小字段

```json
{
  "stream_id": "uuid",
  "frame_sequence": 100,
  "channel_id": "uuid",
  "first_sample_index": 10000,
  "last_sample_index": 10999,
  "time_start_ns": 10000000000,
  "time_end_ns": 10999000000,
  "render_mode": "min_max_envelope",
  "points": [
    {"sample_index": 10000, "min": -0.2, "max": 0.3}
  ]
}
```

`points` 是显示摘要，不是 Dataset v0 Binary 样本格式。显示消息必须有最大点数/最大字节数；服务端可合并尚未发送的旧 DisplayFrame，只发送最新有效窗口。

### 8.6.3 Monitor View 配置

Monitor View 配置与原始 Dataset 分离，至少包括：
- `view_id`、`project_id`、`version`。
- 通道绑定 `channel_id[]`、显示名称和单位覆盖（只影响显示）。
- 时间窗口长度、Y 轴范围模式、颜色/线型、可见性。
- 降采样策略和最大显示点数。
- 触发/光标/测量工具配置（MVP-0 只实现已验收的基础功能）。
- 配置更新使用 §5.1 ETag / If-Match；视图配置不得修改 Dataset 通道定义或原始单位。

### 8.6.4 浏览器断连与多视图

- 浏览器断连只停止该客户端的 Display Subscription，不停止后端 Stream 或录制。
- 多个 Monitor View 可订阅同一个 Stream；一个视图关闭不得影响其他订阅者。
- Stream 停止或失败时，所有订阅者收到明确终态和错误码；不得无限显示“实时”状态。
- MVP-0 默认单用户本机运行；多视图订阅仍按独立 Subscription ID 管理，为后续多客户端保留隔离边界。

## 8.7 Dataset Replay 与 Analysis 读取规则

- Replay 通过 Dataset Query Service 按 `from_sample_index`、`sample_count`、`channel_ids` 读取有界窗口，遵守 §5.10 最大窗口限制。
- 回放时间轴使用 Dataset 原始 `sample_index` 与 `time_base`；播放速度只改变呈现时钟，不改写样本时间戳。
- 暂停、快进、回退只改变 Replay Cursor，不改变 Dataset。
- Analysis Task 必须绑定 Dataset ID、Manifest Hash、通道 ID、样本窗口和分析参数快照；重跑任务不得默认切换到 Dataset 的“最新版本”。
- 实时 Monitor 的统计显示可以使用有界滚动窗口；正式分析报告必须从可追溯的 Dataset 样本窗口计算。
- 数据质量过滤必须显式指定 quality code 策略，并将被排除样本数写入 AnalysisResult / Artifact 元数据。

## 8.8 Monitor 与 Data Engine 基准测试

每次测试必须记录：
- CPU 型号、核心数、内存、操作系统和浏览器版本。
- Adapter 类型、版本、Simulator Build ID。
- 通道数、采样率、dtype、总输入字节率和录制时长。
- Raw/Recording/Display 队列容量、峰值深度和队列水位。
- Writer 吞吐、Writer Lag、Flush/Finalize 耗时。
- UI 刷新率、DisplayFrame 大小、P50/P95/P99 显示延迟。
- 丢样、重复、乱序、质量码计数和 Dataset 完整性状态。
- CPU、内存峰值、进程重启恢复时间。
- 测试 Dataset Manifest Hash、测试代码 Commit 和报告位置。

---
## 8.11 Monitor UI 与 Visualization Runtime

Monitor UI 只消费经过 Data Engine 生成的 DisplayFrame 或 Dataset 有界样本窗口。它不直接订阅 Adapter 内部对象，不直接读取 Dataset 文件，也不向 DataSource 回写数据。

**数据路径：**

```text
ValidatedSampleBatch
  -> Display Decimator
  -> DisplayFrame (bounded)
  -> UI Display Adapter
  -> Ring Buffer / Worker
  -> Render Scheduler
  -> Canvas / WebGL / Chart Renderer (implementation TBD)
```

### 8.10.1 DisplayFrame Contract v0

```json
{
  "stream_id": "uuid",
  "frame_id": 1024,
  "first_sample_index": 100000,
  "last_sample_index": 100999,
  "time_start_ns": 1000000000,
  "time_end_ns": 1999000000,
  "channel_ids": ["uuid-1", "uuid-2"],
  "decimation": {
    "method": "min_max_envelope",
    "source_samples": 1000,
    "display_points": 200
  },
  "quality_summary": {
    "missing_count": 0,
    "saturated_count": 0,
    "clock_uncertain_count": 0
  },
  "values_ref": "bounded-buffer-reference"
}
```

`values_ref` 表示进程内或受控传输中的有界数据缓冲引用，不是 JSON 内嵌的大数组。具体二进制布局必须由 DisplayFrame Adapter 契约定义；不能把上述 JSON 示例当作高频传输格式。

### 8.10.2 MVP-0 Monitor 交互能力

- 变量/通道列表：显示名称、单位、来源、当前值和质量状态；支持搜索、添加、移除和显示/隐藏。
- 波形区：显示多通道曲线；通道颜色稳定且可区分；支持基础缩放、平移和自动范围。
- 时间轴：显示真实时间或相对时间，时间来源与 Dataset/Stream 元数据一致。
- 游标：至少支持单游标读数；读数包含时间、sample_index、通道值和质量状态；超出数据范围时显示无数据。
- 质量表达：缺失、饱和、时钟不确定和数据间断必须可识别，不得用连线伪装成连续有效样本。
- 来源标识：明确标记 Live Stream 或 Dataset Replay，避免用户误把回放当实时数据。
- 状态区：连接、采样、显示、录制、回放分别呈现，不合并成一个含义模糊的“运行中”状态。
- 工具栏：采用紧凑尺寸；图表绘图区优先获得可用空间；低频操作可放入溢出菜单。
- 通道数量、点数和显示窗口达到上限时给出明确提示，不静默降低数据完整性保证。

### 8.10.3 显示控制与采集控制分离

| 用户动作 | UI 行为 | 后端影响 |
|---|---|---|
| Pause Display | 冻结当前绘制帧或暂停刷新 | 不停止采样、Stream、Recording |
| Resume Display | 继续消费最新 DisplayFrame | 不改变采集状态 |
| Stop Recording | 请求结束 Dataset Recording | Stream 可继续运行 |
| Stop Stream | 停止该 Stream | 按 Data Engine 生命周期处理；录制状态需先明确处理 |
| Pause Replay | 暂停 Replay Cursor 推进 | Dataset 不变 |
| Resume Replay | 继续回放 | Dataset 不变 |

禁止将“暂停显示”映射为停止 Stream 或停止 Dataset Writer。任何可能影响原始数据采集/录制的动作必须有明确名称、二次确认策略和后端状态回读。

### 8.10.4 Renderer 与性能策略

- MVP-0 首先实现稳定的显示抽象和固定基准负载；Canvas/WebGL/ECharts 的最终组合由 ADR-085/086 的实测结果决定。
- Renderer 只消费 DisplayFrame；不得逐样本触发 React/组件树更新或全局 Store 更新。
- 绘制调度与采样/写盘调度独立；绘制过载时可合并/丢弃旧 DisplayFrame，但不得影响 Recording Queue。
- 降采样必须保留窗口内极值；不能只取固定间隔点而丢失瞬态尖峰。
- 缩放/平移应优先改变显示窗口和重取有界数据，不得把整个 Dataset 一次性载入浏览器内存。
- 多个 Monitor 面板共享同一 Stream 时可复用只读 DisplayFrame；各面板视图状态独立。
- 每个 Panel 关闭时释放 Renderer、Worker、Buffer 和事件订阅；由后端管理的 Stream/Recording 生命周期保持不变。
- 绘制帧目标沿用 §10.1 的 30 FPS 基线；60 FPS 仅作为常规交互争取目标，必须在固定硬件和数据负载下测量。

## 8.12 Dataset Replay UI

Replay UI 与 Live Monitor 共用相同的绘图和通道显示组件，但必须显式标识数据来源为 Dataset Replay。

- Replay Cursor 由 `sample_index` 和 Dataset 时间基准驱动，不依赖浏览器墙上时钟。
- 暂停、继续、单步、变速、跳转时间范围只改变 Replay Cursor，不修改 Dataset。
- 回放窗口按 §5.10 的有界样本 API 分段读取；前端维护有界缓存和预取窗口。
- 快进/回退时取消过期读取请求；迟到响应按请求序号丢弃，不能覆盖当前游标对应数据。
- 回放曲线必须保留原始 sample_index/time_ns 映射；显示降采样不改变游标定位的原始样本索引。
- Dataset `incomplete` 或 `corrupt` 时，回放界面必须显示完整性警告和可播放范围；不得显示为完整录制。
- Live 与 Replay 切换时创建/切换明确的数据源绑定，不复用含义不明的“当前波形数据”。

# 9. ServoLib、Simulation、Twin、Knowledge 的阶段准入

## 9.1 Hardware Read-only 接入准入

GD32G553 是首个真实硬件验证目标。首期只读接入应验证 Probe、固件符号和统一数据管线，不以某个第三方调试工具的内部架构作为 ServoBuddy 架构。

必须完成：
- ProbePort / DebugSessionPort 生命周期、能力查询、超时、取消和异常恢复。
- 至少一种 Probe Adapter 的真实连接验证；J-Link 为优先候选，最终型号/驱动按硬件实测锁定。
- ELF/DWARF 变量发现、固件 Build ID 匹配和地址失效保护。
- SVD 外设描述解析与受限寄存器读取；SVD 文件版本和目标芯片匹配。
- Hardware DataSource 与 Simulator DataSource 使用相同 Stream / Dataset / Monitor Contract。
- 只读工具白名单、Evidence-first 诊断、审计和故障注入测试。
- 不允许任意 GDB 命令透传，不允许通过调试脚本绕过权限系统。

## 9.2 ServoLib 准入

MVP-1 接入前必须完成：
- ABI 版本和结构体布局。
- 调用约定和字段宽度。
- 内存所有权。
- 初始化/复位/销毁语义。
- 错误码。
- 线程安全。
- 参数修改语义：HOT_APPLY / NEXT_CYCLE / RESET_REQUIRED / REINITIALIZE_REQUIRED。
- 算法 Manifest。
- 语义版本、Commit 和构建配置锁定。
- C ABI 自动化契约测试。
- PC 与 MCU 浮点容差、执行时间和内存测试。

PC 与 MCU 不应默认要求逐 bit 一致；应按算法定义绝对/相对误差和边界条件。

## 9.3 Simulation 准入

MVP-1 最小范围建议从单轴电机与负载模型开始。模型画布 UI 与 Model Specification 分离；画布布局不能成为模型物理语义。

必须验证：
- 端口类型和单位兼容。
- 连续/离散/混合执行语义。
- 固定步长和采样事件。
- ZOH / 插值。
- 多速率调度。
- 初始条件。
- 饱和、限幅和状态重置。
- 求解器数值误差。
- 步长收敛。
- 超时、取消和资源限制。
- 随机种子与结果可重复性。

## 9.4 Digital Twin 准入

Twin Revision 不可变；正式校准或结构变更产生新 Revision。每个参数必须有值、单位、来源、版本、适用工况和可用时的不确定度。

来源标签 A～E 仅描述证据来源，不代表简单精度排名。数据激励不足、参数不可辨识或残差异常时，不得自动发布为正式参数。

## 9.5 Knowledge 准入

- 记录教材源仓库、Commit、章节路径和内容哈希。
- 保留公式、图片、SVG 和交互资源相对路径。
- 历史实验引用固定教材版本。
- 教材更新后识别变化章节，不覆盖历史版本引用。
- HTML Demo 使用沙箱；静态 SVG 和活动 SVG 分别执行安全检查。
- AI 引用教材时返回章节和位置引用。

---

# 10. 非功能需求 NFR 与性能验收

> 以下给出可执行的验收结构和首轮目标建议。硬件、数据规模和测量方法必须在 TDD 原型中固定；未经测试的数据不得标记为最终 ACCEPTED。若测试表明目标不合理，应通过 ADR 变更，而不是在测试后悄悄降低标准。

## 10.1 NFR 指标表

| ID | 指标 | 首轮目标/门槛 | 测试条件要求 | 状态 |
|---|---|---|---|---|
| PRD-NFR-001 | 普通 API 延迟 | 本机常规读请求 P95 ≤ 200 ms | 固定机器、数据库规模和请求集合 | PROPOSED |
| PRD-NFR-002 | UI 绘制 | 目标 30 FPS；常规交互场景争取 60 FPS | 固定通道数、时间窗、浏览器 | VALIDATE |
| PRD-NFR-003 | 数据完整性 | 正常受支持负载下原始采样丢失率为 0；异常时必须显式标记 incomplete | 固定采样负载和持续时间 | PROPOSED |
| PRD-NFR-004 | 重启恢复 | 工作区基础状态目标 ≤ 2 s；大数据加载另计 | 固定项目和资产规模 | VALIDATE |
| PRD-NFR-005 | 内存 | 长稳测试无持续单调增长；峰值受测试配置约束 | 固定通道/时长/浏览器 | VALIDATE |
| PRD-NFR-006 | 长稳 | MVP-0 Benchmark 首轮 2 h；MVP-0 发布门禁 8 h | 固定数据负载和录制策略 | PROPOSED |
| PRD-NFR-007 | 数据完整性校验 | Dataset Finalize 时 Hash、计数、Schema 全部通过 | 故障注入和正常路径 | PROPOSED |
| PRD-NFR-008 | 安全 | 未授权、跨 Origin、越权资源访问全部拒绝 | 自动化安全测试 | PROPOSED |
| PRD-NFR-009 | 可重复性 | 相同输入和软件版本结果在算法定义容差内一致 | 固定 Dataset / 工具版本 | VALIDATE |
| PRD-NFR-010 | 任务恢复 | 可恢复任务重启后按策略恢复；不可恢复任务有明确终态 | 崩溃注入测试 | PROPOSED |
| PRD-NFR-011 | Workspace 恢复 | 基础布局恢复目标 ≤ 2 s；失效面板引用可降级恢复 | 固定面板数、Project 和布局复杂度 | VALIDATE |
| PRD-NFR-012 | Monitor 交互延迟 | 常规游标/缩放交互 P95 ≤ 100 ms 候选目标 | 固定通道数、显示点数和目标机器 | VALIDATE |
| PRD-NFR-013 | UI 资源释放 | 面板关闭/切换后订阅和显示缓存可释放，无持续增长 | 多面板反复开关长稳测试 | PROPOSED |
| PRD-NFR-014 | UI 状态一致性 | 任务、录制、连接状态与后端权威状态最终一致 | SSE 丢失、断线重连和刷新场景 | PROPOSED |
| PRD-NFR-015 | 分析数值正确性 | 每个已交付算法均有解析/参考向量、边界测试和独立容差；未通过不得发布该算法 | 固定输入、参数、参考版本和测试环境 | PROPOSED |
| PRD-NFR-016 | 分析可复现性 | 同一数据快照、参数和算法/依赖版本产生容差内一致结果 | 固定 Dataset Hash、算法版本和执行环境 | PROPOSED |
| PRD-NFR-017 | 分析资源控制 | 大窗口分析采用有界读取/分块计算；超出资源限制时明确拒绝或取消 | 固定数据规模、并发数和目标机器 | PROPOSED |

## 10.2 性能测试环境与 MVP-0 Benchmark Profile

每次测试必须填写实际环境：

| 项目 | 实测值 |
|---|---|
| CPU / 核心数 | 待测试填写 |
| RAM | 待测试填写 |
| OS / Build | 待测试填写 |
| Browser / Version | 待测试填写 |
| Backend / Commit | 待测试填写 |
| 通道数 | 待测试填写 |
| 单通道采样率 | 待测试填写 |
| dtype / bytes per sample | 待测试填写 |
| 总输入带宽 | 计算并记录 |
| 持续时间 | 待测试填写 |
| 显示时间窗 | 待测试填写 |
| 录制开关 | 待测试填写 |

MVP-0 固定基准负载：

| 项目 | 基准配置 |
|---|---|
| 数据源 | 内置 Simulator |
| 通道数 | 8 |
| 每通道采样率 | 1,000 samples/s |
| 数据类型 | float32 + 1 byte quality |
| 原始 Payload 速率 | 40,000 bytes/s（不含容器开销） |
| 录制时长 | 连续 60 min |
| 实时显示 | 8 通道，10 s 显示窗口 |
| UI 目标刷新 | 30 FPS；帧间隔 P95 ≤ 33.3 ms |
| 数据完整性 | 正常负载下 dropped_sample_count = 0 |
| Dataset Finalize | Manifest、Chunk CRC、Hash、计数全部通过 |
| 工作区恢复 | Project/最近工作区元数据 P95 ≤ 2 s；不含大文件全量加载 |
| 长稳 | Benchmark 首轮 2 h；MVP-0 发布门禁 8 h |
| 内存 | 记录 Backend/Browser 峰值及 30 min 后增长；不得持续单调增长，绝对上限由目标机实测批准 |

通过规则：
- 每次测试固定 CPU、RAM、OS、Browser、Backend Commit 和测试数据种子。
- UI 帧率按真实渲染帧时间统计，不用平均值掩盖长尾。
- 正常负载 Dataset 丢样数必须为 0；缓冲溢出时 Dataset 必须标记 incomplete。
- 60 min 数据样本数必须符合采样率、时长和边界采样约定。
- 重启恢复只要求工作区元数据恢复、Dataset/Task/Artifact 可发现且状态一致；不要求 2 秒内加载全部波形。
- 内存绝对上限在目标开发机实测后确定，不得凭空指定。

总原始数据带宽：
`Bandwidth = Σ(channel_sampling_rate × bytes_per_sample) + timestamp/quality/protocol overhead`

20 kHz/轴属于 Pocket4 控制系统目标，不等于浏览器显示刷新率或默认网络推送频率。MVP-0 模拟器负载通过上述基准测试验证，之后再扩展到目标设备负载。

## 10.3 Analysis Algorithm Validation（算法准确性验收）

本节适用于 §7.12 已实现的全部算法。算法只有在数学定义、固定测试向量、数值容差、边界行为和执行证据齐备后，才可标记为模块验收通过。未实现的算法不要求提前提供虚假通过记录。

**验证层级：**
1. 解析验证：优先使用可手算/解析求解的输入，确认公式、单位和边界定义。
2. 独立参考验证：与固定版本 SciPy 对照；关键算法可使用 MATLAB 做独立抽样复核。必须说明两边参数与约定一致，不能只比较默认输出。
3. 边界验证：空输入、长度不足、NaN/Inf、质量码、缺失区间、非均匀时间轴、溢出和资源限制。
4. 工程数据验证：选取带有采样率、单位、质量信息和来源记录的真实数据，确认结果解释合理；工程数据验证不能替代解析向量。

**容差规则：**
- 每个 Test ID 单独定义绝对误差、相对误差、频率误差、相位误差或序列范数；不得使用统一百分比覆盖所有算法。
- 对接近零的结果优先使用绝对误差；量级跨度大的结果使用绝对+相对混合容差。
- FFT 频率容差须结合采样率、NFFT 和真实频率位置定义；零填充不视为提高真实分辨率。
- PSD/ASD 验收必须比较正确的物理单位和归一化，不能只比较曲线形状。
- 浮点结果不要求不同 CPU 逐位一致，但必须落入算法规定容差；依赖库版本必须锁定并记录。

**每项算法测试必须记录：**算法名称/版本、输入 Dataset Hash 或固定向量 ID、通道与单位、样本窗口、质量策略、参数、参考实现及版本、预期结果、容差、实测结果、执行环境和测试报告位置。

**分阶段算法验收：**

| 阶段 | 覆盖算法 | 最低验收要求 |
|---|---|---|
| A0 | 外部导入与标准化（CSV/TXT/XLSX） | 映射向导、均匀判定、ImportAsset 隔离、来源追溯、安全上限、自家 CSV 往返通过；决议见 §7.11.1.0。**实现状态（V1.12-A0A5）**：Adapter、ImportService、`dataset.import`/`dataset.export` Task、HTTP 端点与中文导入向导；时间戳按精确十进制解析。证据：`tests/test_a0_import.py`（SB-M0-IMP-001～008、CSV 往返、XLSX 提交）、`tests/web/analysis.test.mjs`。 |
| A0.1 | MAT v4/v5/v7、NPY/NPZ Adapter | 版本矩阵与样本兼容通过；不阻塞 A0/A1 |
| A1 | Signal Reference、质量过滤、时域统计、基础测量 | 解析向量、单位、有效样本和异常输入通过。**实现状态（V1.10-A1）**：`StoreDatasetQuery` / Signal Reference；`quality_policy.include_codes`；Mean/Median/Min/Max/Peak/P2P/RMS；总体与样本 Variance/Std；偏度 g1 与 excess kurtosis g2；`metric_entries` + Artifact。证据：`tests/test_a1_statistics.py`、`tests/test_analysis_workbench.py`、`tests/test_analysis_task.py`（SB-M0-ANL-002/004/017、API-010）。V1.12 补充：Crest Factor、阶跃/瞬态测量（上升/下降时间、超调、峰值时间、调节时间，`tests/test_a3_processing.py::StepMetrics`、`tests/test_a5_workflow.py::test_transient_tool`）；常量序列偏度/峰度改为未定义（0/0 不以 0 伪装）。SciPy 交叉对照保留为后续依赖锁定项。 |
| A2 | FFT、幅值/相位谱、Periodogram、Welch PSD/ASD、窗函数、峰值与频带 | 单/双频、噪声、窗函数增益、PSD 标度和边界容差通过。**实现状态（V1.12-A0A5）**：`spectral_analysis.py`（a2-spectral/1）——5 种周期余弦和窗、coherent gain/ENBW、Periodogram/Welch 线性功率平均、PSD/ASD/相位、显式零填充与真实分辨率、峰值（显著度/半高宽）、谐波/THD、频带功率/RMS、SNR/SINAD/噪声 RMS、STFT（帧×频点上限）。证据：`tests/test_a2_spectral.py`、`tests/test_analysis_workbench.py`、`tests/test_a5_workflow.py::SpectralAdditions`（SB-M0-ANL-003/005/006/007/008）。 |
| A3 | 微积分、基础数学运算、FIR/IIR/Notch、去均值/趋势、重采样、相关性和时间对齐 | 解析信号、滤波参考响应、单位传播和对齐规则通过。**实现状态（V1.12-A0A5）**：`signal_processing.py`、`transforms.py`（a3-processing/1），派生 Dataset 见 §7.12.4.1。证据：`tests/test_a3_processing.py`（SB-M0-ANL-009/010/011/012/013 及派生 Manifest Schema 校验）。 |
| A4 | Analysis Workbench、联动图表、游标、参数和结果表 | UI/E2E 交互正确；计算结果仍由后端提供。**实现状态（V1.14 Strangler）**：`/workbench/` React 主路径已落地工具库（分类/搜索/收藏/最近）、五种展示模式路由、Schema 驱动 Context Inspector（含高级折叠与即时校验）、多页签 Chart Workspace、图表面板最大化/复制/关闭/布局模板/拖动与上移下移排序、View 撤销/重做；经典 `/analysis` 保留为维护对照页并加迁移提示。证据见 `tests/web/workbench.test.mjs`、`tests/web/analysis.test.mjs`、`tests/web/monitor.test.mjs`（SB-M0-ANL-016）。**仍开放**：Gate 2 正式验收与经典页最终硬删除。 |
| A5 | 多 Dataset 比较、工作流、历史结果与 Artifact | 输入来源、算法参数、结果版本可追溯且可重复执行。**实现状态（V1.12-A0A5）**：`offset`/`time` 对齐、误差指标与可选互相关；`analysis.workflow` Task；重跑端点；Artifact 追溯原始与派生 Dataset。证据：`tests/test_a5_workflow.py`（SB-M0-ANL-001/012/014/015/017 及 HTTP 工作流/重跑）。 |

A0～A5 是基础分析相关能力的分阶段交付顺序，不代表所有阶段必须在同一切片实现。每阶段按 Gate 2 验收；MVP-0 Gate 3 只验收已批准范围内的交付项，不提前把未排期项伪装为已完成。

**基础分析 Test ID 与通过条件见 §15.3 的 MVP-0 测试用例表。** §10.3 定义算法验证方法、分阶段验收和证据要求；Test ID 只在 §15.3 维护一份，避免重复编号和双重维护。

参考实现以固定版本 SciPy 为主，MATLAB 用于关键算法抽样复核；每个测试记录精确容差。工程数据作为补充验证集，不能替代固定向量。当前（V1.12-A0A5）证据为解析向量与直接 DFT 对照，SciPy/MATLAB 交叉对照尚未执行。

---

# 11. API、事件、错误、日志和可观测性

## 11.1 API 约束

- API 入口统一使用 Application Service。
- 列表支持分页和稳定排序。
- 更新支持版本冲突检测。
- 写请求使用幂等键或明确声明不可幂等。
- 长任务立即返回 Task ID。
- 高频数据走二进制/流式协议。
- OpenAPI 与自动化契约测试保持同步。

### 11.1.0 MVP-0 长任务创建请求

`POST /api/v1/projects/{id}/analysis-runs` 请求体：

```json
{
  "analysis_type": "statistics",
  "dataset_ref": {"id": "uuid", "manifest_hash": "sha256"},
  "channel_ids": ["uuid"],
  "from_sample_index": 0,
  "sample_count": 10000,
  "quality_policy": {
    "include_codes": [0],
    "exclude_codes": [1, 2, 3, 4]
  },
  "parameters": {},
  "resource_limits": {
    "timeout_ms": 60000,
    "memory_bytes": 536870912,
    "max_read_bytes": 104857600
  }
}
```

响应为 `202 Accepted`，包含 `task_id`、`analysis_run_id`、`status=queued`、`Location` 和 `correlation_id`。`analysis_run_id` 标识一次分析输入快照；执行状态以关联 Task 为准。相同幂等键和请求体返回相同分析运行/Task；不同请求体返回 409。

`POST /api/v1/agent/runs` 必须包含用户消息、可选 `project_id`、显式资源引用（若用户已选中资源）和响应模式；不能接受客户端传入的 `required_permissions` 或 `risk_level` 作为授权依据。服务端根据 Tool Registry 和权限策略计算权限。

### 11.1.1 HTTP 操作语义

| 操作类型 | HTTP 语义 | 成功响应 | 失败/冲突 |
|---|---|---|---|
| 创建同步资源 | POST | 201 + Resource DTO + ETag | 400/401/403/409/422 |
| 创建长任务 | POST | 202 + Task DTO + Location | 400/401/403/409/422 |
| 查询资源 | GET | 200 + DTO + ETag | 401/403/404 |
| 列表查询 | GET | 200 + items/next_cursor | 400/401/403 |
| 更新资源 | PATCH + If-Match | 200 + DTO + 新 ETag | 412 版本冲突 |
| 删除/归档 | DELETE 或 POST archive command | 204 或 200 DTO | 409 引用冲突 |
| 取消 Task/Agent Run | POST cancel | 202 + 当前状态 | 404/409/412 |

所有错误响应采用统一结构：

```json
{
  "error": {
    "code": "TASK_NOT_CANCELLABLE",
    "message": "Task cannot be cancelled in its current state.",
    "retryable": false,
    "details": {},
    "correlation_id": "uuid"
  }
}
```

`message` 面向开发/用户解释，不得包含 Token、密钥、绝对路径、原始内存内容或未经脱敏的驱动堆栈。`details` 只允许 Schema 定义的安全字段。

### 11.1.2 幂等键与并发控制

- 所有创建长任务、启动 Stream、启动 Dataset 录制、导出和 Artifact 创建请求必须接受 `Idempotency-Key`。
- 幂等键作用域为 `{project_id, principal_id, operation}`；服务端保存请求体 Hash 和最终响应引用。
- 相同作用域、相同 Key、相同请求体返回原始资源/Task；相同 Key、不同请求体返回 `409 IDEMPOTENCY_KEY_REUSED`。
- 幂等记录保留时间必须覆盖任务最长执行与客户端重试窗口；MVP-0 候选保留 24 h，需验证后冻结。
- 幂等键不得代替资源权限检查；重放请求仍须重新校验调用者当前权限。
- 资源更新使用 `If-Match`；不支持无条件覆盖。ETag 冲突返回 412 和当前 ETag。

### 11.1.3 分页、过滤与排序

- 列表接口使用 cursor 分页；cursor 不透明、绑定过滤条件和排序字段。
- 默认排序按 `created_at DESC, id DESC`；调用者可选的排序字段必须在端点白名单中。
- `limit` 必须有服务端上限；超限请求返回 422，不自动截断以免调用者误判结果完整。
- cursor 过期或过滤条件变化时返回 `INVALID_CURSOR`，客户端重新从第一页查询。
- 列表总数默认不强制计算，避免大表 COUNT 阻塞。

### 11.1.4 SSE 事件流

- SSE 连接使用短时 Stream Ticket；Ticket 绑定 Session、Project Scope、过期时间和一次性 nonce。
- 客户端通过已认证 REST 接口申请 Ticket；Ticket 不写入 URL 日志，不可复用。
- SSE 只发送事件 ID、类型、时间、关联 ID、资源引用和小型摘要；禁止发送原始波形或秘密。
- 断线重连使用 `Last-Event-ID`；服务端按持久化事件游标补发，超出保留窗口返回明确 `EVENT_CURSOR_EXPIRED`，客户端重新查询资源状态。
- 订阅过滤必须按 Project 权限执行；不能仅在前端过滤。
- MVP-0 使用 SSE，不要求 WebSocket；若未来引入 WebSocket，必须复用同一事件授权和资源范围策略。

## 11.2 事件约束

关键事件包括：
- `project.created`
- `datasource.connected`
- `stream.started`
- `dataset.recording`
- `dataset.completed`
- `dataset.incomplete`
- `task.started`
- `task.succeeded`
- `task.failed`
- `artifact.created`（仅 Artifact lifecycle_status = complete 后）
- `artifact.failed`（失败状态已持久化时）
- `agent_run.completed`
- `agent_run.failed`
- `agent_run.cancelled`

事件只传资源引用和摘要，不传整段波形。消费者必须具备幂等处理能力；按 `event_id` 去重。状态与关键事件使用 Transactional Outbox 或等价可靠机制。

## 11.3 统一关联 ID

请求、任务、事件和日志尽可能携带：
- request_id
- correlation_id
- causation_id
- project_id
- agent_run_id
- task_id
- experiment_run_id
- dataset_id
- device_id（适用时）

## 11.4 日志等级

- DEBUG：开发诊断。
- INFO：正常业务事件。
- WARNING：可恢复异常、资源接近阈值。
- ERROR：操作失败。
- CRITICAL：数据完整性、安全或服务不可用问题。

日志不得记录 Token、密码、完整敏感文件内容或未经脱敏的秘密。

---

# 12. 存储、备份、恢复和迁移

## 12.1 存储分工

- SQLite：资产元数据、索引、关系、任务状态、审计索引。
- 文件系统：Dataset 原始数据、Artifact 内容、导出文件。
- 文件名和目录只是存储定位，不作为资产主键。
- 大文件不写入普通业务 JSON 字段。

## 12.2 数据库、文件一致性与重启恢复

SQLite 与文件系统无法天然组成单一原子事务，采用两阶段业务流程：
1. 数据库创建 `pending` 记录。
2. 数据写入临时文件并计算 Hash。
3. 校验文件、Chunk 和 Manifest。
4. 原子重命名正式文件。
5. 数据库状态更新为 `complete`。
6. 失败时保留可诊断的 `pending/incomplete` 状态，由恢复程序处理。

MVP-0 启动时必须：
- 扫描 `pending / recording / finalizing` Dataset：`pending` 表示采集尚未启动，若进程重启则标记 `incomplete`；`recording / finalizing` 一律标记 `incomplete`，保留已写入 Chunk 和诊断信息。不得自动续录或伪造 `complete`。
- 扫描数据库引用缺失文件、文件无数据库引用、Manifest/Hash 不匹配等孤儿和损坏情况。
- 扫描过期 Task lease，并按 §5.4 的恢复规则处理。
- 校验 Artifact 文件和元数据；已提交 Artifact 必须可重新打开。
- 生成恢复诊断报告并记录审计。

MVP-0 要求本地重启后的数据和任务状态一致，不要求完整跨机器备份产品。完整备份包、跨版本恢复和定期恢复演练列为 MVP-1 发布门禁；不得因此省略 MVP-0 的原子提交和启动恢复。

## 12.3 备份策略

MVP-0 仅提供本机、同一应用版本的最小一致性备份路径：
- 使用 SQLite Online Backup API 生成一致性数据库快照，不直接复制正在写入的数据库文件。
- 生成资产清单，记录已完成 Dataset/Artifact 的资源 ID、相对路径、文件大小和 SHA-256；备份期间正在录制或处于 pending/finalizing 的 Dataset 不纳入完整备份，并在清单中明确列为未备份。
- 将数据库快照、资产清单和对应已完成文件复制到临时备份目录；校验 Hash 后原子提交为正式备份目录。
- 提供同一机器、同一应用版本的恢复验证：先校验备份清单和 Hash，再恢复数据库与文件，并验证资源引用完整。
- MVP-0 必须通过备份中断、备份文件损坏和恢复后引用一致性测试；“备份文件生成成功”不等于“恢复验证成功”。

完整备份包、跨机器恢复、跨版本兼容、加密/压缩策略和定期恢复演练列为 MVP-1 发布门禁。

## 12.4 迁移策略

- 每次数据库结构变化提供有版本号的 Migration。
- Migration 执行前自动备份。
- Migration 失败不删除原始数据。
- 应用启动检查数据库版本，不兼容时阻止写入并提示恢复/升级路径。
- Schema 迁移应有旧版本数据样本测试。

---

# 13. 仓库、版本和 CI 约束

## 13.1 仓库边界

- ServoBuddy 主应用：建议 Monorepo，包含前端、后端、测试、契约 Schema 和构建脚本。
- ServoLib：独立仓库，按版本/Commit 接入。
- MotorControl：独立教材仓库，按 Commit/内容哈希读取。
- 外部依赖：锁定版本，不依赖漂移的 main/latest。

## 13.2 版本锁定清单

每个发布版本记录：
- ServoBuddy Commit。
- ServoLib Version + Commit + ABI Version。
- MotorControl Commit。
- Schema Bundle Version。
- Python / Node / Native Runtime 版本。
- 关键依赖锁文件 Hash。
- 构建环境信息。

## 13.3 CI 最低门禁

- 格式与静态检查。
- 单元测试。
- API Schema 校验。
- Contract Test。
- 数据库 Migration 测试。
- Dataset 文件完整性测试。
- 前端构建与类型检查。
- E2E MVP-0 主链路。
- 安全基础测试。
- 依赖漏洞扫描（工具链具备时）。

---

# 14. ADR 统一决策登记表（本文件唯一维护）

| ID | 决策 | 当前状态 | 关闭/验证条件 |
|---|---|---|---|
| D01 | 本地 Web + 本地服务，后续 Tauri | CONFIRMED | 用户已确认 |
| D02 | 先离线/交互仿真，后实时仿真/HIL | CONFIRMED | 用户已确认 |
| D03 | ServoLib 独立仓库 | CONFIRMED | 用户已确认 |
| D04 | 读取教材内容和交互资源 | CONFIRMED | 用户已确认 |
| D05 | 先模拟器，再 GD32G553 | CONFIRMED | 用户已确认 |
| ADR-080 | React + TypeScript | PROPOSED | 前端原型、生态与性能评估 |
| ADR-081 | Vite | PROPOSED | 构建和本地启动验证 |
| ADR-082 | Design System | PROPOSED | 组件规范和视觉评审 |
| ADR-083 | Feature-based Architecture | PROPOSED | 模块依赖检查 |
| ADR-084 | Zustand + TanStack Query | PROPOSED | 状态场景原型 |
| ADR-085 | ECharts 常规图表 | VALIDATE | 常规图表能力与性能测试 |
| ADR-086 | Canvas / WebGL 高频波形 | VALIDATE | 实际数据负载基准 |
| ADR-087 | React Flow 模型编辑器 | DEFERRED | MVP-1 模型编辑需求确认后评估 |
| ADR-088 | Workspace Manager | PROPOSED | 工作区原型评审 |
| ADR-089 | Chat 与工程面板联动 | PROPOSED | MVP-0 E2E 验收 |
| ADR-090 | 统一 Artifact Viewer | PROPOSED | 报告/图表重开验收 |
| ADR-091 | 实时数据与 UI 状态分离 | PROPOSED | 数据压力测试 |
| ADR-092 | 深色/浅色主题 | DEFERRED | 不阻塞 MVP-0 |
| ADR-096 | 统一 Launcher | PROPOSED | 启停、恢复和健康检查测试 |
| ADR-098 | 程序目录与用户数据目录分离 | PROPOSED | 安装/升级/卸载测试 |
| ADR-099 | SQLite + 文件系统 | PROPOSED | 数据量、备份和恢复验证 |
| ADR-100 | ServoLib C ABI | BLOCKED | ABI v1 和回归测试通过 |
| ADR-101 | 统一配置中心 | PROPOSED | 配置优先级和安全评审 |
| ADR-102 | MCP 生命周期管理 | PROPOSED | 首期工具调用方式确定 |
| ADR-103 | 统一日志与诊断 | PROPOSED | 日志关联和脱敏测试 |
| ADR-104 | 数据库 Migration | PROPOSED | 升级/回滚测试 |
| ADR-105 | 备份与恢复 | PROPOSED | 完整恢复演练 |
| ADR-106 | Windows 安装包 | DEFERRED | MVP-0 开发态先跑通，发行形态另评审 |
| ADR-107 | 后续 Tauri | CONFIRMED（产品方向） | 实现技术细节另行评审 |
| ADR-110 | 默认仅本机访问 | PROPOSED | 安全测试通过后 ACCEPTED |
| ADR-111 | 模块化 Monolith | PROPOSED | 模块依赖与部署原型评审 |
| ADR-114 | 统一工程资产 ID | PROPOSED | ID 策略评审 |
| ADR-115 | UUIDv7 | PROPOSED | 库支持、排序、导入和兼容性评估 |
| ADR-116 | 统一 API Contract | PROPOSED | OpenAPI + Contract Test |
| ADR-117 | 统一 Event Contract | PROPOSED | 事件版本与幂等测试 |
| ADR-118 | 统一 Task Contract | PROPOSED | 状态机、恢复和取消测试 |
| ADR-119 | 统一 Artifact Service | PROPOSED | 报告重开与引用完整性测试 |
| ADR-120 | 统一 Error Contract | PROPOSED | 错误码注册和前端映射测试 |
| ADR-121 | 单向模块依赖 | PROPOSED | 静态依赖检查 |
| ADR-122 | 不读其他模块私有存储 | PROPOSED | 架构测试 |
| ADR-123 | 高频数据与普通业务数据分离 | PROPOSED | 数据吞吐和延迟测试 |
| ADR-124 | 主应用 Monorepo | PROPOSED | 仓库管理和 CI 评估 |
| ADR-125 | 统一 Contract Test | PROPOSED | CI 门禁通过 |
| ADR-126 | Hardware & Firmware 独立领域模块 | PROPOSED | Hardware Session / Firmware Symbol / Probe Port 契约测试 |
| ADR-127 | Probe Adapter 插件化（J-Link 优先候选） | PROPOSED | GD32G553 真实连接验证、驱动隔离和故障测试 |
| ADR-128 | Simulator / Hardware / Replay 统一 DataSource Contract | PROPOSED | 三类 Adapter 共用 Stream / Dataset / Monitor 契约测试 |
| ADR-129 | ELF/DWARF 与 SVD 作为独立固件元数据 Adapter | PROPOSED | Build ID 匹配、符号解析和设备描述测试 |
| ADR-130 | MCP 仅为 Tool Adapter，不作为领域核心 | PROPOSED | UI/MCP 同用例、权限和审计一致性测试 |
| ADR-131 | Evidence-first 硬件诊断 | PROPOSED | 证据来源、时间、固件版本和结论可追溯测试 |
| ADR-132 | MVP-1 纳入 GD32G553 只读观测 | PROPOSED | MVP-0 通过后完成 Probe、变量和 Monitor 端到端验收 |
| ADR-133 | 前端分层与 Feature-based UI 边界 | PROPOSED | 模块依赖检查、前端架构原型 |
| ADR-134 | Workspace Layout / Panel Contract v0 | PROPOSED | Layout Schema、恢复和降级测试 |
| ADR-135 | Chat UI Command Registry | PROPOSED | Chat 到面板联动 E2E、越权/非法命令测试 |
| ADR-136 | Server State / Workspace State / Display State 分离 | PROPOSED | 状态一致性、性能和资源释放测试 |
| ADR-137 | Monitor DisplayFrame 与 Renderer 抽象 | VALIDATE | 固定负载下 Canvas/WebGL/ECharts 对比基准 |
| ADR-138 | Artifact Viewer 与 Task Center 统一入口 | PROPOSED | 产物重开、任务状态一致性测试 |
| ADR-139 | Design System v0 | PROPOSED | 组件尺寸、可访问性、布局和视觉评审 |
| ADR-140 | React + TypeScript + Vite 前端技术栈 | ACCEPTED | 工程骨架、类型检查、生产构建与现有 Python 服务托管验证 |
| ADR-141 | TanStack Query / Zustand / 局部 React State 分层 | ACCEPTED | Server/Workspace/Ephemeral/Display 状态所有权与架构测试 |
| ADR-142 | Canvas Waveform + ECharts 分类型渲染 | VALIDATE | 固定波形与 STFT 负载下对比帧率、延迟、内存和数据保真；必要时采用专用 Canvas/WebGL Renderer |
| ADR-143 | 自建轻量 Design System，不引入重型 UI 套件 | ACCEPTED | 组件覆盖、视觉一致性、键盘可达性与可访问性测试 |
| ADR-144 | React 前端按 Feature 渐进迁移，Python 后端/API 保持兼容 | ACCEPTED | Analysis 首个迁移 Feature 通过回归/E2E；旧实现仅在覆盖后删除 |
| ADR-145 | 可扩展分析工作台：工具库 + 动态 Inspector + Chart Workspace + Result/Resource | CONFIRMED | §7.12.6 交互原型评审；六个基础机制落地前不继续按钮式堆工具 |
| ADR-146 | 五种图形展示模式 Overlay/Stack/Focus/Grid/Metrics | CONFIRMED | 每工具默认策略 + 类型兼容校验；用户覆写不得突破坐标域/单位兼容性 |
| ADR-147 | Dataset / DerivedSignal / AnalysisResult / View 四类对象分管，保存与展示解耦 | CONFIRMED | 资源树与删除依赖检查；关闭图形不删结果；频域结果不默认写成时域 Dataset |
| ADR-148 | 新分析工具以 Tool Registry 为主要扩展入口 | CONFIRMED | 新工具 PR 必须包含注册信息、参数 Schema、输出类型、默认 presentation 与数值/E2E 证据 |

**说明：**原 ADR-093/094/095 与 D01 重复确认，保留其决策含义但不再作为独立技术决策编号；ADR-112/113 分别归并到 D03 和教材仓库既有方向，避免重复编号造成“多份决策源”。

---

# 15. 未决问题、责任机制与开发准入门禁

## 15.1 未决问题登记

责任人当前统一为“ServoBuddy 产品/架构负责人（待用户指定具体姓名）”；不能凭空指定人员或日期。

| ID | 未决问题 | 阻塞范围 | 临时处理 | 关闭证据 |
|---|---|---|---|---|
| Q01 | 高频 Binary 容器布局和分块策略 | Dataset 实现 | MVP-0 采用 §5.2 Binary Chunk v0 候选格式 | 原型基准通过后 ACCEPTED；否则记录格式变更决策 |
| Q02 | 首期 AI 模型供应商与本地模型策略 | 真实 Provider 接入；不阻塞 MVP-0 | MVP-0 使用 §7.6 确定性 Test/Mock Provider；外部 Provider 默认关闭 | Provider Adapter 契约测试 + 数据外传策略评审 |
| Q03 | 首批仿真模型清单 | Simulation | MVP-0 不依赖 | 模型优先级评审 |
| Q04 | Model Specification v0 | Simulation | MVP-0 不依赖 | Schema + 示例模型测试 |
| Q05 | 多速率和求解器语义 | Simulation | MVP-0 不依赖 | 求解器验证报告 |
| Q06 | UUIDv7 或其他 ID 策略 | Asset | 先用抽象 ID Provider | ADR 评审和迁移策略 |
| Q07 | API Token / Origin / CSRF 具体实现 | MVP-0 Security | 2026-12-17 审阅者要求取消 Host/Origin 本机限制并公开查看页；会话令牌仍校验。已发布查看页在浏览器内完成 CSV 导入和 V1.5 分析，数据不离开该标签页 | 自动化安全测试 |
| Q08 | Task 恢复策略矩阵 | MVP-0 Task | 采用 §5.4 MVP-0 恢复规则 | 崩溃注入测试覆盖分析、报告、录制三类任务 |
| Q09 | Dataset 异步通道 Schema | MVP-0 明确不支持异步/多速率，违反 Profile 拒绝 | MVP-1 定义异步时间戳/多时钟域 Schema | 拒绝路径测试；MVP-1 多速率测试 |
| Q10 | 背压阈值和缓冲容量 | Data Engine 采集与写盘 | MVP-0 初始配置 10 秒缓存、70% warning、90% critical | §5.2 背压与缓冲测试通过后 ACCEPTED；不通过则评审修改 |
| Q11 | ServoLib ABI v1 | ServoLib | MVP-0 不接入 | ABI 契约与回归测试 |
| Q12 | Artifact / Dataset 归档和 GC | Storage | 先禁止自动物理 GC | 引用完整性和恢复演练 |
| Q13 | 备份一致性实现 | Deployment / Storage | MVP-0 提供本机同版本的最小一致性备份与恢复验证；完整跨机器/跨版本恢复后移 MVP-1 | MVP-0 备份中断、损坏和恢复引用一致性测试；MVP-1 完整恢复演练 |
| Q14 | HTML/SVG 安全策略 | Knowledge | MVP-0 不加载不可信交互内容 | 沙箱安全测试 |
| Q15 | NFR 最终阈值 | MVP-0 性能与发布验收 | MVP-0 采用 §10.2 Benchmark Profile 候选负载；绝对内存上限待目标机测量 | 每项指标附固定环境和测试报告；批准后 ACCEPTED |
| Q16 | GD32G553 通信协议/调试器 | 硬件阶段 | MVP-0 使用 Simulator | 硬件接口评审 |
| Q17 | 主应用具体技术栈 | 已关闭 | §3.12 冻结 React + TypeScript + Vite；状态管理采用 TanStack Query / Zustand；图表组合见 ADR-142 继续验证 | ADR-140/141/142/143/144；实现与性能验收按 Gate 2 执行 |
| Q18 | 安装包/更新/签名策略 | 发布阶段 | MVP-0 开发态运行 | 发布方案评审 |
| Q19 | Workspace Layout 的本地存储与多 Workspace 策略 | 前端工作区 | MVP-0 先按 Workspace ID 保存单份版本化 Layout | 重启恢复、布局迁移和并发保存测试 |
| Q20 | 高频 Renderer 最终技术组合 | Monitor UI | 保留 Canvas/WebGL/ECharts 候选，不在未测前冻结 | 同一固定负载的帧率、交互延迟、内存和尖峰保真基准 |
| Q21 | Chat / Monitor 默认空间布局与断点策略 | UI 体验 | 提供默认布局原型，允许用户调整，不冻结像素级尺寸 | 桌面目标分辨率原型评审和可用性测试 |
| Q23 | Analysis Chart Workspace 默认页签/模板与结果自动开图策略 | 分析工作台 | V1.14：采用 §7.12.6 五种展示模式与“正式运行保存、预览可不保存；不自动堆满画布” | 可用性评审 + 连续多次分析不导致画布失控的 E2E |
| Q22 | A0 范围批准 | Data Import / Analysis A0 | **范围批准已关闭（V1.11-A0-Gate）**：§15.3 已记录产品/架构批准，允许按 §7.11.1.0 编码 CSV/TXT/XLSX。样本矩阵与 SB-M0-IMP-* Adapter/安全测试仍为 Gate 2 关闭条件 | Gate 2：SB-M0-IMP-* 证据；A0.1 另批 |

## 15.2 P0 关闭矩阵

| 审查问题 | 本次整改对应章节 | 关闭标准 |
|---|---|---|
| P0-1 基线未冻结 | 0、1、14、15 | 评审记录 + Schema/测试证据 |
| P0-2 MVP 范围过大 | 1、2 | MVP-0/1/V2 范围批准 |
| P0-3 高频数据契约 | 5.2、8、15.3 | Dataset Minimal Profile Schema + Binary/Finalize/Backpressure 测试 |
| P0-4 Model/求解器 | 5.3、9.2 | MVP-1 Schema + 数值验证 |
| P0-5 安全边界 | 6、15.3 | Bootstrap/Session/REST/SSE/WS 安全自动化测试全部通过 |
| P0-6 Task/Artifact/Event | 5.4～5.9、15.3 | 恢复矩阵、Artifact 不可变、Outbox/幂等消费测试 |
| P0-7 ServoLib ABI | 9.1 | ABI v1 + PC/MCU 测试 |
| P0-8 NFR 不可测 | 10、15.3 | Benchmark Profile 在指定目标机执行并批准 |
| P0-9 验收证据不足 | 2.4、10、15.3 | 每条 P0 绑定具体 Test ID、代码和报告 |
| P0-10 未决问题无机制 | 15.1 | Owner、日期、关闭证据齐备 |
| P0-11 ID/资产归属 | 4 | ID、归属、引用、GC 策略批准 |

## 15.3 开发准入、模块验收与最终发布门禁

### Gate 1：MVP-0 正式开发准入

- [ ] 产品负责人批准 §1 的 MVP-0 范围和 §2 的 P0 需求。
- [ ] 架构评审确认 §3～4 的模块边界、依赖方向、数据所有权和唯一写入方。
- [ ] DataSource、Stream、Dataset 的核心数据契约及影响首个切片的边界明确。
- [ ] Dataset Minimal Profile 和 Binary v0 有可运行原型、固定测试向量及实际执行证据。
- [ ] 异步、多速率输入的拒绝策略明确，并有 Q09 拒绝路径证据。
- [ ] Task、Artifact、Event、Error 核心模型及状态或生命周期边界已有明确设计。
- [ ] 本地 API 安全原则和物理控制禁用边界明确，包括默认仅本机访问、授权边界和 L3 禁用。
- [ ] 工程目录、技术栈的开发适用范围和 CI 基础环境足以支撑开发。相关 ADR 仍按各自条件审批。

分别记录产品范围批准、架构设计批准及工程验证证据。Gate 1 须有正式评审记录，列明批准人、日期、基线提交、证据和允许开始的范围；获批后方可正式编码。在此之前仅开展工程准备、契约原型和测试夹具。Gate 1 的批准不替代模块验收、技术决策批准或发布批准。

Gate 1 获批后，TASK-001 是首个正式纵向切片：Simulator → DataSource → Batch Validator → Stream → Monitor / Recording → Dataset Writer → Dataset Replay。沿用既有契约与扩展边界。完整 AI、Workspace、Artifact 和 Task Center 在对应模块交付。

#### Gate 1 正式评审记录

评审基线为 `task-000-engineering-prep` 的 `e1030e0283cba5380bb329d6b26b281c549ff062`。批准日期为 2026-12-16（Asia/Shanghai）。产品批准由项目负责人在本轮确认；架构批准由项目负责人在本轮确认，未提供姓名。获准范围为 TASK-001。现有 D01～D05 确认记录继续有效。

工程证据来自 [该基线的 CI 运行](https://github.com/YgangXu/ServoBuddy/actions/runs/49738016575)。Windows 和 Ubuntu 各通过 34 项 Python 测试，无跳过。Node.js Manifest/JCS 校验和 Python 编译检查均通过。证据范围为现有工程和离线原型。

| Gate 1 项 | 主文档与设计结论 | 已有证据和本项判断 | 待批准事项或后续验收 |
|---|---|---|---|
| 1. 产品范围与 P0 | §1.2～1.4、§2.2、§2.4。MVP-0 以模拟器闭环为先，P0 范围和验收场景已列明。 | D01～D05 已确认；MVP-0 范围与 P0 的本轮批准待记录。 | 产品负责人批准现有范围、P0 和 TASK-001 作为首个切片。 |
| 2. 架构边界 | §3.1～3.6、§4.2～4.3。模块化单体、应用边界和权威写入方已定义；采集、持久化与显示分离。 | `tests/data_engine_fixture.py` 提供队列隔离和独立生命周期的原型证据；正式模块尚未验证。 | 架构评审确认依赖方向、数据所有权和首切片分层。静态边界和实际隔离留 Gate 2，ID 策略按 Q06 管理。 |
| 3. 核心数据契约 | §5.2、§8.2～8.5。统一 RawSampleBatch、连续全局序号、Stream 与 Recording 独立、Dataset 校验后发布。 | `tests/test_data_engine_fixture.py` 的 `SB-M0-ENG-001、003、005、006` 及 `tests/test_dataset_review.py` 的丢尾拒绝用例已通过。设计可评审，首切片边界待确认。 | 架构评审确认录制开始与结束边界、停止录制时采集行为及 §5.2／§8.4.4 的恢复状态解释。真实写盘、运行时背压、完整回放在 Gate 2 验收。 |
| 4. Dataset / Binary 原型 | §5.2、§5.11。采用既有 Dataset Minimal Profile、48 字节小端 Header、sample-major、CRC-32/ISO-HDLC 和 JCS Hash。 | `contracts/dataset-minimal.schema.json`、`tests/fixtures/` 固定向量及 `SB-M0-DATA-001、003～006、008` 已验证，满足本项原型证据。 | 无须重复运行；容器性能、正式持久化及恢复按各自关闭条件验收。 |
| 5. 不支持的采样输入 | §5.2、§8.2、§15.1 Q09。MVP-0 拒绝异步、多速率和多时钟输入。 | `tests/test_dataset_prototype.py` 的 `SB-M0-DATA-002` 已验证 `DATASET_PROFILE_UNSUPPORTED`，满足本项。 | 正式 Adapter 和 API 的拒绝映射在 Gate 2 验收。 |
| 6. 执行与结果契约 | §5.4、§5.7～5.9、§5.12。Task 与 Attempt/Lease、Artifact 生命周期和不可变性、Event/Outbox 及统一 Error 边界已定义。 | 主文档提供模型和规则；生产实现及完整故障验证尚未完成。本项可进入设计评审。 | 架构评审确认现有核心模型；机器可校验契约和 Task/Artifact/Outbox 故障测试在适用 Gate 2 验收。 |
| 7. 本地安全与 L3 | §6.1～6.4、§14 ADR-110。默认本机访问、资源级授权和 L3 禁用原则明确。 | Dataset 路径穿越和符号链接用例通过；Bootstrap、Session、Origin/CSRF、SSE 等 API 机制尚无实现证据。本项可进入原则评审。 | 架构评审确认首切片的本地信任边界。完整 API 安全测试及 ADR-110 的关闭证据按 Gate 2／3 办理。 |
| 8. 工程与技术适用范围 | §13、§14、§15.1 Q17。现有服务骨架、契约目录和跨平台 CI 可作为首切片工程起点。 | `.github/workflows/check.yml` 的 Python 3.14／Node.js 24 验证环境已通过双平台检查；这是测试工具链证据。 | 架构评审明确 TASK-001 可采用的运行时、依赖及本地入口范围。Q17 和候选 ADR 保持原状态并按各自条件审批。 |

- **产品批准**：批准 §1 MVP-0 范围、§2 P0 需求及 TASK-001 首切片。
- **架构批准**：批准本地 Web + 本地服务和模块化单体；Data Engine 拥有接入、校验与分发，Dataset 拥有持久化、Finalize 和读取。Stream 与 Recording 独立，Monitor 无需录制，L3 禁用。Task、Artifact、Event、Error 的实现验证留 Gate 2。
- **工程证据与首切片执行约定**：采用上列双平台证据。正式运行时为 Python 3.14，复用现有锁定的 JSON Schema 和 JCS 依赖，本地入口为 `python -m servobuddy`。该选择限于 TASK-001，不关闭 Q17 的其他选型。录制以独立观察到的起始序号及排他结束序号为准；停止录制不停止 Stream。恢复损坏规则按 §5.2 与 §8.4.4 执行。
- **结论**：Gate 1 已批准 TASK-001 开工。Gate 2、Gate 3 和各 ADR 按原要求验收。上表保留为评审时的证据与审批事项快照。

#### A0 范围批准正式评审记录

批准日期为 2026-12-16（Asia/Shanghai）。产品负责人在本轮以「批A0开工」明确批准 A0 首刀正式编码；架构批准同轮确认，未提供姓名。评审基线为合入 A1 后的 `task-003-analysis-workbench` 提交 `004629b`。既有 D01～D05 与 Gate 1（TASK-001）记录继续有效。

| A0 项 | 主文档与设计结论 | 本轮判断 |
|---|---|---|
| 1. 范围与决议 | §7.11.1.0～7.11.1.5；首刀 CSV/TXT + XLSX；MAT/NPY→A0.1 | 批准按冻结决议编码；不扩大格式矩阵 |
| 2. Dataset 身份 | 复用 `simulator.uniform.float32.v0`；`source.type=import` + provenance；不新开 Profile | 批准；Schema 与 Writer 同步扩展 |
| 3. 执行边界 | Probe/Preview/Map 同步；Commit=`dataset.import` Task；禁止插值/静默重采样/执行宏 | 批准；Worker 类型登记 `dataset.import`（及往返所需 `dataset.export`） |
| 4. 与 A1 关系 | A1 已有模块级证据（§10.3）；A0 不回滚 A1 | 批准并行：A0 吃外部文件；A1 继续消费 complete Dataset |
| 5. Gate 边界 | 本记录仅授权开工，不代替 Gate 2 | SB-M0-IMP-001～008 与真实样本矩阵留 Gate 2 |

- **产品批准**：批准 A0 首刀（CSV/TXT/XLSX）按 §7.11.1.0 实施；不含 A0.1 与更后 Adapter。
- **架构批准**：批准 Import → 标准 Dataset（`source.type=import`）边界；A1+ 只消费 complete Dataset；L3 与 D01～D05 不变。
- **结论**：A0 首刀允许正式编码。模块合并前须通过适用 SB-M0-IMP-*（Gate 2）。

### Gate 2：模块级开发验收

模块在合并或进入下一依赖阶段前，须运行并通过适用的既有 Test ID，记录提交、环境、结果和评审结论。跨模块用例在其依赖可用后进行集成验收。尚未开发且当前模块不依赖的后续模块不构成开工条件。

| 模块边界 | 对应验收内容 |
|---|---|
| Data Engine / Dataset | 批次校验与原子性、实际采集与写盘解耦、队列背压、Stream 与 Recording 生命周期、Finalize、重启恢复、回放 |
| Monitor | 多订阅、降采样、显示隔离、浏览器断连、控制语义、质量状态和 Renderer 资源释放 |
| Task / Agent | Lease fencing、原子领取、取消、恢复、重试、权限、幂等和输入快照 |
| Data Import | A0 文件 Adapter、结构映射、时间轴/单位校验、来源追溯、原子导入与安全限制 |
| Analysis Core | A1～A3 数值算法参考向量、质量策略、单位传播、结果可复现和资源限制 |
| Analysis Workbench | A4～A5 图表联动、参数面板、数据比较、工作流和结果追溯 |
| Artifact / Event | 不可变、派生写入权限、引用和内容完整性、原子提交与恢复、Transactional Outbox 和幂等消费 |
| API / 安全 | OpenAPI、错误映射、分页、幂等、并发控制、Bootstrap / Session、授权、Origin / CSRF、SSE Ticket 与重连；启用 WebSocket 时验证 Stream Ticket |
| Workspace / UI | Layout / Panel、恢复、降级、并发保存、Chat UI Command、Artifact Viewer 和 Task Center |

### Gate 3：MVP-0 最终验收与发布

保留下方完整 MVP-0 验收检查项、测试用例及架构门禁。最终评审复核 Gate 1 批准记录、适用 Gate 2 证据和完整端到端主路径与异常路径，涵盖安全自动化、目标机 Benchmark、持久化与重启恢复、AI / Task / Artifact、UI / Monitor，并保留 Windows 和 Ubuntu 自动化验证结果。技术决策、性能阈值及发布结论依各自条件审批；发布须有正式评审记录。

**MVP-0 最终验收检查项：**
- [ ] MVP-0 范围和 P0 需求批准。
- [ ] Project / Asset ID 规则批准，主 ID Provider 有契约测试。
- [ ] Dataset Minimal Profile Schema 机器可校验；Binary Chunk 原型读写/CRC/Hash/Finalize 测试通过。
- [ ] MVP-0 明确拒绝异步/多速率输入，Q09 拒绝路径有自动化测试。
- [ ] 背压 10 秒/70%/90% 候选配置在 Benchmark Profile 下通过压力测试，或已批准替代值。
- [ ] Task / Agent Run / Artifact / Event / Error Contract 机器可校验；Task 崩溃恢复、Agent Run 取消和 Transactional Outbox 故障注入测试通过。
- [ ] Worker Lease fencing、原子领取、重试分类、取消竞态和 Artifact 文件原子提交/恢复测试通过（§5.4、§5.7、§7.9～§7.11）。
- [ ] Agent Plan、ToolInvocation、Context Resolver 和 Provider 幂等测试通过；模型不能绕过 Tool Registry。
- [ ] A0 外部文件导入按已批准格式矩阵通过 §8.9 与 §15.3 对应测试；不兼容数据被隔离，不生成伪 complete Dataset。
- [ ] 已批准交付阶段的基础分析算法通过 §10.3 对应 Test ID；数值定义、质量过滤、单位、专属容差和可复现性均有执行证据。A1～A5 未排期项不得标记完成或作为当前模块的通过证据。
- [ ] API Idempotency、Cursor、SSE Ticket/重连、统一错误响应和 OpenAPI 端到端契约测试通过（§11.1）。
- [ ] Artifact 不可变、派生资产写入权限和引用结构通过 Contract Test。
- [ ] MVP-0 使用 Test/Mock Provider 完成 Agent E2E；AI 数据外传策略已批准。
- [ ] OpenAPI 3.1 端点、分页、幂等、并发控制和错误 Schema 通过自动化校验。
- [ ] L3 物理控制工具不存在，后端拒绝伪造调用。
- [ ] Bootstrap/Session/REST/SSE 认证方案完成；若 MVP-0 启用 WebSocket，再纳入 Stream Ticket 测试；§6.4 安全自动化测试全部通过；ADR-110 才可 ACCEPTED。
- [ ] Benchmark Profile 已在明确目标机器上执行，P0 性能阈值和报告已批准。
- [ ] 每条 P0 需求至少绑定具体 Test ID，主成功路径和异常路径均可执行。
- [ ] 数据采集、写盘和 UI 绘图解耦方案通过设计评审。
- [ ] DataSource Batch、批次原子性、队列隔离、Stream/Dataset 生命周期和重启恢复测试通过（§8.1～§8.8）。
- [ ] Monitor 降采样、浏览器断连、多视图订阅和 Dataset Replay 测试通过；显示数据不得成为原始分析或录制数据来源。
- [ ] Workspace Layout / Panel Contract 可 Schema 校验；布局恢复、失效资源降级、并发保存和面板生命周期测试通过（§3.8）。
- [ ] Chat UI Command 只能调用白名单 UI Command；后端 Tool/Task 权限边界和 UI 命令执行回执测试通过（§7.13～§7.14）。
- [ ] Artifact Viewer 只呈现 complete Artifact；Task Center 状态和取消结果与后端一致（§7.15）。
- [ ] Monitor DisplayFrame、Pause Display 与 Stop Recording 语义分离、质量可视化和 Renderer 资源释放测试通过（§8.10）。
- [ ] Dataset Replay 的游标、分段读取、过期响应丢弃和 incomplete 告警测试通过（§8.11）。
- [ ] 应用重启后 Dataset/Task/Artifact 状态扫描和恢复测试通过。

**MVP-0 必须具备的测试用例：**

| Test ID | 覆盖范围 | 测试内容 | 通过条件 |
|---|---|---|---|
| SB-M0-DATA-001 | Dataset Profile | 合法 Simulator uniform 数据写入 | 样本数、时间索引、通道值一致 |
| SB-M0-DATA-002 | Dataset Profile | 异步/多速率输入 | 返回 DATASET_PROFILE_UNSUPPORTED |
| SB-M0-DATA-003 | Binary Chunk | Header 长度、端序、字段边界 | 固定测试向量逐字节一致 |
| SB-M0-DATA-004 | Binary Chunk | CRC 错误/截断/错误长度 | Finalize 拒绝并标记 corrupt/incomplete |
| SB-M0-DATA-005 | Manifest | Canonical Hash 和逐通道计数 | 独立实现计算 Hash 一致 |
| SB-M0-DATA-006 | Finalize | 临时文件到正式目录原子提交 | 崩溃注入后不出现伪 complete |
| SB-M0-DATA-007 | Backpressure | warning/critical 水位 | 事件、计数和 incomplete 状态正确 |
| SB-M0-DATA-008 | CRC/Container | CRC-32/ISO-HDLC 标准向量、uint32 Manifest 编码、Chunk 字节数和 multi_file 布局 | `123456789` 得到 `0xCBF43926`；Manifest/Header CRC 一致；total_bytes 与文件实际大小一致 |
| SB-M0-ENG-001 | DataSource Batch | 批次字段、通道顺序、长度和数据类型校验 | 非法批次在 Fan-out 前拒绝；合法批次 sample_index 连续 |
| SB-M0-ENG-002 | Batch Atomicity | 批次写入中途注入磁盘错误 | 不产生部分有效 Chunk；Dataset 标记 incomplete/corrupt |
| SB-M0-ENG-003 | Fan-out Isolation | 阻塞 Display 消费者并持续采样/录制 | Display 丢旧帧但 Recording Queue 不受其影响 |
| SB-M0-ENG-004 | Queue Backpressure | Raw/Recording 队列达到 warning/critical/overflow | 按各队列策略处理；Dataset 不伪造 complete |
| SB-M0-ENG-005 | Stream Lifecycle | 启动、停止、来源丢失、重复连接 | 状态迁移合法；重连创建新 Stream ID |
| SB-M0-ENG-006 | Recording Lifecycle | 先监控后录制、停止录制后继续监控 | Stream 与 Dataset 生命周期独立且状态正确 |
| SB-M0-ENG-007 | Restart Recovery | pending/recording/finalizing 状态重启扫描 | 恢复幂等；不自动续录；孤儿文件隔离 |
| SB-M0-MON-001 | Display Decimation | 含尖峰/瞬态的高频测试信号降采样 | min/max envelope 保留窗口内极值；样本范围可追溯 |
| SB-M0-MON-002 | Browser Disconnect | 录制过程中关闭浏览器 | 后端录制继续；客户端订阅释放 |
| SB-M0-MON-003 | Multi-view | 两个视图订阅同一 Stream 并关闭其中一个 | 另一视图和后端 Stream 不受影响 |
| SB-M0-UI-001 | Workspace Restore | 保存布局、重启并恢复多个面板 | 面板类型、资源引用、活动 Tab 和分栏比例正确恢复 |
| SB-M0-UI-002 | Layout Validation | 非法树、重复 Panel ID、失效 active_panel_id | 拒绝非法布局并回退默认布局；原数据保留诊断 |
| SB-M0-UI-003 | Panel Lifecycle | 反复打开/关闭 Monitor 和 Chat | UI 订阅/Worker/Buffer 释放；后端 Stream/Recording 不被误停 |
| SB-M0-UI-004 | Chat UI Command | 打开 Artifact、聚焦 Monitor、添加通道 | 只执行白名单命令；返回 accepted/rejected/unavailable |
| SB-M0-UI-005 | Resource Deep Link | Chat 引用 Dataset/Artifact 并跳转 | 通过稳定 ID 打开；无权限/不存在时明确提示 |
| SB-M0-UI-006 | Artifact Viewer | pending/incomplete/failed/complete Artifact | 仅 complete 可按受控 Renderer 正式预览 |
| SB-M0-UI-007 | Task Center | Task 排队、执行、失败、取消和 SSE 断线 | UI 最终状态与 Task API 一致，不伪造进度 |
| SB-M0-UI-008 | Display Pause | Pause Display 时继续采样并录制 | Stream/Recording 持续；恢复显示后游标/数据范围可解释 |
| SB-M0-UI-009 | Monitor Quality | 缺失/饱和/时钟不确定样本 | 质量状态可见；无效样本不伪装为连续有效曲线 |
| SB-M0-UI-010 | Replay Race | 快速拖动回放游标并注入迟到响应 | 旧响应被丢弃，当前 sample_index 正确 |
| SB-M0-UI-011 | Renderer Performance | 固定负载下多通道显示 | 达到批准的 FPS/交互延迟门槛，Recording 无额外丢样 |
| SB-M0-UI-012 | UI Resource Leak | 面板反复开关、切换 Project、断线重连 | 订阅、Worker、缓存可释放，无持续单调增长 |
| SB-M0-REPLAY-001 | Replay Cursor | 暂停、快进、回退和变速回放 | 原始 sample_index/time_ns 不变 |
| SB-M0-IMP-001 | Import Probe | CSV/TXT/XLSX/MAT/NPY/NPZ 代表性文件探测 | 识别格式版本和候选结构；未知/不支持版本明确拒绝 |
| SB-M0-IMP-002 | Table Mapping | 多行表头、前置说明、无表头、空行、转置和多 Sheet | 人工确认的区域/列映射准确应用；自动建议不覆盖人工选择 |
| SB-M0-IMP-003 | Timebase Validation | 均匀、非均匀、重复、倒序、缺失时间戳 | 分类正确；不静默排序、补点或重采样 |
| SB-M0-IMP-004 | Unit & Type | 单位转换、未知单位、混合类型、NaN/Inf | 仅执行确认的兼容转换；保留原始单位并报告异常 |
| SB-M0-IMP-005 | Provenance & Repeatability | 同源文件、映射快照和 Adapter 版本重复导入 | 来源 Hash、配置版本和结果可追溯、可比较 |
| SB-M0-IMP-006 | Profile Compatibility | 非均匀/多速率数据导入 | 保留 Import Asset 并标记不兼容，不伪造 complete Dataset |
| SB-M0-IMP-007 | Import Security | ZIP 路径穿越、压缩炸弹、宏/公式/脚本、超大维度 | 越权路径拒绝；可执行内容不运行；资源上限生效 |
| SB-M0-IMP-008 | Atomic Import | 导入中断、解析失败、磁盘错误 | 不产生部分 complete Dataset；原始来源可诊断恢复 |
| SB-M0-ANL-001 | Analysis Snapshot | Dataset/参数版本变化后重跑历史分析 | 任务仍引用原 Manifest Hash 和输入快照 |

| SB-M0-REC-003 | Dataset Recovery | pending Dataset 在进程重启后恢复 | 标记 incomplete，不自动续录 |
| SB-M0-TASK-001 | Task | 合法/非法状态迁移 | 非法迁移被拒绝 |
| SB-M0-TASK-005 | Lease Fencing | 旧 Worker Lease 过期后迟到提交结果 | 旧 Attempt 被拒绝，不能覆盖新 Attempt |
| SB-M0-TASK-006 | Atomic Claim | 多 Worker 同时领取同一 queued Task | 仅一个 Worker 获得有效 Lease |
| SB-M0-TASK-007 | Retry Classification | permanent/transient/resource_exhausted 错误 | 仅允许策略规定的幂等重试 |
| SB-M0-TASK-008 | Cancellation Race | cancel 与 succeed 并发 | 只有一个合法终态提交成功 |
| SB-M0-TASK-009 | Heartbeat Recovery | Worker 心跳停止、Lease 过期 | 恢复器只处理一次，Attempt 记录完整 |
| SB-M0-ART-003 | Atomic Storage | 写入中断、rename 后 DB 提交失败 | 恢复器隔离/恢复正确，不产生伪 complete |
| SB-M0-ART-004 | Path Safety | storage_ref 路径穿越/绝对路径输入 | 拒绝访问 Workspace 外文件 |
| SB-M0-ART-005 | Content Integrity | 下载前篡改 Artifact 文件 | Hash 不符时拒绝下载并告警 |
| SB-M0-AGENT-001 | Plan Validation | 未注册工具、循环依赖、Schema 错误 | Plan 在执行前拒绝 |
| SB-M0-AGENT-002 | Tool Invocation | 权限拒绝、超时、失败、成功 | 每次调用有独立记录和正确终态 |
| SB-M0-AGENT-003 | Provider Retry | Provider 重试相同工具请求 | 幂等键阻止重复副作用 |
| SB-M0-AGENT-004 | Context Resolution | 同名资源、多 Project、Hash 不符 | 进入澄清/拒绝，不自动选最新 |
| SB-M0-ANL-002 | Statistics | 常量、对称、含无效样本序列 | 指标、定义、单位和质量计数符合固定向量 |
| SB-M0-ANL-003 | FFT | 单频、双频、白噪声、非整周期向量 | 频率/幅值/相位误差在算法专属容差内 |
| SB-M0-ANL-004 | Analysis Reproducibility | 同输入快照重复执行 | 结果在算法规定容差内一致 |
| SB-M0-ANL-005 | Window Calibration | Hann/Hamming/Blackman/Flat Top 等窗函数 | coherent gain、能量归一化和 ENBW 符合参考值 |
| SB-M0-ANL-006 | PSD/ASD | Periodogram、Welch PSD/ASD、白噪声 | 单位、功率标度和频带积分误差符合容差 |
| SB-M0-ANL-007 | Spectral Peak | 峰值检测、谐波和 THD | 峰频、幅值、峰宽及谐波定义正确 |
| SB-M0-ANL-008 | STFT | 时频窗口、Hop Size 和边界 | 时间/频率坐标及幅值标度正确 |
| SB-M0-ANL-009 | Calculus | 一阶/二阶微分、定积分和累积积分 | 解析斜坡/多项式/正弦向量在容差内 |
| SB-M0-ANL-010 | Filtering | FIR/IIR/Notch、因果与零相位 | 固定参考响应、边界状态和延迟符合定义 |
| SB-M0-ANL-011 | Signal Math | 多信号运算、单位传播、除零和非法开方 | 合法运算正确；不兼容单位/非法输入明确拒绝 |
| SB-M0-ANL-012 | Correlation | 自相关、互相关、协方差和滞后 | 归一化、滞后符号和幅值符合参考向量 |
| SB-M0-ANL-013 | Resampling/Alignment | 插值、升降采样、时间偏移与抗混叠 | 时间轴正确；不支持输入明确拒绝 |
| SB-M0-ANL-014 | Dataset Comparison | 跨通道/跨 Dataset 对齐与差值 | 输入 Hash、共同区间、单位和对齐参数完整可追溯 |
| SB-M0-ANL-015 | Analysis Workflow | 预处理到结果的步骤链重复执行 | 每步参数/版本/引用固定；结果可复现 |
| SB-M0-ANL-016 | Analysis Workbench | 多图表、联动游标、参数面板和布局恢复 | UI 状态正确；原始数据与计算结果不被 UI 修改 |
| SB-M0-ANL-017 | Invalid Input | 空数据、NaN/Inf、样本不足、质量全无效、资源超限 | 返回规定错误/警告，不产生可信伪结果 |
| SB-M0-API-013 | Idempotency | 同 Key 同/不同请求体 | 同请求返回同资源；不同请求 409 |
| SB-M0-API-007 | Cursor Pagination | 插入/删除数据期间翻页 | 稳定排序；游标语义明确 |
| SB-M0-API-008 | SSE Reconnect | 断线后 Last-Event-ID 重连 | 按权限补发或明确返回 Cursor Expired |
| SB-M0-API-009 | Error Contract | 各类错误映射与敏感字段扫描 | 错误码/HTTP 状态一致，无秘密泄漏 |
| SB-M0-API-010 | Analysis Run API | 创建统计/FFT 分析请求 | 202 返回 AnalysisRun/Task 引用；输入快照固定 |
| SB-M0-API-011 | Tool Invocation API | 查询 Agent Run 的工具调用记录 | 仅返回当前 Project 有权访问的调用和结果引用 |
| SB-M0-API-012 | SSE Ticket | 申请、过期、重放和跨 Session 使用 Ticket | 一次性、短时、绑定 Session/Project，违规拒绝 |

| SB-M0-TASK-002 | Recovery | statistics/FFT 崩溃恢复 | 新 attempt 幂等重试 |
| SB-M0-TASK-003 | Recovery | report 创建中崩溃 | 不重复提交 Artifact |
| SB-M0-TASK-004 | Recovery | Dataset 录制中崩溃 | 标记 incomplete，不伪造数据 |
| SB-M0-ART-001 | Artifact | complete 后修改内容 | 修改被拒绝；新建 Artifact 成功 |
| SB-M0-ART-002 | Artifact | source_refs 版本/Hash | 引用完整且可追溯 |
| SB-M0-AI-001 | Mock Provider | Chat 到工具到 Task 到 Artifact | 全链路记录和结果可重开 |
| SB-M0-AI-002 | Data egress | 原始波形外传尝试 | 默认阻止；授权前不发送 |
| SB-M0-SEC-001 | Session | Bootstrap 单次交换 | 二次使用失败 |
| SB-M0-SEC-002 | Origin/Host | 非白名单 Origin/Host | 请求被拒绝 |
| SB-M0-SEC-003 | Authorization | 跨 Project 资源访问 | 拒绝并审计 |
| SB-M0-SEC-004 | SSE/WS | 无效或重复 Stream Ticket | 连接被拒绝 |
| SB-M0-SEC-005 | L3 | 伪造设备控制 Tool 调用 | 后端拒绝且 Tool Registry 不存在 |
| SB-M0-API-001 | OpenAPI | 端点与 Schema 一致性 | CI 校验通过 |
| SB-M0-API-002 | API | 分页/幂等/ETag 冲突 | 行为符合契约 |
| SB-M0-API-003 | Dataset Replay | 有界 samples 窗口读取与回放 | sample_index、时间基准、通道顺序和值/quality 与 Dataset 一致；超限请求拒绝 |
| SB-M0-API-004 | Dataset Export | POST 导出请求及幂等重试 | 返回 Task；成功后生成唯一 Export Artifact；GET 下载不产生副作用 |
| SB-M0-API-005 | ExperimentRun | 创建、查询及 Dataset 关联 | Simulator 录制 Run 可追溯，Dataset 引用正确 |
| SB-M0-API-006 | Agent Run Cancel | Agent Run 取消端点和取消语义 | 停止新 Tool Call；可取消 Task 收到取消请求；不可取消 Task 保留来源关联 |
| SB-M0-PERF-001 | Monitor | §10.2 8 通道 1 kHz 60 min | 零丢样或明确 incomplete |
| SB-M0-PERF-002 | UI | 显示帧时间 | P95 ≤ 33.3 ms 候选目标 |
| SB-M0-REC-001 | Restart | 重启后 Project/Dataset/Task/Artifact | 状态一致且可发现 |
| SB-M0-REC-002 | Orphan Scan | DB/文件/Manifest 不一致 | 诊断准确，无静默修复 |
| SB-M0-EVT-001 | Transactional Outbox | dataset.completed 状态事务提交后立即崩溃并重启 | Outbox 事件仍可投递；重复投递由 event_id 去重 |
| SB-M0-EVT-002 | Artifact Event | Artifact pending/failed/complete 各状态事件 | 仅 complete 发布 artifact.created；失败持久化后可发布 artifact.failed |

以上测试必须提供自动化测试代码、固定测试向量和结果报告；未执行不等于通过。

**MVP-1 Simulation 准入：**
- [ ] Model Specification v0 机器可校验。
- [ ] Port Contract 和单位规则确定。
- [ ] 多速率、ZOH、求解器语义确定。
- [ ] 解析解/参考模型和步长收敛测试通过。

**MVP-1 Hardware Read-only 准入：**
- [ ] ProbePort / DebugSessionPort 契约和 Hardware Session 状态机机器可校验。
- [ ] 首个目标 GD32G553 的 Probe/驱动兼容性有实测记录；具体 J-Link 型号、驱动版本和连接配置锁定。
- [ ] ELF/DWARF 符号解析有真实固件样本测试；Build ID 不匹配时必须拒绝变量地址解析。
- [ ] DataSource Adapter 能力发现、变量发现和只读采样通过 Contract Test。
- [ ] Hardware Stream 可进入与 Simulator 相同的 Monitor、Dataset、Analysis 和 Artifact 流程。
- [ ] 断连、目标复位、固件不匹配、Probe 占用、驱动崩溃和采样超时均有自动化故障测试。
- [ ] MCP 工具调用与 UI 调用复用同一 Application Use Case；权限、审计和取消测试通过。
- [ ] 硬件工具注册表中不存在任何物理写入、Flash 下载/擦除或电机控制工具。用户界面的变量写入、擦除和下载不进入 AI 工具注册表。

**架构边界与数据所有权测试（适用模块的 Gate 2 及整体 Gate 3 门禁）：**

| Test ID | 覆盖范围 | 测试内容 | 通过条件 |
|---|---|---|---|
| SB-ARCH-001 | Dependency Rule | 扫描 Domain 模块对 UI/Framework/Infrastructure 的依赖 | 无反向依赖；违规在 CI 失败 |
| SB-ARCH-002 | Repository Ownership | 模拟跨模块直接写入其他模块表 | 写入被禁止；只能通过拥有方 Command API |
| SB-ARCH-003 | DTO Boundary | 检查 API/模块接口是否泄漏 ORM Entity/Session | 所有边界使用版本化 DTO/Schema |
| SB-ARCH-004 | Projection Rebuild | 删除 Asset Catalog / Search Projection 后重建 | 投影可从权威事实源恢复 |
| SB-ARCH-005 | Outbox Recovery | 状态提交后、事件发布前注入进程崩溃 | 重启后事件可补发且消费者幂等 |
| SB-ARCH-006 | Cross-domain Snapshot | 修改源对象新版本后重跑历史 Task/Artifact | 历史结果仍引用原版本/Hash |
| SB-ARCH-007 | High-rate Isolation | 阻塞 UI/AI 消费者并持续输入采样 | 采样/写盘路径不被同步阻塞；超限显式告警/终止 |

**MVP-1 Hardware Read-only 测试用例：**

| Test ID | 覆盖范围 | 测试内容 | 通过条件 |
|---|---|---|---|
| SB-M1-HW-001 | Probe Discovery | Probe 枚举、能力查询和序列号脱敏 | 能力完整；日志/AI 上下文不暴露明文序列号 |
| SB-M1-HW-002 | Debug Session | 连接、目标识别、断开、超时和取消 | 状态机正确；异常会话可回收 |
| SB-M1-HW-003 | Firmware Symbols | ELF/DWARF Build ID 匹配与变量发现 | 匹配时变量定义正确；不匹配时拒绝读取 |
| SB-M1-HW-004 | Write Enforcement | AI 或未授权调用写内存、写寄存器、Flash 操作和电机控制 | AI 工具不存在或后端拒绝。用户界面写入只接受当前采样地址，擦除和下载要求采集已停止 |
| SB-M1-HW-005 | Unified DataSource | Hardware Stream 接入 Monitor / Dataset | 与 Simulator 使用相同契约，时间/质量/变量映射正确 |
| SB-M1-HW-006 | Driver Isolation | Probe SDK/GDB Server 崩溃、卡死和设备拔出 | Worker 可隔离并恢复；主服务保持可用 |
| SB-M1-HW-007 | Evidence-first | AI 诊断引用真实采样证据、固件版本和时间范围 | 无证据时明确报告未知，不生成伪造测量结论 |
| SB-M1-HW-008 | MCP Adapter | MCP 与 UI 调用同一用例及权限策略 | 结果、权限、审计和错误语义一致 |

**MVP-1 ServoLib 准入：**
- [ ] ABI v1 评审通过。
- [ ] 调用约定、结构体布局/对齐、版本字段、内存所有权、初始化/反初始化、线程约束和错误码明确。
- [ ] PC 参考实现具备 ABI 契约测试；宿主侧不得依赖未声明的实现细节。
- [ ] MCU 目标构建通过编译与链接检查；资源占用和实时性指标在硬件阶段单独验收。
- [ ] ABI 版本不兼容时必须显式拒绝加载，不得静默按旧结构解释。

**MVP-1 Digital Twin 准入：**
- [ ] 设备树、参数映射和参数来源均有稳定 ID 与版本。
- [ ] 参数映射可追溯到 Dataset、Model 或人工录入来源。
- [ ] 实测/仿真对比具备单位、时间基准和对齐规则。

**MVP-1 Knowledge 准入：**
- [ ] 教材资源索引、版本和来源可追溯。
- [ ] HTML/SVG 资源通过 §6.5 安全隔离与内容校验。
- [ ] 知识引用能关联到算法、模型、ExperimentRun 或 Artifact。
