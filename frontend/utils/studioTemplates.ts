/**
 * Wave 7 / Wave 12 科研架构图与数学公式实时工坊（/studio）内置模板、符号库与纯函数工具集。
 * 零外部重依赖（不引入 mermaid/katex），可在浏览器与 Vitest / Node 环境中直接复用。
 */
import { buildCodeLabUrl } from './codeSandboxWorker';

export type StudioMode = 'mermaid' | 'formula';
export type CanvasBackdrop = 'grid' | 'light' | 'dark';

export type MermaidCategory =
  | 'architecture'
  | 'rl'
  | 'serving'
  | 'training'
  | 'agent'
  | 'embodied'
  | 'systems';

export interface MermaidTemplate {
  id: string;
  title: string;
  subtitle: string;
  category: MermaidCategory;
  diagramType: 'flowchart' | 'sequenceDiagram' | 'stateDiagram-v2';
  tags: string[];
  description: string;
  code: string;
  poroPrompt: string;
}

export type FormulaCategory = 'rl' | 'optimization' | 'attention' | 'retrieval' | 'serving';

export interface FormulaPreset {
  id: string;
  title: string;
  subtitle: string;
  category: FormulaCategory;
  tags: string[];
  intuition: string;
  latex: string;
  poroPrompt: string;
  /** 关键张量维度速查标签 */
  tensorShapes: string[];
  /** 带精确 Tensor Shape 注释（如 # [B, H, L, D]）的极简 PyTorch 参考实现 */
  pytorchCode: string;
  /** 零第三方依赖、可直接送入 /lab Pyodide 沙箱运行的纯 Python 数值验证脚本 */
  labPythonCode: string;
}

export type FormulaSnippetGroup = 'calculus' | 'rl' | 'matrix' | 'structure';

export interface FormulaSnippet {
  id: string;
  label: string;
  hint: string;
  latex: string;
  group: FormulaSnippetGroup;
}

export const MERMAID_CATEGORY_META: Record<
  MermaidCategory,
  { label: string; badgeClass: string }
> = {
  architecture: {
    label: '模型架构',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  rl: {
    label: '强化学习',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/25',
  },
  agent: {
    label: 'Agent 与检索',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  serving: {
    label: '推理服务',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
  training: {
    label: '训练优化',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  },
  embodied: {
    label: '具身智能',
    badgeClass:
      'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/25',
  },
  systems: {
    label: '工程系统',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

export const FORMULA_CATEGORY_META: Record<
  FormulaCategory,
  { label: string; badgeClass: string }
> = {
  rl: {
    label: '强化学习',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/25',
  },
  optimization: {
    label: '优化器与矩阵',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  },
  attention: {
    label: '注意力与架构',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  retrieval: {
    label: '信息检索',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  serving: {
    label: '推理加速',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
};

export const FORMULA_SNIPPET_GROUPS: Array<{ id: FormulaSnippetGroup; label: string }> = [
  { id: 'calculus', label: '梯度与微积分' },
  { id: 'rl', label: '强化学习 / 概率' },
  { id: 'matrix', label: '矩阵与范数' },
  { id: 'structure', label: '多行与分段结构' },
];

/**
 * 12 套 2026 AI 系统工程精品 Mermaid 架构模板（3×4 对称满格矩阵）
 * 所有含括号/特殊字符的标签均采用双引号包裹，保证 Mermaid v10 零语法错误渲染。
 */
export const MERMAID_TEMPLATES: MermaidTemplate[] = [
  {
    id: 'mla-kv-compression',
    title: 'DeepSeek MLA 低秩键值压缩',
    subtitle: 'Multi-Head Latent Attention 数据流与矩阵吸收',
    category: 'architecture',
    diagramType: 'flowchart',
    tags: ['MLA', 'KV-Cache', 'RoPE', 'Transformer'],
    description:
      '展示隐藏状态如何下投影到共享低秩潜向量 c_KV，并通过解耦 RoPE 与推理期权重吸收将 KV-Cache 压缩 93%。',
    code: `flowchart LR
  H["隐藏状态 h_t (d_model)"] --> WDKV["下投影 W_DKV"]
  H --> WDQ["低秩查询 W_DQ"]
  H --> WKR["解耦位置投影 W_KR + RoPE"]

  subgraph KV_Cache["常驻 HBM 缓存 (压缩 >93%)"]
    CKV["潜向量 c_KV (d_c = 512)"]
    KROPE["共享位置键 k_R (d_R = 64)"]
  end

  WDKV --> CKV
  WKR --> KROPE
  WDQ --> CQ["查询潜向量 c_Q"]
  CQ --> WUQ["升投影 W_UQ (可吸收 W_UK^T)"]
  CQ --> WQR["查询位置分支 W_QR + RoPE"]

  CKV --> ABSORB["矩阵吸收 W_UQ · W_UK^T"]
  WUQ --> ABSORB
  WQR --> ATTN["缩放点积注意力 Score"]
  KROPE --> ATTN
  ABSORB --> ATTN
  CKV --> WUV["值升投影 W_UV (可吸收进 W_O)"]
  ATTN --> OUT["注意力输出 o_t → W_O"]
  WUV --> OUT`,
    poroPrompt:
      '请基于 DeepSeek MLA 低秩键值压缩架构，解释推理阶段 W_UK 如何吸收到 W_UQ、W_UV 如何吸收到 W_O，以及为何必须做 Decoupled RoPE。',
  },
  {
    id: 'grpo-rl-loop',
    title: 'GRPO 组采样无 Critic 强化学习',
    subtitle: 'Group Relative Policy Optimization 训练闭环',
    category: 'rl',
    diagramType: 'flowchart',
    tags: ['GRPO', 'RLVR', 'Post-Training', 'KL'],
    description:
      '省去与策略等大的 Value Critic 网络，对同一 Prompt 采样 G 条轨迹，以组内相对奖励标准化作为优势函数更新策略。',
    code: `flowchart TD
  P["输入 Prompt q (数学 / 代码 / 推理题)"] --> OLD["旧策略 π_old 组采样 G 条轨迹"]
  OLD --> O1["轨迹 o_1"]
  OLD --> O2["轨迹 o_2"]
  OLD --> OG["轨迹 o_G"]

  O1 --> VER["规则验证器 / Reward Model"]
  O2 --> VER
  OG --> VER

  VER --> NORM["组内 Z-Score 优势估计 A_i = (r_i - mean) / std"]
  NORM --> CLIP["重要性比率裁剪 Clip(r_t, 1-ε, 1+ε) · A_i"]

  REF["冻结参考策略 π_ref"] --> KL["非偏 KL 惩罚 β · D_KL(π_θ || π_ref)"]
  CUR["当前策略 π_θ"] --> CLIP
  CUR --> KL

  CLIP --> LOSS["GRPO 总目标最大化"]
  KL --> LOSS
  LOSS --> UPD["反向传播更新 θ → 周期同步 π_old"]
  UPD -.-> OLD`,
    poroPrompt:
      '请对比 GRPO 与 PPO 在显存占用、优势估计方差和 Entropy Collapse 风险上的工程差异，并给出超参调优建议。',
  },
  {
    id: 'sag2-readonly-sandbox',
    title: 'Agentic-SAG2 四层物理只读沙箱',
    subtitle: '零向量超图多跳检索 + 物理隔离容器架构',
    category: 'agent',
    diagramType: 'flowchart',
    tags: ['SAG2', 'Sandbox', 'FTS5', 'Security'],
    description:
      '还原博客生产级 AI 问答安全拓扑：主容器经跨进程锁增量同步脱敏语料，独立只读沙箱以 --read-only + :ro 挂载完成超图多跳检索。',
    code: `flowchart TD
  USER["用户 / 管理员提问"] --> MAIN["qianxi-blog 主容器 (FastAPI :7860)"]
  MAIN -->|"X-Sandbox-Token 内网转发"| SBX

  subgraph SANDBOX["Layer 1-4 物理只读沙箱 qianxi-agent-sandbox"]
    SBX["Claude Agent SDK (:7865)"]
    GUARD["strict_readonly_guard 禁写拦截"]
    MCP["4 只读 MCP 工具 (FTS5 + 超图展开)"]
    SBX --> GUARD --> MCP
  end

  subgraph CORPUS["脱敏语料卷 /workspace/corpus (:ro)"]
    DB["sag2_corpus.db (DELETE 模式, ?mode=ro)"]
    DOCS["docs/*.md + analytics_snapshot.json"]
  end

  MCP -->|"只读多跳 BM25 + 实体邻接"| DB
  MCP -->|"精读原文片段"| DOCS

  MAIN -->|"flock 跨进程锁增量同步"| DB
  SBX -->|"仅走受控内网代理"| WEB["/internal/web-search & fetch"]
  SBX -->|"SSE 推理流"| GW["magpie 统一网关 (group/blog-main)"]`,
    poroPrompt:
      '请从纵深防御视角分析 Agentic-SAG2 四层物理只读沙箱的设计亮点，以及为何 sag2_corpus.db 必须关闭 WAL 采用 DELETE 模式。',
  },
  {
    id: 'pd-disagg-chunked-prefill',
    title: 'PD 分离 + Chunked Prefill 推理拓扑',
    subtitle: 'Prefill / Decode 解耦与 KV-Cache RDMA 迁移',
    category: 'serving',
    diagramType: 'flowchart',
    tags: ['PD分离', 'Chunked Prefill', 'vLLM', 'KV迁移'],
    description:
      '将算力密集的 Prefill 阶段与带宽密集的 Decode 阶段拆至独立 GPU 池，消除长输入造成的 Decode 尾延迟毛刺。',
    code: `flowchart LR
  REQ["高并发用户请求 (长上下文 + 并发流)"] --> ROUTER["KV 感知路由层 (Prefix Cache 命中)"]

  subgraph PREFILL_POOL["Prefill 计算池 (Compute-Bound)"]
    CP["Chunked Prefill 切片调度 (512~2048 tok)"]
    P1["Prefill Worker #1 (TP=4)"]
    P2["Prefill Worker #2 (TP=4)"]
    CP --> P1
    CP --> P2
  end

  ROUTER --> CP

  subgraph KV_FABRIC["高速互联层 (NVLink / RDMA / Mooncake)"]
    XFER["异步 Layer-wise KV-Cache 传输"]
  end

  P1 --> XFER
  P2 --> XFER

  subgraph DECODE_POOL["Decode 解码池 (Memory-Bandwidth-Bound)"]
    D1["Decode Worker #1 (大 Batch 连续批处理)"]
    D2["Decode Worker #2 (Speculative Draft)"]
  end

  XFER --> D1
  XFER --> D2
  D1 --> SSE["低抖动 TPOT Token 流式返回"]
  D2 --> SSE`,
    poroPrompt:
      '请帮我分析 PD 分离集群在 TTFT 与 TPOT SLO 约束下，Prefill 与 Decode 实例配比及 KV 传输带宽瓶颈如何测算。',
  },
  {
    id: 'muon-ns-pipeline',
    title: 'Muon Newton-Schulz 正交化训练管线',
    subtitle: '2D 权重矩阵谱归一化 + 混合优化器参数路由',
    category: 'training',
    diagramType: 'flowchart',
    tags: ['Muon', 'Newton-Schulz', 'BF16', 'Optimizer'],
    description:
      '按参数维度分流：2D 隐藏层权重经 Nesterov 动量与 5 步五次多项式 Newton-Schulz 正交化更新；Embedding/Norm 留给 AdamW。',
    code: `flowchart LR
  G["反向传播梯度 G_t"] --> SPLIT{"按参数张量形态分流"}

  SPLIT -->|"2D 隐藏层矩阵 (Attn / MLP)"| MOM["Nesterov 动量累积 B_t = μB + G_t"]
  SPLIT -->|"1D Bias / RMSNorm / Embedding / LM Head"| ADAM["AdamW (一阶/二阶自适应矩)"]

  MOM --> NORM["Frobenius 归一化 X_0 = B_t / (||B_t||_F + ε)"]
  NORM --> NS["5 步 BF16 五次多项式 Newton-Schulz"]
  NS --> SCALE["维度缩放 √(max(1, m/n)) + Decoupled WD"]
  SCALE --> UPD1["正交方向权重更新 W ← W - η·O_t"]
  ADAM --> UPD2["标量/词表权重更新"]

  UPD1 --> CKPT["显存较 AdamW 降低近 50% (无二阶矩 v_t)"]
  UPD2 --> CKPT`,
    poroPrompt:
      '请解释 Muon 优化器为什么对 2D 权重做 Newton-Schulz 近似极分解能显著加速收敛，以及为什么 Embedding 和输出头通常仍保留 AdamW。',
  },
  {
    id: 'vla-control-sequence',
    title: 'VLA 视觉-语言-动作双频控制时序',
    subtitle: 'System 2 语义规划 × System 1 高频动作块执行',
    category: 'embodied',
    diagramType: 'sequenceDiagram',
    tags: ['VLA', 'Flow Matching', 'Action Chunk', 'Robotics'],
    description:
      '展示具身智能经典双频架构：多模态 VLM 以 5Hz 产出语义潜表示，Flow Matching 动作头以 50Hz 输出平滑轨迹块供底层伺服执行。',
    code: `sequenceDiagram
  autonumber
  participant Cam as 多视角相机 / 腕部 RGB
  participant VLM as System 2 (VLM 语义骨干 5Hz)
  participant Policy as System 1 (Flow Matching 动作头 50Hz)
  participant Ctrl as 底层阻抗伺服控制器 (500Hz)

  Cam->>VLM: 图像帧 I_t + 任务指令 "把红杯放到托盘"
  VLM->>VLM: 视觉 Token 融合 + KV-Cache 增量推理
  VLM-->>Policy: 异步发布语义条件特征 z_lang & 空间潜码

  loop 高频动作块生成 (每 20ms)
    Cam->>Policy: 实时本体状态 q_t (关节角/夹爪力)
    Policy->>Policy: 4~10 步 ODE 去噪采样 Action Chunk (H=16)
    Policy->>Ctrl: 下发时间加权融合目标轨迹 q_ref(t..t+H)
    Ctrl->>Ctrl: PD 阻抗插值 + 安全力矩限幅
  end`,
    poroPrompt:
      '请分析 VLA 双频控制架构中 Action Chunking 的窗口长度 H 与异步延迟补偿（Temporal Ensembling）的工程权衡。',
  },
  {
    id: 'zero-memory-sharding',
    title: '分布式 ZeRO-1 / 2 / 3 显存切分对比',
    subtitle: '多卡训练状态切分与通信开销演进',
    category: 'training',
    diagramType: 'flowchart',
    tags: ['ZeRO', 'FSDP', 'Distributed', 'AllGather'],
    description:
      '直观对比标准 DDP 与 ZeRO Stage 1/2/3 对优化器状态、梯度和模型参数的分片边界以及对应的 AllGather / ReduceScatter 通信。',
    code: `flowchart TD
  MODEL["模型总状态 (FP16 参数 2Ψ + 梯度 2Ψ + Adam FP32 状态 12Ψ = 16Ψ)"]

  MODEL --> DDP["标准 DDP (每卡 16Ψ)"]
  MODEL --> Z1["ZeRO-1 (切分优化器状态: 4Ψ + 12Ψ/N)"]
  MODEL --> Z2["ZeRO-2 (切分优化器+梯度: 2Ψ + 14Ψ/N)"]
  MODEL --> Z3["ZeRO-3 / FSDP (全状态切分: 16Ψ/N)"]

  DDP --> C0["通信: 仅反向 AllReduce (2Ψ)"]
  Z1 --> C1["通信: 反向 ReduceScatter + 更新后 AllGather (2Ψ)"]
  Z2 --> C2["通信: 逐层 ReduceScatter + AllGather (2Ψ, 零额外带宽)"]
  Z3 --> C3["通信: 前向 AllGather + 反向 AllGather/ReduceScatter (3Ψ)"]

  C2 --> REC1["中等模型主力档: 显存省 4~8x 且吞吐无损"]
  C3 --> REC2["百亿+ 参数主力档: 配合 Prefetch + Activation Checkpointing"]`,
    poroPrompt:
      '请以 7B/70B 模型 BF16 混合精度训练为例，定量对比 ZeRO-2、ZeRO-3 与 Tensor Parallelism 在显存和 NCCL 通信量上的差异。',
  },
  {
    id: 'speculative-decoding',
    title: 'Speculative Decoding 投机采样时序',
    subtitle: '小模型起草 + 目标模型单次并行验证（无损加速）',
    category: 'serving',
    diagramType: 'sequenceDiagram',
    tags: ['Speculative Decoding', 'EAGLE', 'Lossless', 'Decode'],
    description:
      '利用 Decode 阶段算力富余特性，让轻量 Draft 模型连猜 K 个 Token，再由 Target 大模型单次前向并行校验并严格保持原分布无损。',
    code: `sequenceDiagram
  autonumber
  participant Client as 请求上下文 Prefix
  participant Draft as 轻量草稿模型 / EAGLE Head
  participant Target as 目标大模型 (70B+)

  Client->>Draft: 当前已确认前缀 x_{1..t}
  loop 串行快速起草 K=5 步
    Draft->>Draft: 自回归采样候选 y_1..y_K 与概率 q(y_i)
  end
  Draft->>Target: 打包提交 [x_t, y_1, y_2, ..., y_K] (Batch 维度并行)
  Target->>Target: 单次前向同时计算 K+1 个位置分布 p(·)
  Target->>Target: 逐位拒绝采样: 接受概率 min(1, p(y_i)/q(y_i))
  alt 全部 K 个候选均被接受
    Target-->>Client: 一次性产出 K+1 个无损 Token
  else 第 m 个候选被拒绝
    Target-->>Client: 保留前 m-1 个 + 从残差分布 norm(max(0, p-q)) 重采样 1 个
  end`,
    poroPrompt:
      '请推导投机采样拒绝重采样步骤为何能数学严格保证输出分布与原始目标模型完全一致，并分析草稿长度 K 的最优选择。',
  },
  {
    id: 'async-pipeline-fsm',
    title: '异步 Agentic 写稿与审稿状态机',
    subtitle: '队列抢占 → 并发写节 → 审稿闭环 → 待精修池',
    category: 'systems',
    diagramType: 'stateDiagram-v2',
    tags: ['StateMachine', 'LangGraph', 'Pipeline', 'Async'],
    description:
      '刻画高可靠异步任务编排：覆盖冷启动僵尸任务回收、Gate 0 价值闸门、局部修订回环与 75-84 分降级进入待精修池。',
    code: `stateDiagram-v2
  [*] --> Pending: 每日配额入队 (CST 槽位)
  Pending --> Running: Worker 原子抢占 (_now_bj)
  Running --> Gate0: 价值复核与近5天去重 (<0.75)
  Gate0 --> Rejected: 重复或低价值拦截
  Gate0 --> Drafting: 多叙事蓝图 + 并发写节 + 双擎联网
  Drafting --> StructureGate: 4层参考消毒 + 配图注入 + Mermaid校验
  StructureGate --> Drafting: 结构不达标退回重写
  StructureGate --> Reviewing: 审稿模型多维打分 (满分100)
  Reviewing --> Published: 评分 >= 85 直接发布 + SAG2 增量索引
  Reviewing --> Drafting: 评分 < 85 且轮次 < 3 局部修订
  Reviewing --> PolishPending: 满 3 轮评分 75..84 转入待精修池
  Reviewing --> Failed: 满 3 轮评分 < 75 拦截熔断
  Published --> [*]
  PolishPending --> [*]
  Rejected --> [*]
  Failed --> [*]`,
    poroPrompt:
      '请审视这个异步 Agentic 写稿状态机，指出在多 Worker 并发抢占、进程崩溃恢复与幂等发布上还应补充哪些守卫。',
  },
  {
    id: 'flash-attention-tiling',
    title: 'FlashAttention SRAM 分块访存流',
    subtitle: 'IO-Aware Tiling + Online-Softmax 零中间矩阵落盘',
    category: 'architecture',
    diagramType: 'flowchart',
    tags: ['FlashAttention', 'SRAM', 'HBM', 'Online-Softmax'],
    description:
      '揭示 GPU 访存层级优化核心：按块把 Q/K/V 从慢速 HBM 搬入片上 SRAM，在寄存器内用 Online-Softmax 迭代归约，彻底消除 O(N^2) HBM 读写。',
    code: `flowchart LR
  subgraph HBM["片外显存 HBM (~2~3 TB/s, 容量大但慢)"]
    Q["Query 矩阵 Q (N×d)"]
    KV["Key / Value 矩阵 K, V (N×d)"]
    OUT_HBM["最终输出 O (N×d) + logsumexp L"]
  end

  subgraph SRAM["片上高速缓存 SRAM (~19 TB/s, 每 SM 约 192KB)"]
    TILE_Q["分块加载 Q_i (B_r × d)"]
    TILE_KV["外循环逐块加载 K_j, V_j (B_c × d)"]
    SCORE["片上计算 S_ij = Q_i · K_j^T / √d"]
    ONLINE["Online-Softmax 更新 (m_i, l_i, O_i)"]
  end

  Q -->|"仅读 1 次"| TILE_Q
  KV -->|"按块流式加载"| TILE_KV
  TILE_Q --> SCORE
  TILE_KV --> SCORE
  SCORE -->|"不写回 HBM! 省去 O(N^2) IO"| ONLINE
  TILE_KV --> ONLINE
  ONLINE -->|"块归约完成后写回 1 次"| OUT_HBM`,
    poroPrompt:
      '请结合 Roofline 模型定量说明 FlashAttention 如何把标准 Attention 从 Memory-Bound 推向 Compute-Bound，以及反向传播重计算的开销。',
  },
  {
    id: 'deepseek-aux-free-moe',
    title: 'DeepSeek 无辅助损失动态偏置 MoE',
    subtitle: 'Auxiliary-Loss-Free Load Balancing 专家路由架构',
    category: 'architecture',
    diagramType: 'flowchart',
    tags: ['MoE', 'DeepSeek-V3', 'Aux-Loss-Free', 'Routing'],
    description:
      '展示 DeepSeek-V3 如何拆分共享专家与细粒度路由专家，用带外动态偏置 b_i 替代传统负载均衡辅助损失，实现路由均衡且不干扰主任务梯度。',
    code: `flowchart LR
  H["输入隐状态 h_t (B, L, d_model)"] --> SE["共享专家 Shared Experts (常驻激活 N_s=1)"]
  H --> GATE["路由器亲和度 s_i = sigmoid(h_t · e_i)"]

  BIAS["无梯度动态偏置 b_i (仅用于路由选择)"] --> ADD["加偏置选 Top-K: TopK(s_i + b_i, K=8)"]
  GATE --> ADD
  ADD -->|"选中专家索引集合 E_K"| RE["细粒度路由专家组 (N_r=256, 激活 8)"]
  GATE -->|"原始无偏权重 g_i = s_i / sum(s_j)"| WEIGHT["无偏加权聚合 Σ g_i · FFN_i(h_t)"]
  RE --> WEIGHT

  SE --> FUSE["残差融合 h'_t = h_t + Shared + Routed"]
  WEIGHT --> FUSE

  RE -.->|"统计批次负载 load_i"| CTRL["带外偏置控制器: b_i ← b_i - γ·sign(load_i - avg)"]
  CTRL -.->|"零辅助损失梯度干扰"| BIAS`,
    poroPrompt:
      '请深入解释 DeepSeek-V3 无辅助损失负载均衡（Auxiliary-Loss-Free Load Balancing）为何只在 Top-K 选路阶段加偏置 b_i、而在专家加权融合时保留原始亲和度 s_i，以及更新步长 γ 的调优经验。',
  },
  {
    id: 'post-training-rlhf-dpo-grpo',
    title: 'RLHF vs DPO vs GRPO 后训练全景',
    subtitle: '三代大模型对齐范式的数据流与显存开销演进',
    category: 'rl',
    diagramType: 'flowchart',
    tags: ['RLHF', 'DPO', 'GRPO', 'Post-Training'],
    description:
      '全景对比三代大模型后训练数据流：第一代 RLHF-PPO 需维护四模型，第二代 DPO 以离线偏好对闭式消去 RM，第三代 GRPO 用组内相对优势替代 Critic 释放推理 RLVR 潜能。',
    code: `flowchart TD
  SFT["SFT 基座策略 π_SFT"] --> P_IN["第一代 RLHF-PPO (4 模型在线)"]
  SFT --> D_IN["第二代 DPO (2 模型离线)"]
  SFT --> G_IN["第三代 GRPO / RLVR (无 Critic 组采样)"]

  subgraph GEN1["第一代: RLHF-PPO (显存开销最高)"]
    P_IN --> P_ROLL["在线采样轨迹 o ~ π_old"]
    P_ROLL --> P_RM["独立奖励模型 RM 打分"]
    P_ROLL --> P_CRIT["同尺寸 Critic 网络估价值 V(s)"]
    P_RM --> P_GAE["GAE 优势估计 + KL(π_θ || π_ref)"]
    P_CRIT --> P_GAE
    P_GAE --> P_OPT["PPO-Clip 双网络联合更新"]
  end

  subgraph GEN2["第二代: DPO (闭式消去 RM 与 Critic)"]
    D_IN --> D_PAIR["离线偏好对 (x, y_w, y_l)"]
    D_PAIR --> D_RATIO["隐式奖励差 β·log(π_θ/π_ref)"]
    D_RATIO --> D_LOSS["二元交叉熵直接优化 π_θ"]
  end

  subgraph GEN3["第三代: GRPO / RLVR (长思维链主力)"]
    G_IN --> G_SMP["单题组采样 G 条轨迹 {o_1..o_G}"]
    G_SMP --> G_VER["可验证规则器 (数学/代码/单测)"]
    G_VER --> G_ADV["组内 Z-Score 相对优势 A_i"]
    G_ADV --> G_OPT["Clip 目标 - β·k3 KL 仅更新 π_θ"]
  end`,
    poroPrompt:
      '请横向对比 RLHF-PPO、DPO 与 GRPO 三代后训练算法在显存占用、在线探索能力、Reward Hacking 风险和适用场景（通用对话 vs 数学/代码推理）上的工程权衡。',
  },
];

/**
 * 12 套经典机器学习 / 强化学习 / 系统工程数学公式推导模板（3×4 对称满格矩阵）
 * 每套均配备带精确 Tensor Shape 注释的 PyTorch 参考实现与可送入 /lab 实跑的纯 Python 数值脚本。
 */
export const FORMULA_PRESETS: FormulaPreset[] = [
  {
    id: 'bellman-optimality',
    title: '贝尔曼最优方程',
    subtitle: 'Bellman Optimality Equation (V* & Q*)',
    category: 'rl',
    tags: ['Bellman', 'MDP', 'Value Iteration'],
    intuition: '最优状态价值等于当前最优动作带来的即时期望奖励，加上折扣后下一状态最优价值的期望。',
    latex: `\\begin{aligned}
V^*(s) &= \\max_{a \\in \\mathcal{A}} \\left[ R(s, a) + \\gamma \\sum_{s' \\in \\mathcal{S}} P(s' \\mid s, a)\\, V^*(s') \\right] \\\\[6pt]
Q^*(s, a) &= R(s, a) + \\gamma \\mathbb{E}_{s' \\sim P(\\cdot \\mid s, a)} \\left[ \\max_{a' \\in \\mathcal{A}} Q^*(s', a') \\right]
\\end{aligned}`,
    poroPrompt:
      '请从压缩映射（Contraction Mapping）与不动点定理出发，直观推导贝尔曼最优算子的收敛性。',
    tensorShapes: ['R: [S, A]', 'P: [S, A, S]', 'V*: [S]', 'Q*: [S, A]'],
    pytorchCode: `import torch

def bellman_value_iteration(
    R: torch.Tensor,  # [S, A] 即时奖励矩阵
    P: torch.Tensor,  # [S, A, S] 状态转移概率
    gamma: float = 0.95,
    iters: int = 100,
):
    S = R.shape[0]
    V = torch.zeros(S, device=R.device)          # [S]
    for _ in range(iters):
        # 期望后继价值: [S, A, S] @ [S] -> [S, A]
        future = torch.einsum("sas,s->sa", P, V) # [S, A]
        Q = R + gamma * future                   # [S, A]
        V_next = Q.max(dim=-1).values            # [S]
        if (V_next - V).abs().max() < 1e-6:
            V = V_next
            break
        V = V_next
    return V, Q                                  # [S], [S, A]`,
    labPythonCode: `# 贝尔曼最优方程 Value Iteration 纯 Python 验证
# 张量形状: R [S=3, A=2], P [S=3, A=2, S=3], V [S=3], Q [S=3, A=2]
R = [[0.0, 0.2], [0.5, 1.0], [2.0, 0.4]]
P = [
    [[0.2, 0.7, 0.1], [0.1, 0.3, 0.6]],
    [[0.0, 0.3, 0.7], [0.0, 0.1, 0.9]],
    [[0.0, 0.0, 1.0], [0.2, 0.2, 0.6]],
]
gamma = 0.9
V = [0.0, 0.0, 0.0]  # [S]

for step in range(1, 200):
    Q = [[R[s][a] + gamma * sum(P[s][a][ns] * V[ns] for ns in range(3)) for a in range(2)] for s in range(3)]
    V_next = [max(row) for row in Q]  # [S]
    delta = max(abs(a - b) for a, b in zip(V_next, V))
    V = V_next
    if delta < 1e-8:
        print(f"Converged at iter={step}, residual={delta:.2e}")
        break

print("V* [S]:", [round(v, 4) for v in V])
print("Best policy a* [S]:", [row.index(max(row)) for row in Q])`,
  },
  {
    id: 'ppo-clip',
    title: 'PPO-Clip 截断代理目标',
    subtitle: 'Proximal Policy Optimization',
    category: 'rl',
    tags: ['PPO', 'RLHF', 'Importance Sampling'],
    intuition: '用新旧策略概率比 r_t(θ) 的悲观下界限制单步策略更新幅度，以一阶开销近似 TRPO 信赖域。',
    latex: `\\begin{aligned}
r_t(\\theta) &= \\frac{\\pi_{\\theta}(a_t \\mid s_t)}{\\pi_{\\theta_{\\text{old}}}(a_t \\mid s_t)} \\\\[6pt]
\\mathcal{L}^{\\text{CLIP}}(\\theta) &= \\mathbb{E}_{t} \\left[ \\min\\!\\Big( r_t(\\theta)\\,\\hat{A}_t,\\; \\mathrm{clip}\\big(r_t(\\theta),\\, 1-\\epsilon,\\, 1+\\epsilon\\big)\\,\\hat{A}_t \\Big) \\right]
\\end{aligned}`,
    poroPrompt:
      '请分 A_t > 0 和 A_t < 0 两种情况拆解 PPO-Clip 的 min + clip 梯度截断机制，解释它为何构成悲观下界。',
    tensorShapes: ['logp, old_logp: [B, L]', 'adv: [B, L]', 'ratio: [B, L]', 'loss: []'],
    pytorchCode: `import torch

def ppo_clip_loss(
    logp: torch.Tensor,      # [B, L] 当前策略对数概率
    old_logp: torch.Tensor,  # [B, L] 旧策略采样对数概率
    adv: torch.Tensor,       # [B, L] GAE 优势估计 A_hat
    eps: float = 0.2,
) -> torch.Tensor:
    ratio = torch.exp(logp - old_logp)                    # [B, L]
    clipped = torch.clamp(ratio, 1.0 - eps, 1.0 + eps)    # [B, L]
    surr1 = ratio * adv                                   # [B, L]
    surr2 = clipped * adv                                 # [B, L]
    # 取悲观下界并取负号作为最小化 Loss
    loss = -torch.minimum(surr1, surr2).mean()            # []
    return loss`,
    labPythonCode: `import math

# PPO-Clip 悲观下界与截断区间数值验证
# 张量形状: logp [B=1, L=4], old_logp [1, 4], adv [1, 4]
logp = [-0.50, -0.20, -1.10, -0.45]
old_logp = [-0.80, -0.70, -0.60, -0.40]
adv = [1.5, 1.2, -1.0, -0.8]
eps = 0.2

surrs = []
for i, (lp, olp, a) in enumerate(zip(logp, old_logp, adv)):
    r = math.exp(lp - olp)
    rc = min(max(r, 1.0 - eps), 1.0 + eps)
    val = min(r * a, rc * a)
    clipped = abs(r - rc) > 1e-12
    surrs.append(val)
    print(f"t={i} | ratio={r:.3f} clip={rc:.3f} adv={a:+.1f} | surr={val:+.4f} clipped={clipped}")

print(f"PPO-Clip Loss = {-sum(surrs) / len(surrs):.4f}")`,
  },
  {
    id: 'grpo-objective',
    title: 'GRPO 组相对策略优化目标',
    subtitle: 'Group Relative Policy Optimization (DeepSeek-R1)',
    category: 'rl',
    tags: ['GRPO', 'RLVR', 'Zero-Critic'],
    intuition: '对同一问题采样 G 条输出，直接用组内标准化奖励作为每条轨迹的优势估计，并显式加入非偏 KL 正则。',
    latex: `\\begin{aligned}
\\mathcal{J}_{\\text{GRPO}}(\\theta) &= \\mathbb{E}_{q \\sim P(Q),\\, \\{o_i\\}_{i=1}^{G} \\sim \\pi_{\\theta_{\\text{old}}}} \\left[
\\frac{1}{G} \\sum_{i=1}^{G} \\frac{1}{|o_i|} \\sum_{t=1}^{|o_i|}
\\min\\!\\Big( r_{i,t}(\\theta)\\,\\hat{A}_{i},\\; \\mathrm{clip}(r_{i,t}(\\theta), 1-\\epsilon, 1+\\epsilon)\\,\\hat{A}_{i} \\Big)
- \\beta\\, D_{\\mathrm{KL}}(\\pi_{\\theta} \\,\\|\\, \\pi_{\\text{ref}})
\\right] \\\\[6pt]
\\hat{A}_{i} &= \\frac{r_i - \\mathrm{mean}(\\{r_1, \\dots, r_G\\})}{\\mathrm{std}(\\{r_1, \\dots, r_G\\}) + \\delta}
\\end{aligned}`,
    poroPrompt:
      '请解释 GRPO 中 Schulman k3 非偏 KL 估计器的表达式及其方差优势，以及为何长度归一化 1/|o_i| 会影响推理链长度。',
    tensorShapes: ['rewards: [B, G]', 'adv: [B, G, 1]', 'logp/ref_logp: [B, G, L]', 'kl: [B, G, L]'],
    pytorchCode: `import torch

def grpo_loss(
    logp: torch.Tensor,      # [B, G, L] 当前策略 log π_θ
    old_logp: torch.Tensor,  # [B, G, L] 旧策略 log π_old
    ref_logp: torch.Tensor,  # [B, G, L] 参考策略 log π_ref
    rewards: torch.Tensor,   # [B, G]    组内每条轨迹总奖励
    eps: float = 0.2,
    beta: float = 0.04,
) -> torch.Tensor:
    mean = rewards.mean(dim=-1, keepdim=True)             # [B, 1]
    std = rewards.std(dim=-1, keepdim=True) + 1e-6        # [B, 1]
    adv = ((rewards - mean) / std).unsqueeze(-1)          # [B, G, 1]
    ratio = torch.exp(logp - old_logp)                    # [B, G, L]
    clipped = torch.clamp(ratio, 1.0 - eps, 1.0 + eps)    # [B, G, L]
    pg_obj = torch.minimum(ratio * adv, clipped * adv)    # [B, G, L]
    # Schulman k3 非偏非负 KL 估计器
    log_r = ref_logp - logp                               # [B, G, L]
    kl = torch.exp(log_r) - log_r - 1.0                   # [B, G, L]
    return -(pg_obj - beta * kl).mean()                   # []`,
    labPythonCode: `import math

# GRPO 组内 Z-Score 优势 + Schulman k3 非偏 KL 实测
# 张量形状: rewards [G=4], logp/old_logp/ref_logp [G=4, L=3]
rewards = [1.0, 0.0, 1.0, 0.2]
logp = [[-0.4, -0.3, -0.5], [-0.9, -0.8, -0.7], [-0.3, -0.4, -0.2], [-0.6, -0.7, -0.5]]
old_logp = [[-0.5, -0.4, -0.5], [-0.7, -0.7, -0.6], [-0.4, -0.4, -0.3], [-0.6, -0.6, -0.5]]
ref_logp = [[-0.5, -0.35, -0.55], [-0.8, -0.75, -0.65], [-0.35, -0.45, -0.25], [-0.65, -0.65, -0.55]]
eps, beta = 0.2, 0.04

mean_r = sum(rewards) / len(rewards)
std_r = math.sqrt(sum((r - mean_r) ** 2 for r in rewards) / len(rewards)) + 1e-6
adv = [(r - mean_r) / std_r for r in rewards]  # [G]

objs = []
for g in range(len(rewards)):
    tok_vals = []
    for lp, olp, rlp in zip(logp[g], old_logp[g], ref_logp[g]):
        ratio = math.exp(lp - olp)
        pg = min(ratio * adv[g], min(max(ratio, 1 - eps), 1 + eps) * adv[g])
        lr = rlp - lp
        kl = math.exp(lr) - lr - 1.0
        tok_vals.append(pg - beta * kl)
    objs.append(sum(tok_vals) / len(tok_vals))

print("Group Advantages A_i [G]:", [round(a, 4) for a in adv])
print("Per-trajectory J_i   [G]:", [round(o, 4) for o in objs])
print(f"GRPO Loss = {-sum(objs) / len(objs):.4f}")`,
  },
  {
    id: 'muon-ns5',
    title: 'Muon 五次多项式 Newton-Schulz',
    subtitle: 'Orthogonalized Momentum Update',
    category: 'optimization',
    tags: ['Muon', 'Newton-Schulz', 'Polar Decomposition'],
    intuition: '通过 5 步纯矩阵乘五次多项式迭代将归一化动量矩阵奇异值推向 1，低精度 BF16 即可近似正交极因子 UV^T。',
    latex: `\\begin{aligned}
X_0 &= \\frac{B_t}{\\|B_t\\|_F + \\varepsilon}, \\qquad A_k = X_k X_k^{\\top} \\\\[6pt]
X_{k+1} &= a X_k + \\big(b A_k + c A_k^2\\big) X_k, \\qquad k = 0, 1, \\dots, 4 \\\\[6pt]
(a, b, c) &= (3.4445,\\; -4.7750,\\; 2.0315), \\qquad W_{t+1} = W_t - \\eta \\sqrt{\\max\\!\\left(1, \\frac{m}{n}\\right)}\\, X_5
\\end{aligned}`,
    poroPrompt:
      '请解释 Muon 中五次多项式系数 (3.4445, -4.7750, 2.0315) 的多项式零点性质，为何 5 步后奇异值落在 [0.7, 1.3] 即可稳定收敛。',
    tensorShapes: ['G, X: [M, N]', 'A = X @ X^T: [M, M]', 'W_new: [M, N]'],
    pytorchCode: `import torch

@torch.no_grad()
def zeropower_newton_schulz5(G: torch.Tensor, steps: int = 5) -> torch.Tensor:
    # G: [M, N] 2D 隐藏层动量矩阵（自动按短边转置降低 A=XX^T 算力）
    a, b, c = 3.4445, -4.7750, 2.0315
    X = G.bfloat16()                                      # [M, N]
    transposed = X.shape[0] > X.shape[1]
    if transposed:
        X = X.T                                           # [N, M]
    X = X / (X.norm() + 1e-7)                             # Frobenius 归一化
    for _ in range(steps):
        A = X @ X.T                                       # [min, min]
        B = b * A + c * (A @ A)                           # [min, min]
        X = a * X + B @ X                                 # [min, max]
    return X.T if transposed else X                       # [M, N] 近似正交极因子`,
    labPythonCode: `import math

# Muon 5步五次多项式 Newton-Schulz 正交化纯 Python 实测
# 张量形状: X [2, 2], A = X @ X^T [2, 2]
def matmul(U, V):
    return [[sum(U[i][k] * V[k][j] for k in range(len(V))) for j in range(len(V[0]))] for i in range(len(U))]

def transpose(U):
    return [list(col) for col in zip(*U)]

G = [[3.0, 1.2], [0.4, 0.2]]  # 病态条件数 2D 动量矩阵 [2, 2]
norm_f = math.sqrt(sum(v * v for row in G for v in row)) + 1e-7
X = [[v / norm_f for v in row] for row in G]
a, b, c = 3.4445, -4.7750, 2.0315

for k in range(1, 6):
    A = matmul(X, transpose(X))  # [2, 2]
    A2 = matmul(A, A)            # [2, 2]
    B = [[b * A[i][j] + c * A2[i][j] for j in range(2)] for i in range(2)]
    BX = matmul(B, X)
    X = [[a * X[i][j] + BX[i][j] for j in range(2)] for i in range(2)]
    orth = matmul(X, transpose(X))
    err = math.sqrt(sum((orth[i][j] - (1.0 if i == j else 0.0)) ** 2 for i in range(2) for j in range(2)))
    print(f"step={k} | ||X X^T - I||_F = {err:.4f}")

print("X_5 [2, 2]:", [[round(v, 4) for v in row] for row in X])`,
  },
  {
    id: 'online-softmax',
    title: 'Online-Softmax 数值稳定递推',
    subtitle: 'FlashAttention Streaming Reduction',
    category: 'attention',
    tags: ['FlashAttention', 'Softmax', 'Tiling'],
    intuition: '逐块维护当前最大值 m 与缩放分母 l，新块到来时通过指数修正因子动态重标定历史累加和，无需两趟扫描。',
    latex: `\\begin{aligned}
m^{(j)} &= \\max\\!\\left(m^{(j-1)},\\; \\mathrm{rowmax}(S_{ij})\\right) \\\\[6pt]
\\ell^{(j)} &= e^{m^{(j-1)} - m^{(j)}}\\,\\ell^{(j-1)} + \\mathrm{rowsum}\\!\\left(e^{S_{ij} - m^{(j)}}\\right) \\\\[6pt]
O^{(j)} &= \\frac{\\ell^{(j-1)}}{\\ell^{(j)}} e^{m^{(j-1)} - m^{(j)}}\\, O^{(j-1)} + \\frac{1}{\\ell^{(j)}} e^{S_{ij} - m^{(j)}}\\, V_j
\\end{aligned}`,
    poroPrompt:
      '请一步步验证 Online-Softmax 递推在两块拼接时与全局标准 Softmax 的代数等价性，并说明数值溢出的防护原理。',
    tensorShapes: ['Q: [B, H, L, D]', 'K_j, V_j: [B, H, Bc, D]', 'm, l: [B, H, Br, 1]', 'O: [B, H, Br, D]'],
    pytorchCode: `import torch

def flash_online_softmax_block(
    Q_i: torch.Tensor,    # [B, H, Br, D] 当前片上 SRAM Query 块
    K_blocks: list,       # 多个 [B, H, Bc, D] Key 块
    V_blocks: list,       # 多个 [B, H, Bc, D] Value 块
) -> torch.Tensor:
    B, H, Br, D = Q_i.shape
    m = torch.full((B, H, Br, 1), -float("inf"), device=Q_i.device)  # [B, H, Br, 1]
    l = torch.zeros((B, H, Br, 1), device=Q_i.device)                # [B, H, Br, 1]
    O = torch.zeros((B, H, Br, D), device=Q_i.device)                # [B, H, Br, D]
    scale = D ** -0.5
    for K_j, V_j in zip(K_blocks, V_blocks):
        S_ij = (Q_i @ K_j.transpose(-2, -1)) * scale                 # [B, H, Br, Bc]
        m_new = torch.maximum(m, S_ij.max(dim=-1, keepdim=True).values)
        alpha = torch.exp(m - m_new)                                 # [B, H, Br, 1]
        P_ij = torch.exp(S_ij - m_new)                               # [B, H, Br, Bc]
        l_new = alpha * l + P_ij.sum(dim=-1, keepdim=True)           # [B, H, Br, 1]
        O = (alpha * l / l_new) * O + (P_ij @ V_j) / l_new           # [B, H, Br, D]
        m, l = m_new, l_new
    return O                                                         # [B, H, Br, D]`,
    labPythonCode: `import math

# FlashAttention Online-Softmax 递推 vs 全局标准 Softmax 等价性验证
# 张量形状: S_blocks [2 blocks x Bc=3], V_blocks [2 blocks x Bc=3 x D=2]
S_blocks = [[1000.2, 999.8, 1001.5], [1002.1, 998.0, 1000.9]]
V_blocks = [[[1.0, 0.2], [0.5, 1.5], [2.0, -0.5]], [[0.3, 3.0], [1.2, 0.8], [-1.0, 2.0]]]

m, l = -1e30, 0.0
O = [0.0, 0.0]  # [D=2]
for S_j, V_j in zip(S_blocks, V_blocks):
    m_new = max(m, max(S_j))
    alpha = math.exp(m - m_new) if l > 0 else 0.0
    P_j = [math.exp(s - m_new) for s in S_j]
    l_new = alpha * l + sum(P_j)
    for d in range(2):
        pv = sum(p * v[d] for p, v in zip(P_j, V_j))
        O[d] = (alpha * l / l_new) * O[d] + pv / l_new
    m, l = m_new, l_new

# 对比全局标准 Softmax
S_all = [s for blk in S_blocks for s in blk]
V_all = [v for blk in V_blocks for v in blk]
m_all = max(S_all)
exps = [math.exp(s - m_all) for s in S_all]
O_ref = [sum(e * v[d] for e, v in zip(exps, V_all)) / sum(exps) for d in range(2)]

print("Online-Softmax O [D]:", [round(x, 6) for x in O])
print("Global Softmax O [D]:", [round(x, 6) for x in O_ref])
print(f"Max abs diff = {max(abs(a - b) for a, b in zip(O, O_ref)):.2e}")`,
  },
  {
    id: 'bm25-score',
    title: 'Okapi BM25 相关性打分',
    subtitle: 'FTS5 / 零向量全文倒排检索核心公式',
    category: 'retrieval',
    tags: ['BM25', 'FTS5', 'SAG2', 'IR'],
    intuition: '融合逆文档频率 IDF、词频饱和系数 k1 与文档长度归一化系数 b，在专有名词精确召回上稳定超越纯向量相似度。',
    latex: `\\begin{aligned}
\\mathrm{Score}(D, Q) &= \\sum_{t \\in Q} \\mathrm{IDF}(t) \\cdot \\frac{f(t, D) \\cdot (k_1 + 1)}{f(t, D) + k_1 \\cdot \\left(1 - b + b \\cdot \\frac{|D|}{\\mathrm{avgdl}}\\right)} \\\\[6pt]
\\mathrm{IDF}(t) &= \\ln\\!\\left(1 + \\frac{N - n(t) + 0.5}{n(t) + 0.5}\\right), \\qquad k_1 \\in [1.2, 2.0],\\; b \\approx 0.75
\\end{aligned}`,
    poroPrompt:
      '请解释 BM25 参数 k1 与 b 的物理直觉，以及在长技术博客检索场景下为何要对标题/摘要/正文赋予不同字段权重。',
    tensorShapes: ['tf: [N_docs, Q_terms]', 'df: [Q_terms]', 'dl: [N_docs, 1]', 'scores: [N_docs]'],
    pytorchCode: `import torch

def bm25_batch_score(
    tf: torch.Tensor,   # [N_docs, Q] 每篇文档命中各查询词的词频 f(t, D)
    df: torch.Tensor,   # [Q]         各查询词的文档频率 n(t)
    dl: torch.Tensor,   # [N_docs, 1] 文档长度 |D|
    k1: float = 1.5,
    b: float = 0.75,
) -> torch.Tensor:
    N = tf.shape[0]
    avgdl = dl.mean().clamp(min=1.0)                      # []
    idf = torch.log1p((N - df + 0.5) / (df + 0.5))        # [Q]
    denom = tf + k1 * (1.0 - b + b * (dl / avgdl))        # [N_docs, Q]
    tf_sat = (tf * (k1 + 1.0)) / denom.clamp(min=1e-8)    # [N_docs, Q]
    return (tf_sat * idf.unsqueeze(0)).sum(dim=-1)        # [N_docs]`,
    labPythonCode: `import math

# Okapi BM25 零向量倒排检索打分纯 Python 演示
# 张量形状: corpus [N_docs=3], query [Q=2]
docs = [
    ["mla", "kv", "cache", "deepseek", "rope", "mla"],
    ["grpo", "rlvr", "policy", "deepseek", "kl"],
    ["bm25", "fts5", "sag2", "hypergraph", "retrieval", "bm25"],
]
query = ["deepseek", "mla"]
k1, b = 1.5, 0.75
N = len(docs)
avgdl = sum(len(d) for d in docs) / N

for idx, doc in enumerate(docs):
    score = 0.0
    for term in query:
        tf = doc.count(term)
        df = sum(1 for d in docs if term in d)
        idf = math.log(1.0 + (N - df + 0.5) / (df + 0.5))
        score += idf * (tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * len(doc) / avgdl))
    print(f"Doc#{idx} (len={len(doc)}) | BM25={score:.4f} | tokens={doc}")`,
  },
  {
    id: 'mla-projection',
    title: 'DeepSeek MLA 潜向量投影与解耦 RoPE',
    subtitle: 'Low-Rank Joint KV Compression',
    category: 'attention',
    tags: ['MLA', 'DeepSeek', 'RoPE'],
    intuition: '将语义内容压缩至共享潜向量 c_KV，同时独立出小维度位置向量承载旋转位置编码，兼顾极致压缩与长上下文外推。',
    latex: `\\begin{aligned}
\\mathbf{c}_t^{KV} &= W^{DKV} \\mathbf{h}_t, \\qquad \\mathbf{k}_t^C = W^{UK} \\mathbf{c}_t^{KV}, \\qquad \\mathbf{v}_t^C = W^{UV} \\mathbf{c}_t^{KV} \\\\[6pt]
\\mathbf{k}_t^R &= \\mathrm{RoPE}\\!\\left(W^{KR} \\mathbf{h}_t\\right), \\qquad \\mathbf{k}_t = \\left[\\mathbf{k}_t^C \\;;\\; \\mathbf{k}_t^R\\right]
\\end{aligned}`,
    poroPrompt:
      '请推导 MLA 中 q_t^C · (k_t^C)^T 如何改写为 (q_t^C W^UK) · (c_t^KV)^T 从而避免在解码阶段显式还原 K 矩阵。',
    tensorShapes: ['h: [B, L, D]', 'c_kv: [B, L, d_c]', 'k_r: [B, 1, L, d_r]', 'k_full: [B, H, L, d_h+d_r]'],
    pytorchCode: `import torch
import torch.nn as nn

class MLACompress(nn.Module):
    def __init__(self, d_model=512, n_heads=8, d_c=64, d_h=64, d_r=16):
        super().__init__()
        self.H, self.d_h = n_heads, d_h
        self.w_dkv = nn.Linear(d_model, d_c, bias=False)          # [d_c, D]
        self.w_uk = nn.Linear(d_c, n_heads * d_h, bias=False)     # [H*d_h, d_c]
        self.w_uv = nn.Linear(d_c, n_heads * d_h, bias=False)     # [H*d_h, d_c]
        self.w_kr = nn.Linear(d_model, d_r, bias=False)           # [d_r, D]

    def forward(self, h: torch.Tensor):                           # h: [B, L, D]
        B, L, _ = h.shape
        c_kv = self.w_dkv(h)                                      # [B, L, d_c] 常驻缓存
        k_c = self.w_uk(c_kv).view(B, L, self.H, self.d_h).transpose(1, 2)  # [B, H, L, d_h]
        v_c = self.w_uv(c_kv).view(B, L, self.H, self.d_h).transpose(1, 2)  # [B, H, L, d_h]
        k_r = self.w_kr(h).unsqueeze(1).expand(B, self.H, L, -1)  # [B, H, L, d_r] 共享位置键
        k = torch.cat([k_c, k_r], dim=-1)                         # [B, H, L, d_h+d_r]
        return c_kv, k, v_c`,
    labPythonCode: `# DeepSeek MLA 矩阵吸收恒等式 & KV-Cache 压缩比验证
# 张量形状: q_c [d_h=4], c_kv [d_c=2], W_uk [d_h=4, d_c=2]
q_c = [0.6, -0.3, 0.8, 0.2]
c_kv = [1.1, -0.7]
W_uk = [[0.4, -0.2], [0.1, 0.5], [-0.3, 0.6], [0.7, 0.2]]

# 1) 显式还原路径: k_c = W_uk @ c_kv, score = q_c · k_c
k_c = [sum(W_uk[i][j] * c_kv[j] for j in range(2)) for i in range(4)]
score_explicit = sum(a * b for a, b in zip(q_c, k_c))

# 2) 矩阵吸收路径: q_absorbed = q_c @ W_uk [d_c], score = q_absorbed · c_kv
q_abs = [sum(q_c[i] * W_uk[i][j] for i in range(4)) for j in range(2)]
score_absorbed = sum(a * b for a, b in zip(q_abs, c_kv))

# DeepSeek-V3 典型参数: H=128, d_h=128, d_c=512, d_r=64
mha_kv = 2 * 128 * 128
mla_kv = 512 + 64
print(f"Explicit score = {score_explicit:.6f} | Absorbed score = {score_absorbed:.6f}")
print(f"Identity diff  = {abs(score_explicit - score_absorbed):.2e}")
print(f"DeepSeek-V3 KV Cache Compression: {mla_kv}/{mha_kv} = {(1 - mla_kv / mha_kv) * 100:.2f}% saved")`,
  },
  {
    id: 'scaled-dot-attention',
    title: 'Scaled Dot-Product Attention',
    subtitle: '注意力缩放因子 1/√d_k 的方差推导',
    category: 'attention',
    tags: ['Transformer', 'Attention', 'Variance'],
    intuition: '若 q、k 分量独立零均值单位方差，点积方差为 d_k；除以 √d_k 可防止点积过大把 Softmax 推入梯度消失饱和区。',
    latex: `\\begin{aligned}
\\mathrm{Attention}(Q, K, V) &= \\mathrm{softmax}\\!\\left(\\frac{Q K^{\\top}}{\\sqrt{d_k}} + M\\right) V \\\\[6pt]
\\mathrm{Var}\\!\\left(\\frac{\\mathbf{q}^{\\top}\\mathbf{k}}{\\sqrt{d_k}}\\right) &= \\frac{1}{d_k} \\sum_{i=1}^{d_k} \\mathrm{Var}(q_i k_i) = \\frac{d_k \\cdot 1}{d_k} = 1
\\end{aligned}`,
    poroPrompt:
      '请分析当序列长度扩展到 128K 时，注意力熵漂移为何会引发温度缩放需求，以及 μP 中 1/d_k 缩放的动机。',
    tensorShapes: ['Q, K, V: [B, H, L, D]', 'Scores: [B, H, L, L]', 'Out: [B, H, L, D]'],
    pytorchCode: `import math
import torch
import torch.nn.functional as F

def scaled_dot_product_attention(
    Q: torch.Tensor,  # [B, H, L, D]
    K: torch.Tensor,  # [B, H, L, D]
    V: torch.Tensor,  # [B, H, L, D]
    causal: bool = True,
) -> torch.Tensor:
    L, D = Q.shape[-2], Q.shape[-1]
    scores = (Q @ K.transpose(-2, -1)) / math.sqrt(D)     # [B, H, L, L]
    if causal:
        mask = torch.triu(torch.ones(L, L, device=Q.device, dtype=torch.bool), 1)
        scores = scores.masked_fill(mask, float("-inf"))  # [B, H, L, L]
    attn = F.softmax(scores, dim=-1)                      # [B, H, L, L]
    return attn @ V                                       # [B, H, L, D]`,
    labPythonCode: `import math, random

# 验证 1/sqrt(d_k) 缩放如何把点积方差稳定在 ~1.0 防止 Softmax 饱和
# 张量形状: q, k [D=128]
random.seed(42)
D = 128
raw_dots, scaled_dots = [], []
for _ in range(1000):
    q = [random.gauss(0.0, 1.0) for _ in range(D)]
    k = [random.gauss(0.0, 1.0) for _ in range(D)]
    dot = sum(a * b for a, b in zip(q, k))
    raw_dots.append(dot)
    scaled_dots.append(dot / math.sqrt(D))

def var(xs):
    mu = sum(xs) / len(xs)
    return sum((x - mu) ** 2 for x in xs) / len(xs)

print(f"d_k = {D}")
print(f"Unscaled Var(q·k)         = {var(raw_dots):.2f} (理论值 {D}.00)")
print(f"Scaled   Var(q·k/sqrt(d)) = {var(scaled_dots):.3f} (理论值 1.000)")`,
  },
  {
    id: 'rope-complex-rotation',
    title: 'RoPE 复数旋转位置编码',
    subtitle: 'Rotary Position Embedding (相对位置内积不变性)',
    category: 'attention',
    tags: ['RoPE', 'Attention', 'Long-Context'],
    intuition: '把每对相邻特征维视作复平面二维向量并按位置 m 旋转角度 mθ_i，使 q_m 与 k_n 的内积严格仅依赖相对距离 (m - n)。',
    latex: `\\begin{aligned}
f_{\\{q,k\\}}(\\mathbf{x}_m, m) &= \\mathbf{R}_{\\Theta, m}^{d}\\, \\mathbf{x}_m, \\qquad \\theta_i = 10000^{-2i/d} \\\\[6pt]
\\begin{bmatrix} x'_{2i} \\\\ x'_{2i+1} \\end{bmatrix} &= \\begin{bmatrix} \\cos(m\\theta_i) & -\\sin(m\\theta_i) \\\\ \\sin(m\\theta_i) & \\cos(m\\theta_i) \\end{bmatrix} \\begin{bmatrix} x_{2i} \\\\ x_{2i+1} \\end{bmatrix} \\\\[6pt]
\\langle f_q(\\mathbf{x}_m, m),\\, f_k(\\mathbf{x}_n, n) \\rangle &= \\mathbf{x}_m^{\\top} \\mathbf{R}_{\\Theta, n-m}^{d}\\, \\mathbf{x}_n
\\end{aligned}`,
    poroPrompt:
      '请推导 RoPE 的复数共轭内积如何自然导出相对位置 (n - m)，并对比 NTK-Aware 与 YaRN 在 128K 长上下文外推中的频谱缩放策略。',
    tensorShapes: ['x: [B, H, L, D]', 'cos, sin: [1, 1, L, D/2]', 'x_rot: [B, H, L, D]'],
    pytorchCode: `import torch

def apply_rope(
    x: torch.Tensor,      # [B, H, L, D] (D 为偶数)
    base: float = 10000.0,
) -> torch.Tensor:
    B, H, L, D = x.shape
    half = D // 2
    idx = torch.arange(half, device=x.device, dtype=torch.float32)  # [D/2]
    inv_freq = 1.0 / (base ** (idx / half))                         # [D/2]
    pos = torch.arange(L, device=x.device, dtype=torch.float32)     # [L]
    angles = torch.outer(pos, inv_freq)[None, None, :, :]           # [1, 1, L, D/2]
    cos, sin = angles.cos(), angles.sin()                           # [1, 1, L, D/2]
    x_even, x_odd = x[..., 0::2], x[..., 1::2]                      # [B, H, L, D/2]
    out_even = x_even * cos - x_odd * sin                           # [B, H, L, D/2]
    out_odd = x_even * sin + x_odd * cos                            # [B, H, L, D/2]
    return torch.stack((out_even, out_odd), dim=-1).flatten(-2)     # [B, H, L, D]`,
    labPythonCode: `import math

# RoPE 复数旋转编码 & 相对位置平移不变性数值验证
# 张量形状: q, k [D=4], 比较位置对 (m=3, n=8) 与 (m=15, n=20)
def rope(vec, pos, base=10000.0):
    d = len(vec)
    out = [0.0] * d
    for i in range(0, d, 2):
        theta = pos * (base ** (-i / d))
        c, s = math.cos(theta), math.sin(theta)
        out[i] = vec[i] * c - vec[i + 1] * s
        out[i + 1] = vec[i] * s + vec[i + 1] * c
    return out

q = [0.8, -0.4, 1.2, 0.5]
k = [-0.3, 0.9, 0.4, -0.7]
dot_a = sum(a * b for a, b in zip(rope(q, 3), rope(k, 8)))
dot_b = sum(a * b for a, b in zip(rope(q, 15), rope(k, 20)))

print(f"<RoPE(q,3),  RoPE(k,8)>  = {dot_a:.6f}")
print(f"<RoPE(q,15), RoPE(k,20)> = {dot_b:.6f}")
print(f"Shift-invariance diff (n-m=5) = {abs(dot_a - dot_b):.2e}")`,
  },
  {
    id: 'lora-rslora-scaling',
    title: 'LoRA / rsLoRA 低秩增量缩放',
    subtitle: 'Rank-Stabilized Low-Rank Adaptation',
    category: 'optimization',
    tags: ['LoRA', 'rsLoRA', 'PEFT', 'Scaling'],
    intuition: '冻结预训练主权重 W_0，仅训练低秩旁路 BA；rsLoRA 将缩放由 α/r 改为 α/√r，保证高秩微调时激活与梯度方差为 Θ(1) 不坍缩。',
    latex: `\\begin{aligned}
\\mathbf{h} &= W_0 \\mathbf{x} + s \\cdot B A \\mathbf{x}, \\qquad A \\in \\mathbb{R}^{r \\times d_{\\text{in}}},\\; B \\in \\mathbb{R}^{d_{\\text{out}} \\times r} \\\\[6pt]
s_{\\text{LoRA}} &= \\frac{\\alpha}{r}, \\qquad s_{\\text{rsLoRA}} = \\frac{\\alpha}{\\sqrt{r}} \\\\[6pt]
\\mathrm{Var}\\!\\left(s_{\\text{rsLoRA}}\\, B A \\mathbf{x}\\right) &= \\Theta(1) \\quad \\text{as } r \\to \\infty
\\end{aligned}`,
    poroPrompt:
      '请从前向激活方差与反向梯度范数两个角度推导为何传统 LoRA 缩放 α/r 在 r=128/256 时会导致学习停滞，而 rsLoRA 的 α/√r 能稳定收敛。',
    tensorShapes: ['x: [B, L, d_in]', 'A: [r, d_in]', 'B: [d_out, r]', 'h: [B, L, d_out]'],
    pytorchCode: `import math
import torch
import torch.nn as nn
import torch.nn.functional as F

class RsLoRALinear(nn.Module):
    def __init__(self, d_in: int, d_out: int, r: int = 16, alpha: float = 32.0, use_rslora: bool = True):
        super().__init__()
        self.weight = nn.Parameter(torch.randn(d_out, d_in) * 0.02, requires_grad=False)
        self.A = nn.Parameter(torch.randn(r, d_in) / math.sqrt(d_in))  # [r, d_in]
        self.B = nn.Parameter(torch.zeros(d_out, r))                   # [d_out, r] 零初始化
        self.scale = alpha / math.sqrt(r) if use_rslora else alpha / r

    def forward(self, x: torch.Tensor) -> torch.Tensor:                # x: [B, L, d_in]
        base = F.linear(x, self.weight)                                # [B, L, d_out]
        delta = F.linear(F.linear(x, self.A), self.B) * self.scale     # [B, L, r] -> [B, L, d_out]
        return base + delta                                            # [B, L, d_out]`,
    labPythonCode: `import math, random

# 对比 LoRA (alpha/r) 与 rsLoRA (alpha/sqrt(r)) 在不同秩 r 下的输出方差稳定性
# 张量形状: x [d_in=32], A [r, 32], B [1, r]
random.seed(7)
d_in, alpha = 32, 16.0
for r in [4, 16, 64, 256]:
    vals_lora, vals_rs = [], []
    for _ in range(300):
        x = [random.gauss(0.0, 1.0) for _ in range(d_in)]
        h_r = [sum(random.gauss(0.0, 1.0 / math.sqrt(d_in)) * xi for xi in x) for _ in range(r)]
        raw = sum(random.gauss(0.0, 1.0) * hj for hj in h_r)
        vals_lora.append((alpha / r) * raw)
        vals_rs.append((alpha / math.sqrt(r)) * raw)
    v_lora = sum(v * v for v in vals_lora) / len(vals_lora)
    v_rs = sum(v * v for v in vals_rs) / len(vals_rs)
    print(f"rank r={r:>3} | Var(LoRA α/r)={v_lora:8.2f} | Var(rsLoRA α/√r)={v_rs:8.2f}")`,
  },
  {
    id: 'dpo-implicit-reward',
    title: 'DPO 隐式奖励闭式解',
    subtitle: 'Direct Preference Optimization (Bradley-Terry)',
    category: 'rl',
    tags: ['DPO', 'RLHF', 'Alignment', 'Bradley-Terry'],
    intuition: '利用 KL 约束 RLHF 最优策略闭式解把奖励函数反解为策略对数似然比，直接用偏好对二元交叉熵优化策略而无需奖励模型。',
    latex: `\\begin{aligned}
r^*(x, y) &= \\beta \\log \\frac{\\pi^*(y \\mid x)}{\\pi_{\\text{ref}}(y \\mid x)} + \\beta \\log Z(x) \\\\[6pt]
\\mathcal{L}_{\\text{DPO}}(\\pi_{\\theta};\\, \\pi_{\\text{ref}}) &= -\\mathbb{E}_{(x, y_w, y_l) \\sim \\mathcal{D}} \\left[ \\log \\sigma\\!\\left( \\beta \\log \\frac{\\pi_{\\theta}(y_w \\mid x)}{\\pi_{\\text{ref}}(y_w \\mid x)} - \\beta \\log \\frac{\\pi_{\\theta}(y_l \\mid x)}{\\pi_{\\text{ref}}(y_l \\mid x)} \\right) \\right]
\\end{aligned}`,
    poroPrompt:
      '请推导 DPO 如何消去配分函数 Z(x)，并解释实际训练中常见的「chosen 与 rejected 似然同时下降」现象及 SimPO/IPO 改进思路。',
    tensorShapes: ['pi_w, pi_l, ref_w, ref_l: [B]', 'logits: [B]', 'loss: []'],
    pytorchCode: `import torch
import torch.nn.functional as F

def dpo_loss(
    pi_logp_w: torch.Tensor,   # [B] 当前策略对胜出回复 y_w 的序列对数概率
    pi_logp_l: torch.Tensor,   # [B] 当前策略对败出回复 y_l 的序列对数概率
    ref_logp_w: torch.Tensor,  # [B] 参考策略对 y_w 的对数概率
    ref_logp_l: torch.Tensor,  # [B] 参考策略对 y_l 的对数概率
    beta: float = 0.1,
):
    r_w = beta * (pi_logp_w - ref_logp_w)       # [B] 胜出隐式奖励
    r_l = beta * (pi_logp_l - ref_logp_l)       # [B] 败出隐式奖励
    margin = r_w - r_l                          # [B] 隐式奖励边界 (Z(x) 已相消)
    loss = -F.logsigmoid(margin).mean()         # []
    acc = (margin > 0).float().mean()           # [] 偏好分类准确率
    return loss, acc`,
    labPythonCode: `import math

# DPO 隐式奖励边界与 Bradley-Terry 对数似然损失纯 Python 计算
# 张量形状: pi_w, pi_l, ref_w, ref_l [B=3]
pi_w = [-12.4, -18.1, -9.5]
pi_l = [-16.2, -17.5, -13.8]
ref_w = [-14.0, -18.0, -10.2]
ref_l = [-15.1, -18.2, -12.0]
beta = 0.1

losses, margins = [], []
for i in range(len(pi_w)):
    r_w = beta * (pi_w[i] - ref_w[i])
    r_l = beta * (pi_l[i] - ref_l[i])
    m = r_w - r_l
    loss_i = -math.log(1.0 / (1.0 + math.exp(-m)))
    losses.append(loss_i)
    margins.append(m)
    print(f"pair#{i} | r_w={r_w:+.3f} r_l={r_l:+.3f} | margin={m:+.3f} | loss={loss_i:.4f}")

print(f"Mean DPO Loss = {sum(losses)/len(losses):.4f} | Acc = {sum(m > 0 for m in margins)/len(margins)*100:.1f}%")`,
  },
  {
    id: 'speculative-expected-steps',
    title: '投机采样闭式期望步长',
    subtitle: 'Speculative Decoding Expected Tokens per Step',
    category: 'serving',
    tags: ['Speculative Decoding', 'Acceptance Rate', 'Decode'],
    intuition: '若草稿模型单步接受率为 α、前瞻步数为 γ，则目标模型单次并行验证平均可无损产出 (1 - α^{γ+1}) / (1 - α) 个 Token。',
    latex: `\\begin{aligned}
\\mathbb{E}[\\tau] &= \\sum_{k=0}^{\\gamma - 1} (k + 1)\\,\\alpha^{k}(1 - \\alpha) + (\\gamma + 1)\\,\\alpha^{\\gamma} = \\frac{1 - \\alpha^{\\gamma + 1}}{1 - \\alpha} \\\\[6pt]
\\mathrm{Speedup}(\\alpha, \\gamma, c) &= \\frac{\\mathbb{E}[\\tau]}{\\gamma \\cdot c + 1}, \\qquad c = \\frac{T_{\\text{draft}}}{T_{\\text{target}}}
\\end{aligned}`,
    poroPrompt:
      '请推导投机采样期望接受长度 (1 - α^{γ+1})/(1 - α) 的几何级数闭式解，并给出给定代价比 c=0.05 与接受率 α=0.8 时的最优前瞻步数 γ。',
    tensorShapes: ['alpha: [A]', 'gamma: [1, G]', 'E_tau, speedup: [A, G]'],
    pytorchCode: `import torch

def speculative_speedup_grid(
    alpha: torch.Tensor,   # [A, 1] 草稿单步接受率 α ∈ (0, 1)
    gamma: torch.Tensor,   # [1, G] 候选前瞻步数 γ ∈ N+
    cost_ratio: float = 0.05,
):
    # 闭式期望步长 E[τ] = (1 - α^(γ+1)) / (1 - α)
    expected_tokens = (1.0 - alpha.pow(gamma + 1.0)) / (1.0 - alpha).clamp(min=1e-6)  # [A, G]
    wall_cost = gamma * cost_ratio + 1.0                                              # [1, G]
    speedup = expected_tokens / wall_cost                                             # [A, G]
    best_idx = speedup.argmax(dim=-1)                                                 # [A]
    return expected_tokens, speedup, best_idx`,
    labPythonCode: `# 投机采样闭式期望步长 E[τ] 与端到端加速比网格搜索
# 张量形状: alphas [3], gammas [6], speedup [3, 6]
alphas = [0.65, 0.80, 0.90]
gammas = [2, 4, 5, 6, 8, 10]
cost_ratio = 0.05  # T_draft / T_target

for alpha in alphas:
    best = (0.0, 0, 0.0)
    row = []
    for g in gammas:
        e_tau = (1.0 - alpha ** (g + 1)) / (1.0 - alpha)
        sp = e_tau / (g * cost_ratio + 1.0)
        row.append(f"γ={g}:{sp:.2f}x")
        if sp > best[0]:
            best = (sp, g, e_tau)
    print(f"α={alpha:.2f} | best γ={best[1]:>2} -> E[τ]={best[2]:.2f} tok, Speedup={best[0]:.2f}x | " + " ".join(row))`,
  },
];

/**
 * 机器学习 / 强化学习高频符号与多行推导快捷面板
 */
export const FORMULA_SNIPPETS: FormulaSnippet[] = [
  // calculus
  { id: 'grad', label: '∇_θ', hint: '参数梯度', latex: '\\nabla_{\\theta} ', group: 'calculus' },
  {
    id: 'partial',
    label: '∂L/∂θ',
    hint: '偏导数',
    latex: '\\frac{\\partial \\mathcal{L}}{\\partial \\theta}',
    group: 'calculus',
  },
  { id: 'sum', label: '∑', hint: '连加求和', latex: '\\sum_{i=1}^{N} ', group: 'calculus' },
  { id: 'prod', label: '∏', hint: '连乘积', latex: '\\prod_{t=1}^{T} ', group: 'calculus' },
  { id: 'int', label: '∫', hint: '定积分', latex: '\\int_{a}^{b} f(x)\\,\\mathrm{d}x', group: 'calculus' },
  { id: 'lim', label: 'lim', hint: '极限', latex: '\\lim_{n \\to \\infty} ', group: 'calculus' },

  // rl
  {
    id: 'expectation',
    label: 'E[·]',
    hint: '轨迹期望',
    latex: '\\mathbb{E}_{\\tau \\sim \\pi_{\\theta}}\\left[ \\, \\right]',
    group: 'rl',
  },
  {
    id: 'kl',
    label: 'D_KL',
    hint: 'KL 散度',
    latex: 'D_{\\mathrm{KL}}\\!\\left(\\pi_{\\theta} \\,\\|\\, \\pi_{\\text{ref}}\\right)',
    group: 'rl',
  },
  {
    id: 'argmax',
    label: 'argmax',
    hint: '最大自变量',
    latex: '\\arg\\max_{a \\in \\mathcal{A}} ',
    group: 'rl',
  },
  {
    id: 'softmax',
    label: 'softmax',
    hint: 'Softmax 概率',
    latex: '\\mathrm{softmax}\\!\\left(\\frac{QK^{\\top}}{\\sqrt{d_k}}\\right)',
    group: 'rl',
  },
  {
    id: 'clip',
    label: 'clip',
    hint: 'PPO 截断函数',
    latex: '\\mathrm{clip}\\!\\left(r_t(\\theta),\\, 1-\\epsilon,\\, 1+\\epsilon\\right)',
    group: 'rl',
  },
  {
    id: 'cond-prob',
    label: 'π(a|s)',
    hint: '条件策略概率',
    latex: '\\pi_{\\theta}(a_t \\mid s_t)',
    group: 'rl',
  },

  // matrix
  { id: 'trace', label: 'Tr(·)', hint: '矩阵迹', latex: '\\mathrm{Tr}\\!\\left(A^{\\top} B\\right)', group: 'matrix' },
  { id: 'fro-norm', label: '‖W‖_F', hint: 'Frobenius 范数', latex: '\\|\\mathbf{W}\\|_F', group: 'matrix' },
  { id: 'l2-norm', label: '‖x‖_2', hint: 'L2 范数', latex: '\\|\\mathbf{x}\\|_2^2', group: 'matrix' },
  { id: 'real-mat', label: 'ℝ^{m×n}', hint: '实矩阵空间', latex: '\\mathbb{R}^{m \\times n}', group: 'matrix' },
  { id: 'transpose', label: 'A^⊤', hint: '矩阵转置', latex: 'A^{\\top}', group: 'matrix' },
  { id: 'hadamard', label: '⊙ / ⊗', hint: '逐元素 / 克罗内克积', latex: '\\odot ', group: 'matrix' },

  // structure
  {
    id: 'piecewise',
    label: '分段函数',
    hint: 'Piecewise cases',
    latex: `f(x) = \\begin{cases}
x, & x > 0 \\\\
\\alpha (e^x - 1), & x \\le 0
\\end{cases}`,
    group: 'structure',
  },
  {
    id: 'aligned',
    label: '多行推导',
    hint: 'aligned 等号对齐',
    latex: `\\begin{aligned}
\\mathcal{L}(\\theta) &= \\mathbb{E}_{x \\sim p_{\\text{data}}} \\left[ -\\log p_{\\theta}(x) \\right] \\\\[4pt]
&= H(p_{\\text{data}}) + D_{\\mathrm{KL}}(p_{\\text{data}} \\,\\|\\, p_{\\theta})
\\end{aligned}`,
    group: 'structure',
  },
  {
    id: 'bmatrix',
    label: '方括号矩阵',
    hint: '2×2 bmatrix',
    latex: `\\begin{bmatrix}
a_{11} & a_{12} \\\\
a_{21} & a_{22}
\\end{bmatrix}`,
    group: 'structure',
  },
  {
    id: 'underbrace',
    label: '下括号批注',
    hint: 'underbrace 解释项',
    latex: '\\underbrace{r_t(\\theta) \\hat{A}_t}_{\\text{策略梯度项}} - \\underbrace{\\beta D_{\\mathrm{KL}}}_{\\text{信任域约束}}',
    group: 'structure',
  },
];

export function getMermaidTemplateById(id?: string | null): MermaidTemplate | undefined {
  if (!id) return undefined;
  return MERMAID_TEMPLATES.find((t) => t.id === id);
}

export function getFormulaPresetById(id?: string | null): FormulaPreset | undefined {
  if (!id) return undefined;
  return FORMULA_PRESETS.find((p) => p.id === id);
}

export function normalizeStudioMode(raw?: string | null): StudioMode {
  return raw === 'formula' ? 'formula' : 'mermaid';
}

/**
 * UTF-8 安全的 URL-Safe Base64 编解码（带 `u:` 前缀，向后兼容直接明文 query）。
 */
export function encodeStudioSource(src: string): string {
  const bytes = new TextEncoder().encode(src);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  const urlSafe = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `u:${urlSafe}`;
}

export function decodeStudioSource(encoded: string): string {
  if (!encoded) return '';
  if (!encoded.startsWith('u:')) {
    return encoded;
  }
  try {
    const raw = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/');
    const pad = raw.length % 4 === 0 ? '' : '='.repeat(4 - (raw.length % 4));
    const padded = raw + pad;
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf-8');
  } catch {
    return encoded;
  }
}

export const MAX_SHARE_URL_LENGTH = 6000;

export function buildStudioShareUrl(
  origin: string,
  mode: StudioMode,
  src: string,
): { url: string; tooLong: boolean } {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('mode', mode);
  params.set('src', encodeStudioSource(src));
  const url = `${cleanOrigin}/studio?${params.toString()}`;
  return {
    url,
    tooLong: url.length > MAX_SHARE_URL_LENGTH,
  };
}

/**
 * 解析 Mermaid 渲染异常，提取友好报错提示与定位行号。
 */
export function parseMermaidError(err: unknown): { message: string; line: number | null } {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err && typeof err === 'object' && 'str' in err
          ? String((err as { str?: unknown }).str || '')
          : 'Mermaid 语法解析失败';

  const cleaned = raw.replace(/\s+/g, ' ').trim() || 'Mermaid 语法解析失败';
  const lineMatch =
    cleaned.match(/Parse error on line (\d+)/i) ||
    cleaned.match(/line\s+(\d+)/i) ||
    cleaned.match(/第\s*(\d+)\s*行/);
  const line = lineMatch ? Number.parseInt(lineMatch[1], 10) : null;

  const concise = cleaned.length > 220 ? `${cleaned.slice(0, 217)}...` : cleaned;
  return {
    message: concise,
    line: Number.isFinite(line) && line !== null && line > 0 ? line : null,
  };
}

/**
 * 为下载 `.svg` 或光栅化 2x `.png` 规范化独立 SVG 文本：
 * - 补齐 xmlns / xmlns:xlink
 * - 从 viewBox 或宽高属性推导出明确像素尺寸，避免无宽高 SVG 导出模糊或裁切
 * - 按画布底色按需注入纯白或深色学术背景矩形
 */
export function prepareStandaloneSvg(
  svgHtml: string,
  backdrop: CanvasBackdrop,
): { svgText: string; width: number; height: number } {
  const trimmed = (svgHtml || '').trim();
  if (!trimmed) {
    return { svgText: '', width: 800, height: 480 };
  }

  let width = 0;
  let height = 0;

  const viewBoxMatch = trimmed.match(/viewBox=["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*["']/i);
  let vbX = 0;
  let vbY = 0;
  if (viewBoxMatch) {
    vbX = Number.parseFloat(viewBoxMatch[1]) || 0;
    vbY = Number.parseFloat(viewBoxMatch[2]) || 0;
    width = Number.parseFloat(viewBoxMatch[3]) || 0;
    height = Number.parseFloat(viewBoxMatch[4]) || 0;
  }

  if (width <= 0 || height <= 0) {
    const wMatch = trimmed.match(/\bwidth=["']([\d.]+)(?:px)?["']/i);
    const hMatch = trimmed.match(/\bheight=["']([\d.]+)(?:px)?["']/i);
    if (wMatch) width = Number.parseFloat(wMatch[1]) || 0;
    if (hMatch) height = Number.parseFloat(hMatch[1]) || 0;
  }

  width = Math.max(240, Math.ceil(width || 960));
  height = Math.max(160, Math.ceil(height || 540));

  const bgFill = backdrop === 'dark' ? '#0f172a' : '#ffffff';

  const normalized = trimmed.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let nextAttrs = attrs;
    if (!/\bxmlns=/.test(nextAttrs)) {
      nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
    }
    if (!/\bxmlns:xlink=/.test(nextAttrs)) {
      nextAttrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
    }
    if (/\bwidth=/.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\bwidth=["'][^"']*["']/i, `width="${width}"`);
    } else {
      nextAttrs += ` width="${width}"`;
    }
    if (/\bheight=/.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\bheight=["'][^"']*["']/i, `height="${height}"`);
    } else {
      nextAttrs += ` height="${height}"`;
    }
    if (!/\bviewBox=/i.test(nextAttrs)) {
      nextAttrs += ` viewBox="0 0 ${width} ${height}"`;
    }
    const bgRect = `<rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="${bgFill}" />`;
    return `<svg${nextAttrs}>${bgRect}`;
  });

  return { svgText: normalized, width, height };
}

export function wrapMermaidMarkdown(code: string): string {
  return `\`\`\`mermaid\n${code.trim()}\n\`\`\``;
}

export function wrapLatexMarkdown(latex: string): string {
  return `$$\n${latex.trim()}\n$$`;
}

export function buildPoroDiagramPrompt(idea: string, currentCode: string): string {
  const cleanedIdea = idea.trim();
  if (cleanedIdea) {
    return [
      '请把下面这段系统架构文字构想直接转换为合法的 Mermaid 图代码（使用 flowchart LR/TD、sequenceDiagram 或 stateDiagram-v2，所有含括号/特殊字符的节点标签务必用双引号包裹，并用 ```mermaid 代码块输出，再附 3 条架构关键说明）：',
      '',
      cleanedIdea,
    ].join('\n');
  }
  const snippet = currentCode.trim().slice(0, 900);
  return [
    '请帮我审阅并优化下面这份 Mermaid 系统架构图（指出可补充的数据流瓶颈/容错边界，并给出可直接粘贴回架构图工坊的增强版 ```mermaid 代码）：',
    '',
    '```mermaid',
    snippet,
    '```',
  ].join('\n');
}

export function buildPoroFormulaPrompt(latex: string, title?: string): string {
  const heading = title ? `「${title}」` : '下面这段公式';
  return [
    `请帮我从直觉含义、关键变量维度、逐步代数推导和工程实现踩坑四个角度拆解${heading}：`,
    '',
    '$$',
    latex.trim().slice(0, 900),
    '$$',
  ].join('\n');
}

/**
 * 构建公式算法一键送入 `/lab` 浏览器 Python 沙箱运行的直达链接（携带 `lang=python&code=...`）。
 */
export function buildFormulaLabUrl(
  preset: Pick<FormulaPreset, 'id' | 'labPythonCode'>,
): string {
  return buildCodeLabUrl(preset.labPythonCode, 'python', `studio:${preset.id}`);
}
