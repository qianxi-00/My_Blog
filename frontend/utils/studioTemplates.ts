/**
 * Wave 7 科研架构图与数学公式实时工坊（/studio）内置模板、符号库与纯函数工具集。
 * 零外部依赖，可在浏览器与 Vitest / Node 环境中直接复用。
 */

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

export type FormulaCategory = 'rl' | 'optimization' | 'attention' | 'retrieval';

export interface FormulaPreset {
  id: string;
  title: string;
  subtitle: string;
  category: FormulaCategory;
  tags: string[];
  intuition: string;
  latex: string;
  poroPrompt: string;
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
};

export const FORMULA_SNIPPET_GROUPS: Array<{ id: FormulaSnippetGroup; label: string }> = [
  { id: 'calculus', label: '梯度与微积分' },
  { id: 'rl', label: '强化学习 / 概率' },
  { id: 'matrix', label: '矩阵与范数' },
  { id: 'structure', label: '多行与分段结构' },
];

/**
 * 10 套 2026 AI 系统工程精品 Mermaid 架构模板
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
];

/**
 * 8 个经典机器学习 / 强化学习 / 系统工程数学公式推导模板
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
