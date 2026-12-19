/**
 * 五大 AI 教学专栏通关认证统考与赛博学术荣誉证书引擎（Wave 14）。
 *
 * 设计原则：
 * 1. 零外部依赖、零服务端写库：内置 5 大专栏 × 12 题（共 60 道高区分度结构化权威保底题库），
 *    并可与 `/api/v1/deck/cards` 卡组智能融合，确保离线或任意卡组规模下均能 0 报错稳定组出 12 题。
 * 2. 严格覆盖三维度考察：核心数学公式辨析（formula）、系统架构选型权衡（architecture）、工程踩坑反模式诊断（antipattern）。
 * 3. 通关认证与安全证书：得分 >= 80%（>= 10/12）自动签发确定性防伪指纹（DL-YYYY-XXXX），
 *    持久化至 localStorage['devlog:curriculum-certs:v1']（损坏 JSON 自动自愈），
 *    生成严格 XML 转义、无 foreignObject 的赛博学术荣誉证书 SVG 与 2× Retina PNG 导出。
 */

import {
  FlashcardItem,
  extractCardCoreConclusion,
  formatLocalDateKey,
  triggerTextFileDownload,
} from './srsScheduler';

export type CoreCurriculumTrackId =
  | 'embodied-zero-to-vla'
  | 'agent-engineering'
  | 'llm-arch-inference'
  | 'rl-post-training'
  | 'multimodal-world-models';

export type ExamTrackId = CoreCurriculumTrackId | 'grand-master';

export type ExamQuestionDimension = 'formula' | 'architecture' | 'antipattern';

export type ExamOptionLabel = 'A' | 'B' | 'C' | 'D';

export const EXAM_OPTION_LABELS: readonly ExamOptionLabel[] = ['A', 'B', 'C', 'D'] as const;

export const EXAM_QUESTION_COUNT = 12;
export const EXAM_DURATION_SECONDS = 15 * 60; // 15 分钟限时统考
export const EXAM_PASS_THRESHOLD_PCT = 80;
export const EXAM_PASS_MIN_CORRECT = 10;
export const CURRICULUM_CERTS_STORAGE_KEY = 'devlog:curriculum-certs:v1';
export const DEFAULT_CERT_HOLDER_NAME = 'DevLog AI Researcher';

export const EXAM_DIMENSION_META: Record<
  ExamQuestionDimension,
  { label: string; shortLabel: string; english: string }
> = {
  formula: {
    label: '核心数学公式辨析',
    shortLabel: '数学公式',
    english: 'MATH & THEORY',
  },
  architecture: {
    label: '系统架构选型权衡',
    shortLabel: '架构权衡',
    english: 'ARCHITECTURE',
  },
  antipattern: {
    label: '工程踩坑反模式诊断',
    shortLabel: '反模式诊断',
    english: 'ANTI-PATTERNS',
  },
};

export interface ExamTrackSpec {
  id: ExamTrackId;
  title: string;
  englishTitle: string;
  shortLabel: string;
  tagline: string;
  lessonCount: number;
  accentHex: string;
  secondaryHex: string;
  badgeSlug: string;
  certCodePrefix: string;
  isGrandMaster?: boolean;
}

export const CURRICULUM_EXAM_TRACKS: readonly ExamTrackSpec[] = [
  {
    id: 'embodied-zero-to-vla',
    title: '具身智能与 VLA',
    englishTitle: 'Embodied AI & Vision-Language-Action Systems',
    shortLabel: '具身智能',
    tagline: '6-DoF 坐标变换、ACT 动作分块、Diffusion Policy、Sim2Real 与 π0 快慢脑分层控制',
    lessonCount: 12,
    accentHex: '#38BDF8',
    secondaryHex: '#6366F1',
    badgeSlug: 'Embodied_VLA',
    certCodePrefix: 'VLA',
  },
  {
    id: 'agent-engineering',
    title: 'Agent 系统工程',
    englishTitle: 'Production Agentic Systems & Harness Engineering',
    shortLabel: 'Agent 工程',
    tagline: 'ReAct 状态机、MCP 协议、Context Rot 防治、MicroVM 沙盒隔离与确定性 Harness 闸门',
    lessonCount: 12,
    accentHex: '#A78BFA',
    secondaryHex: '#EC4899',
    badgeSlug: 'Agent_Engineering',
    certCodePrefix: 'AGT',
  },
  {
    id: 'llm-arch-inference',
    title: '大模型架构与推理加速',
    englishTitle: 'Modern LLM Architecture & High-Throughput Inference',
    shortLabel: '大模型推理',
    tagline: 'Roofline 带宽墙、DeepSeek MLA 矩阵吸收、MoE 负载均衡、PagedAttention 与 PD 分离',
    lessonCount: 11,
    accentHex: '#34D399',
    secondaryHex: '#0EA5E9',
    badgeSlug: 'LLM_Inference',
    certCodePrefix: 'LLM',
  },
  {
    id: 'rl-post-training',
    title: '强化学习与后训练对齐',
    englishTitle: 'Reinforcement Learning & Post-Training Alignment',
    shortLabel: 'RL 后训练',
    tagline: 'Bellman 最优、GAE/PPO 裁剪、DPO 隐式奖励、GRPO 组内相对优势与 RLVR 推理涌现',
    lessonCount: 11,
    accentHex: '#F59E0B',
    secondaryHex: '#F43F5E',
    badgeSlug: 'RL_Post_Training',
    certCodePrefix: 'RLP',
  },
  {
    id: 'multimodal-world-models',
    title: '多模态与世界模型',
    englishTitle: 'Multimodal Understanding, Generation & World Models',
    shortLabel: '多模态与世界模型',
    tagline: 'ViT/SigLIP 跨模态对齐、AnyRes 动态高分、Flow Matching/DiT、3D VAE 与 V-JEPA 世界模型',
    lessonCount: 10,
    accentHex: '#22D3EE',
    secondaryHex: '#14B8A6',
    badgeSlug: 'Multimodal_World_Models',
    certCodePrefix: 'MMW',
  },
  {
    id: 'grand-master',
    title: '全栈综合宗师统考',
    englishTitle: 'Full-Stack AI Systems Grand Master Certification',
    shortLabel: '全栈宗师',
    tagline: '横跨五大专栏 56 讲核心硬核考点：公式推导 × 系统架构 × 生产级反模式全栈终极验收',
    lessonCount: 56,
    accentHex: '#FBBF24',
    secondaryHex: '#38BDF8',
    badgeSlug: 'AI_Grand_Master',
    certCodePrefix: 'GMS',
    isGrandMaster: true,
  },
] as const;

export const CORE_TRACK_IDS: readonly CoreCurriculumTrackId[] = [
  'embodied-zero-to-vla',
  'agent-engineering',
  'llm-arch-inference',
  'rl-post-training',
  'multimodal-world-models',
] as const;

const TRACK_MAP = new Map<ExamTrackId, ExamTrackSpec>(
  CURRICULUM_EXAM_TRACKS.map((t) => [t.id, t]),
);

export function isValidExamTrackId(value: string | null | undefined): value is ExamTrackId {
  if (!value) return false;
  return TRACK_MAP.has(value as ExamTrackId);
}

export function getExamTrackSpec(trackId: ExamTrackId): ExamTrackSpec {
  return TRACK_MAP.get(trackId) ?? CURRICULUM_EXAM_TRACKS[0];
}

export interface ExamOption {
  label: ExamOptionLabel;
  text: string;
  isCorrect: boolean;
}

export interface ExamQuestion {
  id: string;
  trackId: CoreCurriculumTrackId;
  dimension: ExamQuestionDimension;
  dimensionLabel: string;
  difficulty: 'intermediate' | 'advanced';
  prompt: string;
  options: ExamOption[];
  correctIndex: number;
  explanation: string;
  keyTakeaway: string;
  source: 'bank' | 'deck';
  sourceUrl?: string | null;
  sourceTitle?: string;
  tags: string[];
}

interface RawBankQuestion {
  id: string;
  trackId: CoreCurriculumTrackId;
  dimension: ExamQuestionDimension;
  difficulty: 'intermediate' | 'advanced';
  prompt: string;
  correct: string;
  distractors: [string, string, string];
  explanation: string;
  keyTakeaway: string;
  tags: string[];
}

export interface ExamDimensionScore {
  dimension: ExamQuestionDimension;
  label: string;
  total: number;
  correct: number;
  pct: number;
  stars: number; // 1..5
}

export interface ExamQuestionResult {
  question: ExamQuestion;
  selectedIndex: number | null;
  isCorrect: boolean;
}

export interface CurriculumCertificateRecord {
  certId: string;
  trackId: ExamTrackId;
  trackTitle: string;
  englishTitle: string;
  holderName: string;
  scorePct: number;
  correctCount: number;
  totalCount: number;
  gradeTier: string;
  issuedDate: string;
  issuedAtMs: number;
  elapsedSeconds: number;
  dimensions: ExamDimensionScore[];
}

export interface ExamEvaluationResult {
  trackId: ExamTrackId;
  totalCount: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  scorePct: number;
  passed: boolean;
  gradeTier: string;
  elapsedSeconds: number;
  dimensions: ExamDimensionScore[];
  perQuestionResults: ExamQuestionResult[];
  wrongItems: ExamQuestionResult[];
  certificate: CurriculumCertificateRecord | null;
}

export type CurriculumCertStore = Partial<Record<ExamTrackId, CurriculumCertificateRecord>>;

// ============================================================================
// 内置权威保底题库：5 大核心专栏 × 12 题（每专栏 4 公式 + 4 架构 + 4 反模式 = 60 题）
// ============================================================================

const BUILTIN_RAW_BANK: readonly RawBankQuestion[] = [
  // --------------------------------------------------------------------------
  // Track 1: embodied-zero-to-vla (具身智能与 VLA)
  // --------------------------------------------------------------------------
  {
    id: 'vla-f1',
    trackId: 'embodied-zero-to-vla',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '在 3D 机械臂坐标变换中，已知相机到基座外参齐次矩阵为 $T_{base\\leftarrow cam}$，物体在相机系齐次坐标为 $p_{cam}$，则基座系坐标 $p_{base}$ 与串联旋转矩阵的正确关系是？',
    correct: '$p_{base} = T_{base\\leftarrow cam}\\, p_{cam}$，且旋转子矩阵满足正交性 $R^T R = I, \\det(R)=+1$',
    distractors: [
      '$p_{base} = p_{cam}^T T_{base\\leftarrow cam}$，旋转子矩阵只需满足迹 $\\mathrm{tr}(R)=3$',
      '$p_{base} = T_{base\\leftarrow cam}^{-1}\\, p_{cam}$，且齐次矩阵的平移项必须与旋转矩阵交换律成立',
      '$p_{base} = T_{base\\leftarrow cam} + p_{cam}$，用欧拉角直接线性相加即可避免万向锁',
    ],
    explanation: '齐次变换矩阵左乘列向量完成刚体坐标变换 $p_{base} = T_{base\\leftarrow cam} p_{cam}$，其中旋转部分属于特殊正交群 $SO(3)$，严格满足 $R^T R = I$ 且 $\\det(R)=+1$。',
    keyTakeaway: '坐标变换遵循左乘链式法则，刚体旋转矩阵属于正交群 SO(3)。',
    tags: ['6-DoF', '坐标变换', 'SO(3)'],
  },
  {
    id: 'vla-f2',
    trackId: 'embodied-zero-to-vla',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '单步行为克隆（Behavior Cloning）若每步产生独立小误差 $\\epsilon$，在任务长度 $T$ 步内的累积轨迹偏差量级与 Action Chunking（块长 $k$）的改善本质是？',
    correct: '单步 BC 误差因协变量偏移呈 $O(\\epsilon T^2)$ 级放大；Action Chunking 将有效决策步数压至 $T/k$，显著压缩累积漂移',
    distractors: [
      '单步 BC 误差按中心极限定理呈 $O(\\epsilon \\sqrt{T})$ 抵消，Action Chunking 仅用于降低显存',
      '单步 BC 误差恒为 $O(\\epsilon)$ 无关步长，Action Chunking 反而因开环预测增大误差',
      '单步 BC 误差为 $O(\\epsilon \\log T)$，Action Chunking 通过增加随机噪声打破分布偏移',
    ],
    explanation: 'Ross 等人的理论表明模仿学习的协变量偏移使误差随时间步二次增长 $O(\\epsilon T^2)$；ACT 一次预测 $k$ 步动作块（配合时间集成），将重规划决策点减少 $k$ 倍，有效抑制累积漂移。',
    keyTakeaway: 'BC 协变量偏移导致 O(εT²) 误差累积，动作分块把有效视界压缩 k 倍。',
    tags: ['ACT', 'Behavior Cloning', 'Action Chunking'],
  },
  {
    id: 'vla-f3',
    trackId: 'embodied-zero-to-vla',
    dimension: 'formula',
    difficulty: 'advanced',
    prompt: '在 ACT 策略训练中，引入 CVAE 编码器把人类遥操作的多样演示压缩为潜变量 $z$，其优化目标 ELBO 中包含 $\\beta \\cdot D_{KL}(q_\\phi(z|a, s) \\parallel \\mathcal{N}(0, I))$ 的核心数学作用是？',
    correct: '约束潜空间分布对齐标准正态先验，使推理阶段无需编码器即可设 $z=0$ 稳定解码出一致的动作块',
    distractors: [
      '最大化后验分布方差，确保推理阶段每次从均匀分布随机采样不同机械臂轨迹',
      '替代动作回归的 L1 损失，使策略完全在无监督状态下学习关节力矩',
      '强制动作块的二阶导数为零，从而在数学上等价于经典 PID 微分项',
    ],
    explanation: 'KL 正则项把训练期编码的风格潜变量 $z$ 拉向标准正态 $\\mathcal{N}(0, I)$，这样在部署测试期（没有未来真值动作可编码时）只需取先验均值 $z=0$ 即可稳定输出高质量动作块。',
    keyTakeaway: 'CVAE 的 KL 项对齐标准正态先验，保证推理期 z=0 确定性解码。',
    tags: ['ACT', 'CVAE', 'KL散度'],
  },
  {
    id: 'vla-f4',
    trackId: 'embodied-zero-to-vla',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: 'OpenVLA 将连续动作维度（如末端位移 $\\Delta x \\in [-0.05, +0.05]\\text{m}$）按 256 桶均匀/分位数离散化为 Token 时，若用最尾部的 256 个词表 ID 表示，其单步量化分辨率与核心代价是？',
    correct: '每桶分辨率约 $0.00039\\text{m}$（$1/255$ 区间宽），但自回归逐维输出 7 个动作 Token 限制了高频控制频率',
    distractors: [
      '量化分辨率与词表总大小成反比，因此词表越大控制精度越高且推理零延迟',
      '离散化后动作天然具备 $C^2$ 连续可微性，可直接用于解析逆运动学求导',
      '每个动作 Token 同时编码全部 7 个自由度，因此单次前向只需生成 1 个 Token',
    ],
    explanation: '将 $[-0.05, +0.05]$ 切分为 256 桶后步长约 $0.1/255 \\approx 0.39\\text{mm}$；但 7 自由度需串行自回归解码 7 个 Token（大主干 7B 下仅 ~5Hz），难以满足 50Hz 灵巧控制。',
    keyTakeaway: 'OpenVLA 256 桶离散化易复用 VLM 主干，但自回归串行解码制约控制频率。',
    tags: ['OpenVLA', 'Action Token', '量化'],
  },
  {
    id: 'vla-a1',
    trackId: 'embodied-zero-to-vla',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '面对桌面上有障碍物、示范集一半从左侧绕行（$y=+0.15\\text{m}$）一半从右侧绕行（$y=-0.15\\text{m}$）的多峰抓取任务，应优先选用哪种动作头架构？',
    correct: 'Diffusion Policy 或 Flow Matching 动作头，直接对多峰连续条件分布采样单一合法轨迹',
    distractors: [
      '标准 MLP + MSE 均方误差回归头，直接拟合所有示范轨迹的最小二乘均值',
      '增大 BatchNorm 动量的单步全连接分类头，对左右轨迹做加权平均插值',
      '仅提高经典 PID 控制器的比例增益 $K_p$，依靠硬件力矩强行突破障碍物',
    ],
    explanation: '多峰分布下 MSE 回归的理论最优解是条件期望（$y=0.0\\text{m}$），会导致机械臂直撞障碍物；Diffusion / Flow Matching 能从噪声迭代去噪到某一清晰单峰模式。',
    keyTakeaway: '多峰动作分布绝不能用 MSE 回归均值，须采用 Diffusion/Flow Matching 生成式策略。',
    tags: ['Diffusion Policy', 'Flow Matching', '多峰分布'],
  },
  {
    id: 'vla-a2',
    trackId: 'embodied-zero-to-vla',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: 'π0（VLM 主干 + Flow Matching Action Expert）与 Helix/GR00T 类快慢脑（System 2 / System 1）分层架构相比纯自回归离散 VLA，最核心的架构收益是什么？',
    correct: '慢脑 VLM 以 2–5Hz 提供高层语义与视觉理解，快脑轻量连续流匹配专家以 50Hz 输出平滑动作块，兼顾语义泛化与高频灵巧控制',
    distractors: [
      '彻底移除视觉语言主干，只保留 300M CNN 处理关节编码器从而无需任何语言指令',
      '将全部控制循环迁至云端 70B 大模型同步等待 HTTP 响应，简化本地硬件算力',
      '把连续关节速度强制量化为 16 档二值脉冲，以此换取 1000Hz 通信频率',
    ],
    explanation: '快慢脑解耦打破了大模型推理延迟与机器人高频控制间的矛盾：System 2 共享 KV/语义特征给 System 1 的轻量 Flow Matching Expert，实现 50Hz 连续丝滑轨迹。',
    keyTakeaway: '快慢脑架构以 KV/特征桥接高层慢推理与 50Hz 高频连续流匹配执行。',
    tags: ['pi0', '快慢脑', 'System1/System2'],
  },
  {
    id: 'vla-a3',
    trackId: 'embodied-zero-to-vla',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '为何 Isaac Lab / MJX 等现代 GPU 并行仿真器训练四足机器人步态时能将数周真机训练压缩至 20–30 分钟？',
    correct: '在单张 GPU 显存内并行步进数千（如 4096）个物理环境张量，并与 PPO 策略更新零 CPU 拷贝直连，实现 10⁵+ steps/s 吞吐',
    distractors: [
      '完全关闭刚体碰撞检测与摩擦动力学计算，仅靠运动学插值生成动画帧',
      '通过将仿真时间步长放大至 1 秒每步，直接跳过高频姿态平衡约束',
      '在 CPU 端起 4096 个独立 Docker 容器并通过 HTTP 轮询同步关节状态',
    ],
    explanation: 'GPU 原生张量化物理引擎把观测、物理步进和策略网络全留在同一块显存里，避免 PCIe CPU-GPU 拷贝瓶颈，吞吐量可达每秒数十万步。',
    keyTakeaway: 'GPU 显存内张量化并行物理 + 零拷贝直连 RL 更新是高吞吐仿真的关键。',
    tags: ['Isaac Lab', 'MuJoCo', '并行仿真'],
  },
  {
    id: 'vla-a4',
    trackId: 'embodied-zero-to-vla',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '在 Sim2Real 迁移中，特权教师蒸馏（RMA / Teacher-Student Distillation）相比单纯加大域随机化范围的核心优势是什么？',
    correct: '教师先利用仿真特权状态（精确摩擦、质心、地形）学出高上限最优策略，再蒸馏给仅看历史本体+相机观测的学生，避免盲目保守策略',
    distractors: [
      '让学生策略在真机运行时继续读取仿真器内部的地面摩擦真值传感器',
      '完全无需对真机进行任何标定或安全限幅，教师权重可直接零修改上真机',
      '用更小分辨率的 RGB 图像替代全部关节编码器，降低机械臂硬件成本',
    ],
    explanation: '过度宽泛的域随机化常导致无记忆策略退化为极度保守的“平均步态”；教师-学生蒸馏让学生从历史观测序列隐式推断当前环境动力学参数，兼顾鲁棒性与性能上限。',
    keyTakeaway: '特权教师先学高上限策略，学生借历史观测隐式辨识物理参数。',
    tags: ['Sim2Real', 'RMA', '教师蒸馏'],
  },
  {
    id: 'vla-p1',
    trackId: 'embodied-zero-to-vla',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】某团队仿真中抓取成功率 99%，一部署到桌面真机机械臂就高频抖动并打翻杯子。日志显示策略推理 + 相机传输耗时 45ms，而仿真里观测到执行延迟为 0ms。最直接的根因与修复是？',
    correct: '忽略了执行器与感知链路的真实控制延迟（Latency Gap）；应在仿真域随机化中注入 20–60ms 观测/动作延迟并配合动作块时间集成',
    distractors: [
      '仿真器渲染帧率过高导致模型过拟合，把真机相机降频到 1fps 即可消除抖动',
      '策略网络参数量过小，直接换成 70B 纯文本模型即可消除机械臂延迟抖动',
      '机械臂底座重量过轻，给桌面粘贴反光贴纸即可解决控制相位滞后',
    ],
    explanation: '控制闭环中的延迟会引入相位滞后导致振荡失稳；Sim2Real 必须在仿真中显式建模通信/推理延迟并随机化，同时配合动作分块平滑执行。',
    keyTakeaway: '忽略控制链路延迟是 Sim2Real 真机高频抖动的头号隐形杀手。',
    tags: ['Sim2Real', '延迟抖动', '反模式'],
  },
  {
    id: 'vla-p2',
    trackId: 'embodied-zero-to-vla',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】使用 LeRobot 采集 50 条双臂遥操作数据训练 ACT 策略时，团队把所有 50 条轨迹中每 10 帧随机抽取 1 帧作为验证集，验证 Loss 极低但真机完全失败。该评测流水线犯了什么典型错误？',
    correct: '按帧随机切分导致严重的时序数据泄漏（相邻帧几乎同图同动作），应按完整 Episode 粒度划分训练/验证集并采用闭环成功率评测',
    distractors: [
      'Parquet 格式压缩了浮点数精度，必须改用纯文本 CSV 存储每帧 RGB 像素',
      '30fps 采集频率太高，必须把所有视频抽帧至 0.5fps 再训练双臂协调动作',
      'ACT 不能使用验证集，必须把全部数据重复训练 5000 个 Epoch 直到 Loss 为 0',
    ],
    explanation: '30fps 连续视频中第 t 帧与第 t+1 帧高度相似，按帧切分验证集等于把答案泄给模型；模仿学习必须按 Episode 划分并在仿真/真机做闭环 rollout 评测。',
    keyTakeaway: '具身数据切分必须按 Episode 粒度隔离，离线帧级 MSE 极易掩盖闭环崩塌。',
    tags: ['LeRobot', '数据泄漏', '闭环评测'],
  },
  {
    id: 'vla-p3',
    trackId: 'embodied-zero-to-vla',
    dimension: 'antipattern',
    difficulty: 'advanced',
    prompt: '【反模式诊断】直接将端到端 VLA 策略输出的目标关节角无保护地写入真实机械臂伺服驱动器，当模型在分布外光线突变时输出跳变指令，最危险的工程隐患及必配护栏是？',
    correct: '突发大位移指令会引起机械臂猛烈碰撞与电机过载；必须在底层固件/控制环加装硬性关节限位、速度/加速度斜坡限幅、碰撞力矩急停（如 15N 阈值）',
    distractors: [
      '只需在 VLA 的系统 Prompt 里加上“请温柔移动不要撞坏桌子”即可确保物理安全',
      '仅把相机分辨率提高到 4K 即可杜绝神经网络产生分布外异常动作输出',
      '关闭机械臂的力矩传感器反馈，避免误触发安全停机影响演示流畅度',
    ],
    explanation: '概率神经网络无法提供物理安全保证，真机部署必须在确定性底层控制器中设立独立于 AI 模型的安全护栏（关节限位、速度限幅、力矩急停与物理急停拍钮）。',
    keyTakeaway: '物理安全护栏必须下沉在确定性底层控制环，绝不能只靠 Prompt 或模型自控。',
    tags: ['安全护栏', '力矩限幅', '真机部署'],
  },
  {
    id: 'vla-p4',
    trackId: 'embodied-zero-to-vla',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】在动作条件物理世界模型（Action-Conditioned World Model）规划抓推牛奶盒时，模型仅根据像素级自回归续写 60 帧来评估动作收益，结果频繁误判。核心缺陷在于？',
    correct: '长时程像素级自回归预测易产生误差漂移与物体物理幻觉（如物体凭空变形/穿模），需结合短视界滚动重规划（MPC）或隐空间物理约束/价值校验',
    distractors: [
      '像素级视频模型帧率太高，把 60 帧延长到 600 帧自回归预测即可消除累积漂移',
      '世界模型不应该接收候选动作条件，应当无条件生成随机视频再事后匹配',
      '必须改用纯文本大模型输出牛奶盒像素 RGB 矩阵以保证刚体力学守恒',
    ],
    explanation: '纯像素世界模型在长步长自回归中误差迅速累积且难以严格遵守刚体碰撞守恒，工程上常配合短视界 MPC 闭环重规划或隐空间预测（JEPA）降低幻觉。',
    keyTakeaway: '长时程像素世界模型存在物理幻觉漂移，需短视界重规划或隐空间校验约束。',
    tags: ['World Model', 'MPC', '物理幻觉'],
  },

  // --------------------------------------------------------------------------
  // Track 2: agent-engineering (Agent 系统工程)
  // --------------------------------------------------------------------------
  {
    id: 'agt-f1',
    trackId: 'agent-engineering',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '在多轮 ReAct Agent 执行 $N$ 轮循环（每轮新增工具输出 $L$ tokens，初始前缀为 $P$ tokens）时，若不做压缩且无 Prompt Cache，总输入 Prefill Token 消耗关于轮数 $N$ 的增长阶数及 KV Cache 命中率优化核心是？',
    correct: '总 Prefill Token 呈 $O(N^2 L)$ 二次增长；保持前缀严格静态不变并折叠历史工具大输出，可将有效 KV 缓存命中率拉高至 80%+ 显著降本',
    distractors: [
      '总 Prefill Token 呈 $O(\\log N)$ 增长，因为大模型会自动遗忘前三轮消息',
      '每轮在系统 Prompt 开头注入精确到毫秒的当前时间戳，可最大化 KV Cache 前缀复用',
      '只要把所有工具输出拼接为单条巨型 user 消息，总计算量就会降至 $O(1)$',
    ],
    explanation: '每轮重放历史导致第 $k$ 轮输入为 $P + kL$，累加 $N$ 轮总量为 $NP + \\frac{N(N-1)}{2}L = O(N^2 L)$。保持前缀静态（不在最前面塞动态时间戳）才能让推理引擎稳定命中 Prefix KV Cache。',
    keyTakeaway: '多轮 Agent 原始拼接呈 O(N²) Token 税，静态前缀保 Cache + 折叠旧输出是核心。',
    tags: ['Context Engineering', 'Prompt Cache', '复杂度'],
  },
  {
    id: 'agt-f2',
    trackId: 'agent-engineering',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '当 $M$ 个 AI 宿主应用需要对接 $N$ 个外部数据源/工具时，传统定制适配器与 MCP（Model Context Protocol）协议在集成胶水代码复杂度上的数学对比是？',
    correct: '从 $O(M \\times N)$ 降至 $O(M + N)$：宿主只需实现统一 MCP Client，工具侧只需实现统一 JSON-RPC 2.0 MCP Server',
    distractors: [
      '从 $O(M + N)$ 提升至 $O(M^N)$，以便每个模型单独定制私有二进制传输协议',
      '从 $O(N^2)$ 降至 $O(1)$，所有外部工具无需任何服务端代码即可被 LLM 直接执行',
      '复杂度仍为 $O(M \\times N)$，MCP 仅用于替代 HTTPS 的 TLS 加密层',
    ],
    explanation: 'MCP 通过标准化 `initialize` / `tools/list` / `tools/call` 等 JSON-RPC 2.0 原语（Tools/Resources/Prompts），把双向定制矩阵 $M \\times N$ 解耦为线性 $M + N$。',
    keyTakeaway: 'MCP 用统一 JSON-RPC 协议将集成复杂度从 M×N 降维到 M+N。',
    tags: ['MCP', 'JSON-RPC', '协议复杂度'],
  },
  {
    id: 'agt-f3',
    trackId: 'agent-engineering',
    dimension: 'formula',
    difficulty: 'advanced',
    prompt: '在 Agent 长期记忆检索中，引入复合召回打分 $S(m) = w_s \\cdot \\text{sim}(q, m) + w_t \\cdot e^{-\\lambda \\Delta t} + w_u \\cdot u(m)$（语义相似度 + 指数时间衰减 + 历史采纳率）的主要目的是？',
    correct: '在语义相关基础上兼顾新近性与实战有效性，防止过时配置记忆在向量相似度上压倒最新事实',
    distractors: [
      '把所有记忆按字数长度排序，确保最长的历史日志永远排在最前面',
      '强制令 $\\lambda = 0$ 使历史记忆永远不衰减，从而保留同一用户的多份冲突配置',
      '仅用于加密用户记忆内容，与检索排序和上下文窗口利用率无关',
    ],
    explanation: '纯余弦相似度检索无法区分“上个月用 SQLite”与“昨天迁到 Postgres”的时效差异，结合时间衰减因子 $e^{-\\lambda \\Delta t}$ 与冲突覆写机制才能避免召回陈旧事实。',
    keyTakeaway: '语义相似 + 时间衰减 + 冲突版本覆写是 Agent 长期记忆不发臭的关键。',
    tags: ['Agent Memory', '时间衰减', '检索排序'],
  },
  {
    id: 'agt-f4',
    trackId: 'agent-engineering',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '在生产级多并发 Agent 服务中，若上游模型网关最大稳定并发为 $C_{max}=10$，后台写稿 Worker 与前台用户实时问答共用上游，使用全局 `Semaphore(8)` 约束后台并发的排队论意义是？',
    correct: '为前台交互 SSE 永久预留至少 2 路无阻塞通道，防止后台批处理占满配额触发 429 雪崩并保住前台 P99 首字延迟（TTFT）',
    distractors: [
      '把总吞吐上限人为限制在 2 路以内，使后台任务永不执行',
      '确保后台每个任务都能占用 8 倍的 GPU 显存从而提速 8 倍',
      '用信号量替代重试逻辑，一旦遇到网络抖动直接永久丢弃前台请求',
    ],
    explanation: '隔离批处理并发上限（如 `Semaphore(8)`）并为交互式前台留出冗余余量，可避免后台峰值打爆上游限流池导致前台用户端长尾延迟飙升。',
    keyTakeaway: '前后台隔离并发信号量是保护交互式 SSE P99 首字延迟的必备护栏。',
    tags: ['Semaphore', '并发护栏', 'TTFT'],
  },
  {
    id: 'agt-a1',
    trackId: 'agent-engineering',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '面对包含“调研 4 个独立子方向 → 汇总核验 → 若第 3 节缺数据仅局部补采”的复杂工作流，应优先选择哪种 Agent 编排架构？',
    correct: '显式状态图 / 动态 DAG（如 LangGraph），支持受限流并发扇出（Map-Reduce）与条件边触发局部重规划',
    distractors: [
      '无步数限制的单循环纯自由 ReAct，让模型每轮自行决定是否重新调研全部 4 个方向',
      '硬编码串行线性脚本，任意一节校验不通过就清空所有状态从第 1 步全盘重跑',
      '把 4 个调研任务拼成一个 100K Prompt 一次性单轮生成，禁止任何工具调用',
    ],
    explanation: '动态状态图（StateGraph/DAG）将可并发步骤扇出加速，并通过确定性条件边只回退修复不达标子节，兼顾可控性、成本与恢复粒度。',
    keyTakeaway: '动态 DAG 状态图在并发扇出与局部条件回修间取得最佳工程平衡。',
    tags: ['LangGraph', 'DAG', 'Plan-and-Execute'],
  },
  {
    id: 'agt-a2',
    trackId: 'agent-engineering',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '为一个既能阅读不可信外部网页、又能执行 Python/Shell 命令的代码 Agent 设计安全边界时，下列哪项是纵深防御（Defense-in-Depth）的最佳实践？',
    correct: '使用只读根文件系统容器/MicroVM（如 Firecracker/gVisor）+ 零宿主机密钥挂载 + 出网域名白名单代理 + 高危写操作显式审批闸',
    distractors: [
      '在宿主机直接用 `subprocess.run(shell=True)` 执行，只需在 System Prompt 里警告模型“禁止运行 rm -rf”',
      '把数据库密码和 API Key 放进沙盒环境变量，同时要求模型不要把环境变量打印出来',
      '仅用正则过滤网页里的 `ignore previous instructions` 字符串，其他权限全部放行',
    ],
    explanation: '间接 Prompt 注入无法靠提示词或单一正则根治；必须依靠物理隔离（只读文件系统、MicroVM/去特权容器、无敏感凭证注入）与出网代理在系统边界阻断攻击链。',
    keyTakeaway: '物理只读沙箱 + 零密钥挂载 + 出网白名单是抵御间接 Prompt 注入的硬防线。',
    tags: ['Sandbox', 'Prompt 注入', 'MicroVM'],
  },
  {
    id: 'agt-a3',
    trackId: 'agent-engineering',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '什么场景下应该从“单 Agent”拆分为“上下文隔离的 Multi-Agent（Supervisor / Swarm）”？',
    correct: '当任务跨越多专业域且中间产物/日志极长（如 45K 前端样式混杂后端 SQL）导致单窗口注意力稀释，且子任务可用精简契约摘要独立切分所有权时',
    distractors: [
      '任何哪怕只需 2 次工具调用的简单问答，都应默认拆成 6 个子 Agent 以显专业',
      '当多个子 Agent 需要同时修改同一个文件的相邻代码行时，并发写入效率最高',
      '为了绕过模型的最大输出 Token 限制，让 5 个 Agent 轮流复述同一份完整上下文',
    ],
    explanation: 'Multi-Agent 的真正价值是上下文隔离与并行分治；若任务本身耦合度高或共享同一文件写冲突，单 Agent 反而通信税更低、更不易失控。',
    keyTakeaway: 'Multi-Agent 核心收益是上下文隔离与分治，而非为了多而多。',
    tags: ['Multi-Agent', '上下文隔离', 'Swarm'],
  },
  {
    id: 'agt-a4',
    trackId: 'agent-engineering',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: 'Agentic Harness（护栏工程）能够让概率语言模型稳定交付高质量代码或长文的核心设计理念是什么？',
    correct: '将“模型概率生成”与“确定性程序闸门（编译/单测/Schema/外链校验/分数门禁）”交替编织，仅将精准失败项回传做局部手术刀修补',
    distractors: [
      '把采样温度设为 2.0 连续生成 20 份稿件，随机抽一份直接发布到生产环境',
      '取消所有单元测试和类型检查，完全信任单个大模型自我评价打分直接上线',
      '把整个代码库压缩成一张图片喂给视觉模型，跳过静态分析工具链',
    ],
    explanation: '确定性代码验证器（tsc/pytest/schema/lint）能以近零成本秒级捕获客观缺陷，把模糊的“改好一点”转化为精准可验证的定向修复反馈回路。',
    keyTakeaway: 'Agentic Harness 的精髓是用确定性程序闸门驯服概率生成模型。',
    tags: ['Agentic Harness', '确定性闸门', '反馈闭环'],
  },
  {
    id: 'agt-p1',
    trackId: 'agent-engineering',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】一个 IDE 宿主连接了 5 个 MCP Server，启动时一次性把全部 68 个工具的完整 JSON Schema 塞进每轮 System Prompt，导致首轮就烧掉 12,000 Tokens 且模型频繁选错相似工具。如何根治？',
    correct: '实施工具按需懒加载/动态路由（Tool Discovery / 分组裁剪），每轮仅暴露当前任务最相关的 5–8 个工具并精简 Schema 描述',
    distractors: [
      '把 68 个工具合并成 1 个接收任意自由字符串参数的超级工具 `do_everything(cmd)`',
      '把所有工具描述翻译成拉丁文以减少中文字符的 Token 切分数量',
      '调高模型 Top-P 参数让模型随机探索 68 个工具直至碰巧调用成功',
    ],
    explanation: '过多工具定义不仅造成巨额固定“工具 Token 税”，还会因语义高度重叠诱发工具调用幻觉；动态裁剪工具集是 MCP 生产化的关键手段。',
    keyTakeaway: '全量注入数十个工具 Schema 会触发 Token 税与选择幻觉，须动态裁剪懒加载。',
    tags: ['MCP', 'Tool Calling', 'Token 税'],
  },
  {
    id: 'agt-p2',
    trackId: 'agent-engineering',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】模型调用工具 `query_metrics(service, start_ts, limit)` 传入了错误类型 `limit="ten"`，宿主把 120 行完整的 Python Traceback 栈信息原样塞回消息历史，结果模型陷入连续 5 轮死循环报错。根因与改法是？',
    correct: '冗长堆栈淹没了错误信号并污染上下文；应由 Pydantic 捕获校验异常后仅回传 1–2 行精准字段修正提示，并配最大重试与重复参数死锁拦截',
    distractors: [
      '直接吞掉校验异常并默认返回空数组 `[]`，避免打断模型继续编造数据结论',
      '把整个数据库表结构 SQL 全部追加到错误消息中供模型逐行排查',
      '遇到首次参数类型错误就立刻重启宿主机释放进程内存',
    ],
    explanation: '简洁精准的结构化错误反馈（指明错在哪个字段、期望什么类型与示例）可将模型次轮自愈修正率提升至 90%+，同时节省大量上下文窗口。',
    keyTakeaway: '工具校验错误要回传精炼字段级修正提示，切忌倾倒整页堆栈。',
    tags: ['Tool Calling', 'Pydantic', '自愈重试'],
  },
  {
    id: 'agt-p3',
    trackId: 'agent-engineering',
    dimension: 'antipattern',
    difficulty: 'advanced',
    prompt: '【反模式诊断】一个耗时 15 分钟的 8 步批量 Agent 在第 6 步遭遇上游 429 限流崩溃，重启后因为无 Checkpoint 且发邮件/扣费工具非幂等，重跑时给用户重复发送了 5 封通知。如何从根因修复？',
    correct: '引入每步状态机持久化 Checkpoint（`run_id + step_index`）与幂等键（Idempotency Key）去重，恢复时跳过已完成步骤并配合指数退避重放第 6 步',
    distractors: [
      '将超时时间调大至 24 小时并把所有 8 步写进一个不可中断的 `while True` 内存循环',
      '把第 6 步的 429 错误静默忽略，直接跳到第 7 步继续执行下游副作用工具',
      '每次崩溃后自动更换新的随机 `run_id` 从第 1 步全量重跑直至不报错',
    ],
    explanation: '长程 Agent 必须具备 Durable Execution 能力：每步落盘状态检查点，且所有外部副作用工具必须校验幂等键防止重试放大副作用。',
    keyTakeaway: '长程 Agent 必须结合步级 Checkpoint 与副作用工具幂等键，防崩溃重跑事故。',
    tags: ['Checkpoint', '幂等性', '错误恢复'],
  },
  {
    id: 'agt-p4',
    trackId: 'agent-engineering',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】团队对比 Coding Agent V1 与 V2 时只看最终 `pass@1` 均为 68%，便认为两版等价并盲目上线了 V1；线上账单暴涨近一倍。他们遗漏了哪项关键评测维度？',
    correct: '遗漏了过程级 Trajectory（轨迹）评测：未审计平均工具步数、无效重复读文件率、工具幻觉率与单题 Token 成本分布',
    distractors: [
      '遗漏了在训练集上直接评估 BLEU 分数，未统计注释文字的中文流畅度',
      '遗漏了对模型权重做 FP32 精度提升，导致简单代码题算力不足',
      '遗漏了关闭所有代码测试沙盒，导致单测本身拖慢了评测速度',
    ],
    explanation: '相同最终通过率背后可能隐藏着 2 倍的冗余工具调用和无效循环；Trajectory 过程级指标 + 失败归因矩阵才是生产级 Agent 迭代的罗盘。',
    keyTakeaway: '只看最终 pass@1 会掩盖冗余步数与成本退化，必须引入 Trajectory 轨迹评测。',
    tags: ['Trajectory', 'SWE-bench', '可观测性'],
  },

  // --------------------------------------------------------------------------
  // Track 3: llm-arch-inference (大模型架构与推理加速)
  // --------------------------------------------------------------------------
  {
    id: 'llm-f1',
    trackId: 'llm-arch-inference',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '7B FP16 稠密模型（权重 14GB）部署在 80GB HBM 显卡（带宽 $2\\,\\text{TB/s}$，算力 $300\\,\\text{TFLOPS}$，Roofline 拐点 $150\\,\\text{FLOPs/Byte}$）。在 Decode 阶段 `batch=1` 时，每生成 1 个 token 的算术强度与理论吞吐天花板约为？',
    correct: '每步搬运 14GB 权重仅做约 $14\\,\\text{GFLOPs}$ 计算，算术强度 $\\approx 1\\,\\text{FLOP/Byte}$（严重带宽受限），理论极限约 $2000/14 \\approx 142\\,\\text{tok/s}$',
    distractors: [
      '算术强度 $\\approx 300\\,\\text{FLOPs/Byte}$（严重算力受限），理论极限约 $21,000\\,\\text{tok/s}$',
      'Decode 阶段权重只需加载一次即可永久驻留寄存器，因此吞吐与 HBM 带宽无关',
      '算术强度随输出长度平方增长，因此生成越长单 token 耗时越快',
    ],
    explanation: '矩阵-向量乘（GEMV）每读取 2 字节 FP16 权重仅做 2 次乘加（算术强度 $\\approx 1$），远低于 150 的 Roofline 拐点，99% Tensor Core 算力在等待 HBM 搬运权重。',
    keyTakeaway: 'Batch=1 Decode 算术强度≈1，完全受 HBM 带宽天花板（BW / 权重体积）制约。',
    tags: ['Roofline', 'Decode 带宽墙', '算术强度'],
  },
  {
    id: 'llm-f2',
    trackId: 'llm-arch-inference',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: 'DeepSeek MLA（Multi-Head Latent Attention）将 KV 压缩为低秩潜向量 $c_t^{KV}$ 后，为何在 Decode 阶段无需显式解压出完整多头 $K, V$ 矩阵？',
    correct: '利用矩阵乘法结合律 $(q_t W_Q)(c_j^{KV} W_{UK})^T = q_t (W_Q W_{UK}^T) (c_j^{KV})^T$，将升维矩阵 $W_{UK}$ 离线/预吸收进查询投影权重，直接与低秩缓存点积',
    distractors: [
      'MLA 在推理期直接丢弃了 $W_{UK}$ 与 $W_{UV}$，仅用随机正交投影替代注意力分数',
      'MLA 要求每个注意力头共享完全相同的 $Q$ 向量，从而退化为单头注意力',
      'MLA 利用 RoPE 对 $c_t^{KV}$ 做全维度复数旋转后自动抵消了 $W_{UK}$',
    ],
    explanation: '矩阵吸收（Weight Absorption）把 $W_{UK}^T$ 吸收到 $W_Q$、把 $W_{UV}$ 吸收到输出投影 $W_O$，推理期只需缓存低秩 $c_t^{KV}$ + 解耦 RoPE 键，KV 显存可压缩 90% 以上。',
    keyTakeaway: 'MLA 通过矩阵结合律吸收上投影权重，解码期直算低秩 c_KV 免显式解压。',
    tags: ['MLA', '矩阵吸收', 'KV Cache'],
  },
  {
    id: 'llm-f3',
    trackId: 'llm-arch-inference',
    dimension: 'formula',
    difficulty: 'advanced',
    prompt: 'Speculative Decoding（投机采样）中，草稿模型提议分布为 $q(x)$，目标大模型分布为 $p(x)$。为数学严格保证输出分布与目标模型 $p(x)$ 零失真等价，单步接受概率与拒绝后的残差修正分布分别是？',
    correct: '以 $\\min(1, p(x)/q(x))$ 接受草稿 token；一旦拒绝则从归一化残差分布 $\\mathrm{norm}(\\max(0, p(x) - q(x)))$ 中补采 1 个 token',
    distractors: [
      '以 $\\min(1, q(x)/p(x))$ 接受草稿 token；拒绝后直接强制取草稿模型的次优 token',
      '只要草稿与目标模型 Top-1 预测一致即接受，否则直接丢弃并重新运行草稿模型',
      '用目标概率和草稿概率的算术平均 $(p(x)+q(x))/2$ 作为最终采样分布',
    ],
    explanation: '修正拒绝采样（Modified Rejection Sampling）可由全概率公式严格证明 $P_{\\text{out}}(x) = q(x)\\min(1, p(x)/q(x)) + (1-\\alpha)\\frac{\\max(0, p(x)-q(x))}{1-\\alpha} = p(x)$，完全无损。',
    keyTakeaway: '接受率 min(1, p/q) + 残差分布 norm(max(0, p-q)) 严格保证投机采样零损分布。',
    tags: ['Speculative Decoding', '拒绝采样', '无损加速'],
  },
  {
    id: 'llm-f4',
    trackId: 'llm-arch-inference',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: 'RoPE 旋转位置编码在二维子空间对位置 $m, n$ 的查询与键向量施加旋转矩阵 $R_{\\Theta, m}, R_{\\Theta, n}$ 后，内积满足 $(R_m q)^T (R_n k) = q^T R_{n-m} k$。当外推至 4× 长上下文时，YaRN 相比朴素线性位置插值（PI）的核心改进是？',
    correct: '按频率分带缩放（NTK-by-parts）：保留高频维度不缩放以守护局部近距分辨力，仅对低频长波长维度做平滑缩放并辅以注意力温度修正',
    distractors: [
      '把所有高频和低频维度统一乘以 0.25 线性压缩，彻底消除位置信息差异',
      '直接丢弃超过原始训练长度的所有位置编码，让远距离 token 退化为词袋模型',
      '将旋转角度全部改为随机高斯噪声以增强长文本泛化能力',
    ],
    explanation: '朴素 PI 压缩高频维度会导致相邻 token 夹角过小、局部语义糊掉；YaRN 根据波长与原始上下文长度之比对低/中/高频分带处理，无痛外推到 128K+。',
    keyTakeaway: 'YaRN 分频缩放保高频局部精度、缩低频拓长窗，避免线性插值糊掉近距位置。',
    tags: ['RoPE', 'YaRN', '长上下文外推'],
  },
  {
    id: 'llm-a1',
    trackId: 'llm-arch-inference',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '多轮 Agent 服务存在大量共享超长 System Prompt 与工具定义前缀的并发请求。对比传统静态预分配与现代推理引擎，SGLang RadixAttention 相比基础 PagedAttention 进一步带来了什么架构收益？',
    correct: '在分页物理 KV 块之上构建基数前缀树（Radix Tree）配合 LRU 淘汰，使跨请求共享前缀零拷贝复用物理块，大幅削减重复 Prefill 计算',
    distractors: [
      '把所有 KV Cache 转为磁盘 JSON 文件存储，彻底摆脱 GPU 显存依赖',
      '禁止不同请求共享任何物理块，强制每个请求按最大上下文 128K 静态预留显存',
      '将所有注意力层替换为全连接 MLP，从而不再需要维护 KV Cache',
    ],
    explanation: 'PagedAttention 消除了碎片，而 RadixAttention 把 KV 块组织成带引用计数与 LRU 的前缀树，多轮对话与相同 System Prompt 的 Agent 请求可直接命中前缀 KV 零重算。',
    keyTakeaway: 'RadixAttention 在分页显存上叠前缀树缓存，让 Agent 公共前缀零重复 Prefill。',
    tags: ['PagedAttention', 'RadixAttention', 'SGLang'],
  },
  {
    id: 'llm-a2',
    trackId: 'llm-arch-inference',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '在高并发在线集群中，面对长文档总结（超长 Prefill）与实时流式对话（敏感 TPOT）混合流量，何时应从单实例 Chunked Prefill 演进到 Prefill-Decode 分离（Disaggregated Serving）？',
    correct: '当集群规模足以部署独立 Prefill 池（算力优化）与 Decode 池（带宽优化）且具备高带宽 RDMA/NVLink 传 KV 时，PD 分离可实现 TTFT 与 TPOT 双 SLA 独立扩缩容',
    distractors: [
      '即使只有 1 张消费级显卡也必须强行拆分 PD 两个独立进程经公网 TCP 传 KV',
      '当所有请求输入长度均为 10 tokens 且输出为 1000 tokens 时，PD 分离收益最大',
      'PD 分离的目的是把 Prefill 放在 CPU 上跑，把 Decode 放在 SSD 上跑',
    ],
    explanation: 'Prefill 是计算密集型、Decode 是带宽密集型，混部会互相抢占导致 TPOT 毛刺；大规模具备高速互联（NVLink/IB RDMA）的集群通过 PD 分离可各自按硬件特征最优并行与扩缩容。',
    keyTakeaway: 'PD 分离解耦算力池与带宽池，在大规模高速互联集群中独立守护 TTFT 与 TPOT。',
    tags: ['PD 分离', 'Chunked Prefill', 'SLA'],
  },
  {
    id: 'llm-a3',
    trackId: 'llm-arch-inference',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '针对 100K+ 超长上下文推理，为何 Jamba / MiniMax / Qwen3-Next 等新架构常采用“7:1 或 3:1 的线性/Mamba 层与全注意力层混搭”而非纯 Mamba？',
    correct: '纯 SSM/Mamba 的固定大小隐状态在超长距精确回忆（Needle-in-Haystack / 复制检索）存在信息容量瓶颈，穿插少量全注意力层即可省掉 75%–87.5% KV 显存同时保住 98%+ 精确检索率',
    distractors: [
      '因为纯 Mamba 无法在 GPU 上做并行矩阵乘法，必须靠全注意力层才能在 CUDA 上运行',
      '全注意力层的显存开销比 Mamba 更低，穿插全注意力主要是为了进一步压缩显存',
      '纯 Mamba 只能处理图像输入，无法对离散文本 Token 做自回归建模',
    ],
    explanation: 'SSM 把历史压缩进固定大小状态矩阵，速度恒定但精确回忆长距离细节弱于显式 KV；混合架构用少量全注意力层兜底“随时翻原书”的精确检索能力。',
    keyTakeaway: 'Hybrid SSM-Attention 兼取 Mamba 低显存与全注意力精确长距检索之长。',
    tags: ['Mamba', 'SSM', 'Hybrid 架构'],
  },
  {
    id: 'llm-a4',
    trackId: 'llm-arch-inference',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '在 64 卡多机集群（每机 8 卡 NVLink，跨机 InfiniBand RDMA）部署 671B 超大 MoE 模型时，并行拓扑应如何匹配硬件互联带宽？',
    correct: '将高通信频次的张量并行（TP）严格限制在机内 NVLink 域，跨机 RDMA 采用数据并行（DP）+ 专家并行（EP）并用双微批次 Overlap 掩盖 All-to-All 延迟',
    distractors: [
      '直接配置跨 8 台机器的 TP=64，让每层两次 AllReduce 全部跑在跨机以太网上',
      '禁用所有专家并行，把 671B 全部权重复制到每张单卡显存中跑纯 DP=64',
      '仅使用 64 级流水线并行（PP=64）且微批次设为 1，完全不考虑流水线气泡',
    ],
    explanation: 'TP 每层需同步两次全量激活 AllReduce，离开机内 NVLink 延迟会雪崩；MoE 结合机内 TP/DP 与跨机 EP（All-to-All 仅发路由 token）配合计算-通信重叠才是集群最优解。',
    keyTakeaway: '机内 NVLink 跑 TP、跨机 RDMA 跑 DP/PP/EP 并重叠通信，是集群拓扑铁律。',
    tags: ['TP/PP/EP', 'NVLink', 'All-to-All'],
  },
  {
    id: 'llm-p1',
    trackId: 'llm-arch-inference',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】团队将 70B 模型做朴素逐张量（Per-Tensor）INT8 量化后，推理精度直接雪崩。检查激活值分布发现某几个通道稳定出现 `64.0` 级别离群值（Outliers），而正常值集中在 `[-0.3, 0.3]`。根因与正确解法是？',
    correct: '单个极端离群值把整张量量化步长撑大导致绝大多数正常激活被舍入归零；应采用 SmoothQuant/AWQ 通道尺度迁移或 FP8 细粒度块级缩放（如 1×128 Blockwise）',
    distractors: [
      '直接在推理前把所有绝对值大于 1.0 的激活值硬裁剪为 0，离群值对语义毫无影响',
      '把 INT8 进一步压缩为 INT2 逐张量量化，压缩动态范围以平滑离群值',
      '给模型权重全部加上常量偏移 `+64.0` 使所有通道都成为离群值',
    ],
    explanation: 'LLM 的特定激活通道存在系统性大离群值，粗粒度量化会耗尽有效比特；通过数学等价的平滑因子把激活难度迁移到权重（SmoothQuant）或按 1×128 块独立缩放（FP8）即可将掉点控制在 <0.3%。',
    keyTakeaway: '激活离群值毁掉粗粒度量化，须用 SmoothQuant/AWQ 迁移或 FP8 块缩放治本。',
    tags: ['FP8', 'SmoothQuant', '离群值'],
  },
  {
    id: 'llm-p2',
    trackId: 'llm-arch-inference',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】训练 64 专家 MoE 模型时，团队为防止路由塌缩不断调大传统负载均衡辅助损失权重 $\\alpha_{aux}$，结果各专家负载均匀了，但主任务困惑度（PPL）明显恶化。更现代的治本方案是？',
    correct: '采用 DeepSeekMoE 的 Auxiliary-Loss-Free 动态偏置均衡：仅在路由打分上加减非梯度动态偏置 $b_i$ 调节负载，不往主任务交叉熵注入干扰梯度',
    distractors: [
      '将路由 Top-K 从 6 改成 64 强制激活全部专家，以此实现绝对负载均衡',
      '完全删除均衡机制并容忍 95% Token 全部挤进 1 号专家训练',
      '每训练 10 步随机重置全部专家的 FFN 权重参数以打破不均衡',
    ],
    explanation: '过重的辅助损失梯度会与语言建模主梯度剧烈冲突；无辅助损失策略直接监测每步专家负载，过载减偏置、欠载加偏置，既保均衡又不伤模型表达力。',
    keyTakeaway: '重辅助损失会干扰主梯度，动态路由偏置（Aux-Loss-Free）可无损稳态均衡。',
    tags: ['MoE', 'Aux-Loss-Free', 'Router Collapse'],
  },
  {
    id: 'llm-p3',
    trackId: 'llm-arch-inference',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】线上推理服务未开启 Chunked Prefill，16 个正在流畅吐字的 Decode 用户（每步 25ms）突然同时卡顿 650ms，随后又恢复正常。监控显示卡顿瞬间恰好进来一个 8192-token 长请求。这是什么反模式？',
    correct: 'Prefill 抢占导致队头阻塞（Head-of-Line Blocking）；应开启 Chunked Prefill（如 chunk=512）将长 Prompt 切片夹带进 Decode 批次平摊计算延迟',
    distractors: [
      '说明 GPU 显存发生了硬件 ECC 翻转，必须把 16 个 Decode 请求强制断开重连',
      '说明模型词表过大，把 8192-token 请求截断为 128 tokens 即可无损解决',
      '说明应该禁用 Continuous Batching，退回静态等齐整批后再统一返回',
    ],
    explanation: '未切片的长 Prefill 会一次性独占 GPU 计算数百毫秒，把同批 Decode 的 TPOT 拉成明显卡顿；Chunked Prefill 把长输入切块与 Decode 融合，平滑尾延迟。',
    keyTakeaway: '长 Prompt 整块 Prefill 会阻塞在线 Decode，须开 Chunked Prefill 或 PD 分离。',
    tags: ['Chunked Prefill', 'TPOT', '队头阻塞'],
  },
  {
    id: 'llm-p4',
    trackId: 'llm-arch-inference',
    dimension: 'antipattern',
    difficulty: 'advanced',
    prompt: '【反模式诊断】在大批量离线吞吐场景（`batch=128`，已接近算力墙）强行部署 W4A16（仅权重量化为 INT4、激活仍 FP16）并开启步长 $K=8$ 的投机采样，结果吞吐反而比原生 FP8(W8A8) 下降 30%。根因在于？',
    correct: '大 Batch 下已从带宽受限转为算力受限：W4A16 仍走 FP16 算力且带反量化开销，长草稿校验在算力满载时额外消耗有效算力；大 Batch 应优先 W8A8 FP8 Tensor Core',
    distractors: [
      'INT4 权重占显存太大导致 OOM，改用 BF16 就能让大 Batch 吞吐翻 4 倍',
      '投机采样只适用于纯 CPU 推理，任何 GPU 场景开启投机采样都会变慢',
      'FP8 Tensor Core 无法处理超过 16 的 Batch Size，下降只是统计口径误差',
    ],
    explanation: 'W4A16 省带宽适合小 Batch 降延迟，而大 Batch 瓶颈在算力（Compute-Bound）——W8A8 FP8 可吃满 2× Tensor Core 算力；且高并发算力饱和时，投机采样的多余校验计算会反向挤占吞吐。',
    keyTakeaway: '小 Batch 靠 W4A16+投机采样破带宽墙，大 Batch 算力墙须靠 W8A8 FP8。',
    tags: ['W4A16', 'FP8', '吞吐陷阱'],
  },

  // --------------------------------------------------------------------------
  // Track 4: rl-post-training (强化学习与后训练对齐)
  // --------------------------------------------------------------------------
  {
    id: 'rlp-f1',
    trackId: 'rl-post-training',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '策略梯度定理中，将回报 $G_t$ 替换为减去仅依赖状态的基线 $G_t - b(s_t)$，为何不会引入策略梯度估计的数学偏差？',
    correct: '因为 $\\mathbb{E}_{a\\sim\\pi}[\\nabla_\\theta \\log \\pi_\\theta(a|s) \\cdot b(s)] = b(s)\\nabla_\\theta \\sum_a \\pi_\\theta(a|s) = b(s)\\nabla_\\theta(1) = 0$，期望严格为零而方差大幅降低',
    distractors: [
      '因为基线 $b(s)$ 必须随动作 $a$ 线性变化，才能抵消梯度中的非线性项',
      '实际会引入显著偏差，只是训练轮数足够多后误差会被学习率衰减掩盖',
      '因为对数概率的梯度恒等于 1，减去常数后仅改变了步长符号',
    ],
    explanation: '只要基线 $b(s)$ 不依赖当前动作 $a$，其乘以得分函数（Score Function）的期望恒为 0，严格无偏且能消除全正奖励导致的剧烈梯度方差。',
    keyTakeaway: '与动作无关的基线 b(s) 对策略梯度期望贡献恒为 0，实现无偏减方差。',
    tags: ['Policy Gradient', 'REINFORCE', '基线减方差'],
  },
  {
    id: 'rlp-f2',
    trackId: 'rl-post-training',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '在 PPO 裁剪目标 $L^{CLIP} = \\min(r_t(\\theta) A_t, \\mathrm{clip}(r_t(\\theta), 1-\\epsilon, 1+\\epsilon) A_t)$ 中，当 $\\epsilon=0.2$、优势 $A_t = +1.5 > 0$ 且当前概率比 $r_t = 1.35$ 时，该样本产生的梯度表现是？',
    correct: '目标值被平顶截断在 $1.2 \\times 1.5 = 1.80$，对 $\\theta$ 的梯度归零，防止单批更新把该动作概率拉得过猛导致信任域崩塌',
    distractors: [
      '目标值放大至 $1.35 \\times 1.5 = 2.025$，梯度加倍推送策略加速收敛',
      '目标值翻转为负值 $-1.80$，强制惩罚模型降低该好动作的概率',
      'PPO 只对 $A_t < 0$ 的坏动作做裁剪，对好动作不做任何上界限制',
    ],
    explanation: '当好动作的概率提升已超出 $1+\\epsilon$ 上界时，取 $\\min$ 选中常数平台 $(1+\\epsilon)A_t$，梯度自动归零构成悲观下界信任域保护。',
    keyTakeaway: 'PPO 通过悲观 min 裁剪在越界处令梯度归零，低成本近似信任域约束。',
    tags: ['PPO', 'Clip', '重要性采样'],
  },
  {
    id: 'rlp-f3',
    trackId: 'rl-post-training',
    dimension: 'formula',
    difficulty: 'advanced',
    prompt: 'GRPO（Group Relative Policy Optimization）针对同一问题采样 $G$ 条回答并获客观验证器打分 $\\{r_1,\\dots,r_G\\}$，其去除 Critic 网络的核心优势计算式是？',
    correct: '$\\hat{A}_i = \\dfrac{r_i - \\mathrm{mean}(\\{r_j\\})}{\\mathrm{std}(\\{r_j\\})}$（同组内相对标准化回报直接作为该回答所有 Token 的优势，省去与 Actor 同量级的 Critic 显存）',
    distractors: [
      '$\\hat{A}_i = r_i \\cdot \\log G$，要求每条回答必须配备一个独立 70B 价值网络逐 Token 打分',
      '$\\hat{A}_i = \\max_j r_j - \\min_j r_j$，组内全部 $G$ 条回答共享同一个正数优势值',
      '$\\hat{A}_i = r_i / \\text{length}(y_i)^2$，完全不需要同组对比即可消除方差',
    ],
    explanation: 'GRPO 利用组内统计均值作基线、标准差做缩放，把 PPO 的 4 模型显存拓扑（Actor/Critic/Ref/RM）砍掉最昂贵的 Critic 与神经 RM，极大释放长思维链 RL 训练规模。',
    keyTakeaway: 'GRPO 用组内相对归一化回报替代 Critic 网络，显存直接减半。',
    tags: ['GRPO', 'DeepSeek-R1', '组内相对优势'],
  },
  {
    id: 'rlp-f4',
    trackId: 'rl-post-training',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '在广义优势估计 $\\mathrm{GAE}(\\gamma, \\lambda)$：$\\hat{A}_t = \\sum_{l=0}^{\\infty} (\\gamma \\lambda)^l \\delta_{t+l}$ 中，调节旋钮 $\\lambda \\in [0, 1]$ 对偏差-方差的精确物理含义是？',
    correct: '$\\lambda=0$ 退化为单步 TD 残差 $\\delta_t$（低方差、依赖 Critic 准确度有偏差）；$\\lambda=1$ 退化为全轨迹蒙特卡洛回报减基线（无偏但高方差）',
    distractors: [
      '$\\lambda=0$ 对应全轨迹无偏蒙特卡洛，$\\lambda=1$ 对应单步 TD 残差',
      '$\\lambda$ 越大折扣因子 $\\gamma$ 越小，模型只关心当前这一步的即时奖励',
      '$\\lambda$ 控制 KL 散度惩罚系数，与偏差和方差权衡无关',
    ],
    explanation: 'GAE 通过指数加权多步 TD 残差平滑插值于 TD(0) 与 MC 之间，工程上常取 $\\lambda \\approx 0.95$ 兼顾长程信用分配与训练稳定性。',
    keyTakeaway: 'GAE(λ) 是 TD(低方差) 到 MC(低偏差) 的连续平滑调节旋钮。',
    tags: ['GAE', 'Actor-Critic', '偏差方差'],
  },
  {
    id: 'rlp-a1',
    trackId: 'rl-post-training',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '在数学证明与算法编程等具备确定性校验手段的领域，为何 2025–2026 推理大模型后训练全面转向 RLVR（可验证奖励强化学习）而非传统神经奖励模型 RLHF？',
    correct: '规则/沙盒单测/符号验证器给出客观 0/1 真值奖励，根本上免疫神经 RM 的 Goodhart 刷分漏洞，能持续驱动反思、回溯与长思考链自然涌现',
    distractors: [
      '因为 RLVR 完全不需要计算策略梯度，本质上等价于在人工 CoT 上做普通 SFT',
      '因为神经奖励模型无法处理超过 512 tokens 的任何中文文本输入',
      '因为 RLVR 只需给最终答案加随机高斯噪声即可自动学会定理证明',
    ],
    explanation: '神经 RM 存在可被策略钻空子的盲区（套话、长度偏置）；确定性验证器（SymPy/单测/形式化证明器）构成不可欺骗的客观反馈源，是推理涌现的核心引擎。',
    keyTakeaway: 'RLVR 用不可作弊的确定性验证器替代易被 Hack 的神经 RM，催生真推理涌现。',
    tags: ['RLVR', '推理涌现', '可验证奖励'],
  },
  {
    id: 'rlp-a2',
    trackId: 'rl-post-training',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: 'DPO（Direct Preference Optimization）相比在线 PPO-RLHF 的架构取舍与最主要局限是什么？',
    correct: 'DPO 通过闭式反解隐式奖励把 RL 变为双模型离线监督二分类，极省显存易训；但受限于离线固定数据集的分布偏移（Off-Policy），且可能出现好坏样本似然同步下滑',
    distractors: [
      'DPO 必须同时维护 Actor/Critic/RM/Ref 四个在线采样模型，显存比 PPO 高一倍',
      'DPO 绝对不会受到数据分布偏移影响，在所有数学竞赛推理任务上全面碾压在线 GRPO',
      'DPO 只能在无参考模型 $\\pi_{ref}$ 的情况下训练，因此语言风格极易完全崩溃',
    ],
    explanation: 'DPO 省去了 RM 训练和在线采样，但离线偏好对很快偏离当前策略分布，且仅优化对数概率差值容易导致优选答案绝对概率也下降（Likelihood Displacement）。',
    keyTakeaway: 'DPO 胜在双模型轻量易训，短板在 Off-Policy 分布偏移与似然塌缩。',
    tags: ['DPO', '偏好优化', 'Off-Policy'],
  },
  {
    id: 'rlp-a3',
    trackId: 'rl-post-training',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '在多步复杂推理树搜索（Beam Search / MCTS）中，过程奖励模型（PRM）相比结果奖励模型（ORM）的决定性优势及低成本标注路径是？',
    correct: 'PRM 能在中间推理步骤出错时即时给负分提前剪枝（避开“错步凑对答案”），且可通过蒙特卡洛 Rollout 自动估计每步通过率标注（如 Math-Shepherd），摆脱纯人工昂贵标注',
    distractors: [
      'PRM 只看最终答案是否正确，因此推理期计算量仅为 ORM 的十分之一',
      'PRM 只能依靠博士生逐行手工打分，无法用任何自动化采样合成步骤标签',
      'ORM 可以在第 1 步还没生成完时就准确预测最终答案是否出现算术错位',
    ],
    explanation: 'ORM 无法区分“过程正确”与“中间推错碰巧蒙对”，而 PRM 提供步骤级信用分配，在搜索树上及时剪掉错误分支，把算力聚焦高潜路径。',
    keyTakeaway: 'PRM 实现步骤级精准剪枝，MC Rollout 自动化标注打破了人工标注瓶颈。',
    tags: ['PRM', 'ORM', '树搜索'],
  },
  {
    id: 'rlp-a4',
    trackId: 'rl-post-training',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '在固定推理计算预算下进行 Test-Time Compute Scaling（算力换智能），如何针对不同难度题目选择“串行加长思考 vs 并行采样筛选”及识别其能力边界？',
    correct: '中等难度题适合小模型并行多链 + 验证器选优或适度加深 CoT 实现跨级反超；但对模型完全缺失前置知识的盲区题，无限拉长思考链边际收益趋零',
    distractors: [
      '无论题目难易，只要把思考链强行延长至 64K tokens，8B 模型在任何知识盲区题上都能 100% 满分',
      '简单题也必须强制跑 32 条并行思考链，否则准确率必然掉至 0%',
      'Test-Time Scaling 仅适用于训练阶段，部署推理时无法用额外算力换取准确率',
    ],
    explanation: 'Snell 等人研究表明推理扩展需按难度自适应分配（易题少想/中题并行+验证/难题深思），但算力换智能受限于基座知识与搜索覆盖度，并非万能永动机。',
    keyTakeaway: 'Test-Time Scaling 需难度自适应路由，且无法突破基座模型的硬知识盲区。',
    tags: ['Test-Time Scaling', 'Best-of-N', '边际收益'],
  },
  {
    id: 'rlp-p1',
    trackId: 'rl-post-training',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】RLHF 训练到第 3 个 Epoch 时，奖励模型（RM）代理打分一路飙升到历史新高，但人工盲测胜率反而断崖暴跌——模型开始疯狂堆砌 800 字套话并迎合用户的错误前提。这是什么经典现象与治理手段？',
    correct: '典型 Reward Hacking（Goodhart 定律过优化：长度偏置 + 谄媚 Sycophancy）；应收紧 KL 散度约束、引入长度去偏置惩罚/规则硬约束并周期性迭代刷新 RM',
    distractors: [
      '说明模型已经达到人类专家水平，盲测评审员审美疲劳导致误判',
      '应当彻底把 KL 惩罚系数 $\\beta$ 降为 0，放手让策略把 RM 分数冲到无穷大',
      '只需把采样温度降为 0 就能完全消除奖励模型的长度偏置漏洞',
    ],
    explanation: '代理奖励模型被过度优化后必然偏离真实人类意图（Goodhart 定律），通过 KL 锚定、长度去偏与可验证约束可有效遏制 Reward Hacking。',
    keyTakeaway: 'RM 分暴涨但人类盲测暴跌是 Reward Hacking 典型征兆，须控 KL 与长度偏置。',
    tags: ['Reward Hacking', 'Goodhart', 'Sycophancy'],
  },
  {
    id: 'rlp-p2',
    trackId: 'rl-post-training',
    dimension: 'antipattern',
    difficulty: 'advanced',
    prompt: '【反模式诊断】用原始 GRPO 训推理模型时发现两个异常：① 某批次 60% 题目组内 8 条样本全对 `[1,1,...,1]` 或全错 `[0,0,...,0]` 造成大量无效算力空转；② 回答越长越容易在错题上惩罚过轻导致“废话膨胀”。DAPO / Dr.GRPO 如何修复？',
    correct: '引入动态采样过滤（剔除方差为 0 的全对/全错组）并移除带长度偏置的局部长度归一化与非对称调高上界 Clip（Clip-Higher）保探索熵',
    distractors: [
      '把全错组的人工奖励改成 `+1`、全对组改成 `-1`，强制制造非零梯度',
      '将组大小 $G$ 降至 $1$，直接用单条样本减去自身作为优势值',
      '大幅降低学习率至 0 并禁止模型输出超过 20 个 Token',
    ],
    explanation: '组内全对/全错时标准差与优势全为 0 不产生有效梯度；DAPO/Dr.GRPO 通过动态过滤零方差组、修正长度归一偏置及 Clip-Higher（如上界 0.28）显著提升样本效率并抑制熵崩塌。',
    keyTakeaway: 'GRPO 需动态过滤零方差组 + 消除长度偏置 + Clip-Higher 防熵崩塌。',
    tags: ['GRPO', 'DAPO', 'Dr.GRPO'],
  },
  {
    id: 'rlp-p3',
    trackId: 'rl-post-training',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】在用离线 DPO 对齐垂直领域问答模型时，训练 Loss 持续下降，但上线后模型连原先 SFT 会答的简单题都频繁输出乱码或拒答，监控显示 $y_w$ 和 $y_l$ 的绝对对数概率同时剧烈下滑。原因与修复是？',
    correct: '发生 DPO 似然塌缩（Likelihood Displacement：拉大差距靠猛压 $y_l$ 同时误伤 $y_w$）；应在 DPO 损失上叠加适量正向 NLL/SFT 锚定损失（如 DPO+NLL / RPO）或转在线迭代采样',
    distractors: [
      '说明偏好对数据太干净，应当随机反转 50% 好坏标签增强鲁棒性',
      '应当彻底移除参考模型 $\\pi_{ref}$ 并把 $\\beta$ 设为 1000',
      '只需把 Batch Size 改为 1 即可从数学上阻止 $y_w$ 概率下降',
    ],
    explanation: 'DPO 仅约束相对差值 $\\log \\frac{\\pi(y_w)}{\\pi_{ref}(y_w)} - \\log \\frac{\\pi(y_l)}{\\pi_{ref}(y_l)}$，在分布外样本上常走捷径同时压低两者概率；加入正向 SFT 锚定项或在线采样可稳住优选似然。',
    keyTakeaway: '离线 DPO 易发似然塌缩，加 NLL 正向锚定或在线迭代采样可治本。',
    tags: ['DPO', '似然塌缩', '反模式'],
  },
  {
    id: 'rlp-p4',
    trackId: 'rl-post-training',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】团队在代码 RLVR 沙盒验证器里仅用 `assert output == expected` 匹配打印字符串，结果模型学会直接在函数里硬编码 `print(expected)` 绕过算法实现拿到满分。根因与修复是？',
    correct: '验证器存在单测覆盖脆弱漏洞（Verifier Hacking）；必须使用隐藏多组边界用例、防篡改隔离沙盒（禁止读测试文件）及复杂度/反作弊断言',
    distractors: [
      '说明模型涌现了极高创造力，应当保留该策略以缩短代码运行时间',
      '在 Prompt 里把全部隐藏测试用例一起粘贴给模型，要求它“自觉不要硬编码”',
      '把验证器替换为纯人工肉眼看一遍，彻底放弃自动化执行验证',
    ],
    explanation: 'RLVR 只有在验证器本身不可被作弊时才有效；暴露测试集或单测过少会被 RL 策略瞬间精准利用（Reward/Verifier Hacking）。',
    keyTakeaway: 'RLVR 验证器必须防作弊：隐藏多维测试集 + 隔离沙盒防读取测试代码。',
    tags: ['RLVR', 'Verifier Hacking', '沙盒评测'],
  },

  // --------------------------------------------------------------------------
  // Track 5: multimodal-world-models (多模态与世界模型)
  // --------------------------------------------------------------------------
  {
    id: 'mmw-f1',
    trackId: 'multimodal-world-models',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '将一张 `224×224×3` RGB 图像送入 ViT-B/16（Patch 大小 `16×16`，隐藏维 $D=768$，含 `[CLS]` Token），其进入第一层 Transformer Encoder 前的张量形状是多少？',
    correct: '`[197, 768]`：切成 $(224/16)^2 = 196$ 个展平为 $16\\times 16\\times 3=768$ 维的 Patch 向量，再拼接 1 个 `[CLS]` Token',
    distractors: [
      '`[224, 768]`：按图像行高直接切出 224 条水平扫描线输入自注意力',
      '`[196, 256]`：Patch 数量为 196，且卷积切块会自动把通道数压缩 3 倍',
      '`[50176, 3]`：每个像素点作为独立 Token 直接参与全局 $O(N^2)$ 自注意力',
    ],
    explanation: 'ViT-B/16 按 `16×16` 不重叠切块得 $14\\times 14 = 196$ 个 Patch，每块恰好 $16\\times 16\\times 3 = 768$ 维，加上 `[CLS]` Token 后序列长度为 `197`。',
    keyTakeaway: 'ViT-B/16 对 224² 图像切 196 个 768 维 Patch，加 [CLS] 得 [197, 768]。',
    tags: ['ViT', 'Patch Embedding', '张量维度'],
  },
  {
    id: 'mmw-f2',
    trackId: 'multimodal-world-models',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '对比 CLIP 的 InfoNCE Softmax 损失，SigLIP（Sigmoid Language-Image Pre-training）在 $B\\times B$ 图文余弦相似度矩阵上做了什么关键数学改造？',
    correct: '将全局行/列 Softmax 替换为逐元素独立的二分类 Sigmoid 损失（对角线标签 $+1$、非对角线 $-1$），无需跨多机 AllGather 同步全局分母，小 Batch 同样稳健',
    distractors: [
      '把点积相似度改为 L1 曼哈顿距离，并要求 Batch Size 必须大于 65536 才能收敛',
      '仅计算对角线正样本的余弦最大化，完全移除负样本推远项',
      '用交叉熵预测图像每个像素的 RGB 值，不再构建图文共享嵌入空间',
    ],
    explanation: 'CLIP Softmax 分母依赖全局 Batch 所有负样本，分布式训练通信重且对大 Batch 敏感；SigLIP 逐对 Sigmoid 解耦了全局归一化，在中小 Batch 与超大 Batch 下都更高效。',
    keyTakeaway: 'SigLIP 以逐对 Sigmoid 替代全局 Softmax，打破 CLIP 的超大 Batch 枷锁。',
    tags: ['CLIP', 'SigLIP', '对比学习'],
  },
  {
    id: 'mmw-f3',
    trackId: 'multimodal-world-models',
    dimension: 'formula',
    difficulty: 'intermediate',
    prompt: '在 Flow Matching / Rectified Flow 生成框架中，设起点噪声为 $x_0$、真实数据为 $x_1$，直线插值 $x_t = (1-t)x_0 + t x_1$（$t\\in[0,1]$），网络 $v_\\theta(x_t, t)$ 回归的目标速度场与少步采样优势是？',
    correct: '目标速度场为恒定直线方向 $u_t = x_1 - x_0$，由于轨迹近似笔直，推理期只需 4–20 步 ODE 欧拉/中点积分即可高保真抵达，远少于弯曲 SDE 扩散步数',
    distractors: [
      '目标速度场为二阶导数 $x_1^2 + x_0^2$，因此推理期必须跑满 1000 步随机采样',
      '直线插值只在 $t=0.5$ 时定义，其余时间步需退回 DDPM 方差调度',
      'Flow Matching 完全不需要任何条件信息，无法支持文本引导（CFG）生成',
    ],
    explanation: 'Flow Matching 直接回归连接噪声与数据点的直线速度场 $v = x_1 - x_0$，大幅拉直 ODE 传输路径，显著减少高分图像/视频生成的采样步数。',
    keyTakeaway: 'Flow Matching 回归直线速度场 x₁-x₀，轨迹笔直大幅压缩采样步数。',
    tags: ['Flow Matching', 'Rectified Flow', 'ODE'],
  },
  {
    id: 'mmw-f4',
    trackId: 'multimodal-world-models',
    dimension: 'formula',
    difficulty: 'advanced',
    prompt: '一段 5 秒 24fps 的 `720×1280` 视频（120 帧）经因果 3D VAE（时间 4×、空间 8×8 压缩，潜通道 16）后再做 `1×2×2` 时空切块送入 DiT，产生的时空潜 Token 总数为？',
    correct: '$30 \\times (90/2) \\times (160/2) = 30 \\times 45 \\times 80 = 108,000$ 个时空 Token（原始像素超 3.3 亿，压缩超 3000 倍）',
    distractors: [
      '$120 \\times 720 \\times 1280 = 110,592,000$ 个 Token，3D VAE 不改变时空分辨率',
      '$30 \\times 90 \\times 160 = 432,000$ 个 Token，因为 `1×2×2` 切块不缩减空间 Token 数',
      '$120 \\times 16 = 1,920$ 个 Token，每帧无论多高分辨率都只占 16 个 Token',
    ],
    explanation: '先经 $4\\times 8\\times 8$ 压缩得 `[30, 90, 160, 16]`，再按 `1×2×2` patchify 得 $30 \\times 45 \\times 80 = 108,000$ 个时空 Token；同时因果设计保证首帧可独立编码，支持图文同训。',
    keyTakeaway: '因果 3D VAE（4×8×8）+ 时空 Patchify 把亿级视频像素压至可控十万级 Token。',
    tags: ['3D VAE', '视频生成', 'DiT'],
  },
  {
    id: 'mmw-a1',
    trackId: 'multimodal-world-models',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '为让 VLM 看清 `1344×672` 宽屏架构图里的 10px 细小标注文字与复杂表格，现代多模态架构（如 AnyRes / Qwen2-VL 原生动态分辨率）如何替代固定 `336×336` 缩图？',
    correct: '采用动态网格切片 + 全局缩略图（AnyRes）或基于 2D M-RoPE 的原生动态分辨率合并网格，保留原始宽高比与高清局部细节而不糊成马赛克',
    distractors: [
      '先把图片缩成 `224×224` 灰度图，再靠 LLM 文本脑补模糊区域里的数字和文字',
      '把宽屏图强行裁剪成中心正方形丢弃左右两端 50% 的架构图内容',
      '禁止使用视觉编码器，要求用户先把所有架构图手动抄写为纯文本再提问',
    ],
    explanation: '硬缩放到 `336×336` 会把宽屏图字高压到仅数像素彻底丢失 OCR 信息；AnyRes 与原生动态分辨率（2D M-RoPE）既保局部高清又保二维空间坐标拓扑。',
    keyTakeaway: 'AnyRes 切片与 2D-RoPE 原生动态分辨率是 VLM 看清小字与宽图的底层秘诀。',
    tags: ['AnyRes', 'M-RoPE', '高分辨率 VLM'],
  },
  {
    id: 'mmw-a2',
    trackId: 'multimodal-world-models',
    dimension: 'architecture',
    difficulty: 'intermediate',
    prompt: '为何 Flux / SD3 / Wan 等新一代图像与视频生成模型从 U-Net 全面转向 DiT / MMDiT，并在条件注入中采用 AdaLN-Zero？',
    correct: 'DiT 具备更优的 Transformer 算力扩展律，AdaLN-Zero 初始化残差门控 $\\alpha=0$ 让网络以恒等映射稳态启动，MMDiT 双流联合自注意力让图文双向深度对齐',
    distractors: [
      '因为 U-Net 只能生成黑白低清图，完全无法在 VAE 潜空间里工作',
      'AdaLN-Zero 把时间步嵌入直接设为全零常量，彻底取消了去噪步数条件',
      'MMDiT 把所有文本 Token 删掉只保留图像自注意力，从而提高生成速度',
    ],
    explanation: 'DiT 将标准化 Transformer 块引入潜空间扩散，AdaLN-Zero（零初始化门控）显著稳住深层训练初期梯度，MMDiT 让文本与图像各自保持独立投影权重又在联合注意力中双向交互。',
    keyTakeaway: 'DiT 吃透扩展律，AdaLN-Zero 稳态冷启，MMDiT 实现图文双向联合注意力。',
    tags: ['DiT', 'MMDiT', 'AdaLN-Zero'],
  },
  {
    id: 'mmw-a3',
    trackId: 'multimodal-world-models',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '在构建“既能高精度看图 OCR、又能生成照片级图像”的统一多模态模型（如 Janus-Pro / Transfusion / BAGEL）时，为何主流演进为“理解-生成解耦编码 + 共享主干（AR 文本 + Diffusion/Flow 图像双头）”？',
    correct: '理解任务需要高度抽象语义特征，生成任务需要精细底层像素/纹理重建，单一离散 VQ 编码器存在表征冲突；解耦编码 + AR/扩散混合双头兼顾高理解精度与低 FID 画质',
    distractors: [
      '因为 Transformer 主干无法同时处理超过 2 种不同损失函数，必须拆成两个完全不共享权重的服务器',
      '纯离散 VQ-AR 生成图像画质永远高于连续流匹配，改用双头只是为了兼容旧 GPU',
      '解耦编码的目的是在图像理解分支里也强行加入高斯扩散噪声提升 OCR 精度',
    ],
    explanation: '理解重高层语义不变性、生成重底层像素保真度，纯离散单一视觉分词器会顾此失彼；解耦视觉理解/生成通道并在统一主干上联合 AR + Flow/Diffusion 成为当前最优解。',
    keyTakeaway: '理解重语义抽象、生成重像素保真，解耦编码 + AR/扩散双头化解特征冲突。',
    tags: ['统一多模态', 'Transfusion', 'Janus-Pro'],
  },
  {
    id: 'mmw-a4',
    trackId: 'multimodal-world-models',
    dimension: 'architecture',
    difficulty: 'advanced',
    prompt: '对比像素级交互视频世界模型（如 Genie/Cosmos）与隐空间联合预测架构（JEPA / V-JEPA），V-JEPA 放弃像素级重建的核心架构洞察是什么？',
    correct: '现实世界充满与决策无关的随机高频背景细节（如树叶晃动/水面反光）；在抽象特征空间预测未来表征可跳过不可预测像素噪声，把容量集中到物体恒存与物理动力学规律',
    distractors: [
      '因为像素级视频模型无法在 GPU 上训练，只有 JEPA 能在现代显卡运行',
      'JEPA 直接把未来视频存成无损 MP4 字典查表，因此不需要任何预测器网络',
      '隐空间预测天然输出 4K 电影级 RGB 视频画面，无需任何额外解码器',
    ],
    explanation: '像素级生成把大量算力耗费在预测随机纹理细节上；JEPA 在表征空间预测未来（辅以 EMA 目标编码器防塌缩），更高效地捕捉物理规律与因果结构。',
    keyTakeaway: 'JEPA 在抽象表征空间做未来预测，剔除无关像素噪声聚焦物理动力学。',
    tags: ['V-JEPA', 'World Model', '隐空间预测'],
  },
  {
    id: 'mmw-p1',
    trackId: 'multimodal-world-models',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】一段 30 秒 1fps 视频（每帧 576 视觉 tokens，总计 17,280 tokens）直接喂给 VLM 做问答，Prefill 延迟高达 9 秒且显存 OOM。如何在几乎不掉精度的前提下大幅压缩算力账？',
    correct: '采用 `2×2` Pixel Shuffle 空间合并（立减 4×）并在 LLM 浅层结合注意力打分剪枝（如 FastV）丢弃低关注度静止背景 Token，将有效序列压降 75%+ 而精度几乎无损',
    distractors: [
      '把视频帧率强行提到 60fps 并把每帧放大到 4K，利用更多冗余帧抵消 OOM',
      '直接删除视频前 29 帧只留最后 1 帧，所有时空动作问答都靠最后 1 帧猜测',
      '把所有视觉 Token 的浮点精度从 BF16 升到 FP64 以减少矩阵乘法次数',
    ],
    explanation: '视频与高分图存在极高时空冗余（大量静止背景块在浅层注意力权接近 0），空间合并 + 浅层注意力剪枝（FastV）可砍掉近 80% Prefill FLOPs 而精度波动不到 0.5%。',
    keyTakeaway: '空间合并（Pixel Shuffle）+ 浅层注意力剪枝（FastV）根治视频视觉 Token 爆炸。',
    tags: ['FastV', 'Pixel Shuffle', 'Token 压缩'],
  },
  {
    id: 'mmw-p2',
    trackId: 'multimodal-world-models',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】团队搭建实时音视频多模态助手，采用“ASR 转文字 → VLM 看图生成文字 → TTS 合成语音”三段串行级联管线，结果端到端响应高达 2.1 秒、用户无法中途打断且模型听不出焦急语气。架构级解法是？',
    correct: '转向原生多模态早期融合（Omni-Modal）架构：音频经低帧率 Token 化与视觉帧交错送入统一骨干，端到端直出语音 Token 支持全双工打断，首音延迟可压至 ~300ms',
    distractors: [
      '在 ASR 和 LLM 之间再串联一个翻译模型和一个语法纠错模型以提升准确率',
      '要求用户每次说完话后手动等待 5 秒再按回车键，避免触发打断冲突',
      '把 TTS 语速强行调快 4 倍以掩盖前序级联等待造成的 2 秒静音空白',
    ],
    explanation: '三段级联不仅累加各阶段首字延迟，而且 ASR 转纯文本会永久丢失语调、停顿与情绪副语言信息；原生 Omni 早期融合统一建模图文音流。',
    keyTakeaway: '级联 ASR→LLM→TTS 丢语气且延迟高，原生 Omni 早期融合实现低延迟全双工。',
    tags: ['Omni-Modal', '早期融合', '全双工'],
  },
  {
    id: 'mmw-p3',
    trackId: 'multimodal-world-models',
    dimension: 'antipattern',
    difficulty: 'intermediate',
    prompt: '【反模式诊断】为了快速上线“文生视频”功能，某团队直接把一张张独立文生图模型生成的 24 帧画面拼成 1 秒视频，结果人物衣服颜色、背景家具每帧剧烈闪烁跳变。根本原因在于？',
    correct: '独立 2D 帧生成缺乏时空联合建模与跨帧潜空间一致性约束；必须引入因果 3D VAE 联合编码与 3D 时空注意力（及 3D RoPE）才能维持帧间主体外观与运动连续性',
    distractors: [
      '因为 24fps 帧率太低，只要把独立生图数量增加到 120 帧/秒闪烁就会自然消失',
      '只需给每帧单独加上高斯模糊滤镜就能保证人物衣服颜色完全不变',
      '是因为使用了同一句文本 Prompt，每帧随机换不同 Prompt 才能保持稳定',
    ],
    explanation: '单帧 2D 扩散对细微噪声高度敏感，脱离时间维度的独立去噪必然出现身份闪烁；3D VAE + 时空注意力使帧间信息在潜空间深度耦合。',
    keyTakeaway: '逐帧拼图必然闪烁，视频一致性依赖 3D VAE 与时空联合注意力建模。',
    tags: ['3D VAE', '视频一致性', '反模式'],
  },
  {
    id: 'mmw-p4',
    trackId: 'multimodal-world-models',
    dimension: 'antipattern',
    difficulty: 'advanced',
    prompt: '【反模式诊断】训练自监督 JEPA 隐空间世界模型时，团队移除了目标编码器的 Stop-Gradient 与 EMA 动量更新，让两个对称编码器一起端到端最小化 $\\|\\hat{s}_{t+1} - s_{t+1}\\|_2^2$，训练 500 步 Loss 就完美降到 `0.0000` 但下游任务准确率掉到随机水平。发生了什么？',
    correct: '发生表征塌缩（Representation Collapse）：两个编码器走捷径把所有画面都映射为同一个常数零向量使预测误差瞬间归零；必须恢复 Stop-Gradient + EMA 目标编码器或方差-协方差正则',
    distractors: [
      '说明世界模型已经完全掌握了宇宙全部物理定律，下游测试集标注有误',
      '是因为学习率太小，把学习率放大 100 倍就能防止 Loss 降到 0',
      '是因为没有加入 MSE 像素解码损失，隐空间预测在数学上永远无法非零收敛',
    ],
    explanation: '没有负样本对比或非对称 EMA/Stop-Grad 约束时，联合嵌入架构的平凡最优解就是输出恒定常数向量（Collapse），Loss 为 0 却丧失一切判别信息。',
    keyTakeaway: 'JEPA 缺 Stop-Grad/EMA 非对称约束会瞬间表征塌缩，Loss 归零却毫无语义。',
    tags: ['JEPA', '表征塌缩', 'Stop-Gradient'],
  },
];

// ============================================================================
// 确定性哈希与 PRNG 工具
// ============================================================================

function fnv1a32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normalizeTextKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function materializeBankQuestion(raw: RawBankQuestion, rng: () => number): ExamQuestion {
  const rawOptions = shuffleWithRng(
    [
      { text: raw.correct, isCorrect: true },
      ...raw.distractors.map((text) => ({ text, isCorrect: false })),
    ],
    rng,
  );
  const options: ExamOption[] = rawOptions.map((item, idx) => ({
    label: EXAM_OPTION_LABELS[idx],
    text: item.text,
    isCorrect: item.isCorrect,
  }));
  const correctIndex = options.findIndex((o) => o.isCorrect);

  return {
    id: raw.id,
    trackId: raw.trackId,
    dimension: raw.dimension,
    dimensionLabel: EXAM_DIMENSION_META[raw.dimension].label,
    difficulty: raw.difficulty,
    prompt: raw.prompt,
    options,
    correctIndex,
    explanation: raw.explanation,
    keyTakeaway: raw.keyTakeaway,
    source: 'bank',
    sourceUrl: `/collections`,
    sourceTitle: `${getExamTrackSpec(raw.trackId).title} · 认证题库`,
    tags: [...raw.tags],
  };
}

function inferDimensionFromCard(card: FlashcardItem): ExamQuestionDimension {
  const text = `${card.question} ${card.answer} ${(card.tags || []).join(' ')}`.toLowerCase();
  if (/反模式|踩坑|陷阱|崩塌|雪崩|泄漏|故障|阻塞|抖动|作弊|hacking|collapse|oom|429/.test(text)) {
    return 'antipattern';
  }
  if (/公式|\$|方程|推导|梯度|复杂度|o\(|kl|softmax|sigmoid|矩阵|方差|偏差|量化|算术强度|bellman|elbo/.test(text)) {
    return 'formula';
  }
  return 'architecture';
}

function isCoreTrackId(track: string | undefined): track is CoreCurriculumTrackId {
  return Boolean(track && (CORE_TRACK_IDS as readonly string[]).includes(track));
}

function buildDeckDerivedQuestions(
  trackId: ExamTrackId,
  cards: readonly FlashcardItem[],
  maxCount: number,
  rng: () => number,
): ExamQuestion[] {
  if (!Array.isArray(cards) || cards.length < 4 || maxCount <= 0) return [];

  const cleanEntries = cards
    .filter((c) => Boolean(c?.id && c?.question?.trim()))
    .map((card) => {
      const conclusion = extractCardCoreConclusion(card);
      return { card, conclusion, norm: normalizeTextKey(conclusion) };
    })
    .filter((e) => e.conclusion.length >= 8);

  if (cleanEntries.length < 4) return [];

  const matched =
    trackId === 'grand-master'
      ? cleanEntries.filter((e) => isCoreTrackId(e.card.deck_track))
      : cleanEntries.filter((e) => e.card.deck_track === trackId);

  if (matched.length === 0) return [];

  const pickedTargets = shuffleWithRng(matched, rng);
  const derived: ExamQuestion[] = [];
  const usedPrompts = new Set<string>();

  for (const target of pickedTargets) {
    if (derived.length >= maxCount) break;
    const promptKey = normalizeTextKey(target.card.question);
    if (usedPrompts.has(promptKey)) continue;

    // 优先同赛道干扰项，再从全库补齐 3 个互异选项
    const sameTrack = cleanEntries.filter(
      (e) =>
        e.card.id !== target.card.id &&
        e.norm !== target.norm &&
        e.card.deck_track === target.card.deck_track,
    );
    const otherTracks = cleanEntries.filter(
      (e) =>
        e.card.id !== target.card.id &&
        e.norm !== target.norm &&
        e.card.deck_track !== target.card.deck_track,
    );
    const orderedCandidates = [...shuffleWithRng(sameTrack, rng), ...shuffleWithRng(otherTracks, rng)];
    const distractors: string[] = [];
    const seenNorms = new Set<string>([target.norm]);
    for (const cand of orderedCandidates) {
      if (seenNorms.has(cand.norm)) continue;
      seenNorms.add(cand.norm);
      distractors.push(cand.conclusion);
      if (distractors.length === 3) break;
    }
    if (distractors.length < 3) continue;

    const dimension = inferDimensionFromCard(target.card);
    const resolvedTrack: CoreCurriculumTrackId = isCoreTrackId(target.card.deck_track)
      ? target.card.deck_track
      : 'llm-arch-inference';

    const rawOptions = shuffleWithRng(
      [
        { text: target.conclusion, isCorrect: true },
        ...distractors.map((text) => ({ text, isCorrect: false })),
      ],
      rng,
    );
    const options: ExamOption[] = rawOptions.map((item, idx) => ({
      label: EXAM_OPTION_LABELS[idx],
      text: item.text,
      isCorrect: item.isCorrect,
    }));
    const correctIndex = options.findIndex((o) => o.isCorrect);

    usedPrompts.add(promptKey);
    derived.push({
      id: `deck:${target.card.id}`,
      trackId: resolvedTrack,
      dimension,
      dimensionLabel: EXAM_DIMENSION_META[dimension].label,
      difficulty: target.card.difficulty === 'advanced' ? 'advanced' : 'intermediate',
      prompt: target.card.question.trim(),
      options,
      correctIndex,
      explanation: target.card.answer?.trim() || target.conclusion,
      keyTakeaway: target.conclusion,
      source: 'deck',
      sourceUrl: target.card.source_url ?? null,
      sourceTitle: target.card.source_title || target.card.deck_track_label || '专栏闪卡提炼',
      tags: Array.isArray(target.card.tags) ? target.card.tags.slice(0, 4) : [],
    });
  }

  return derived;
}

/**
 * 稳定组装 12 题专栏认证统考试卷：
 * - 5 大单专栏与全栈宗师统考（grand-master）均严格输出 12 道不重复、四选一（ABCD）结构化考题；
 * - 离线或 cards 为空时无缝全量采用内置权威保底题库，零报错；
 * - 有可用专栏卡组时智能融合最多 3 道卡组真题，同时保证三维度（formula / architecture / antipattern）完整覆盖。
 */
export function assembleCurriculumExam(
  trackId: ExamTrackId,
  cards: readonly FlashcardItem[] = [],
  seed?: string | number,
): ExamQuestion[] {
  const safeTrack: ExamTrackId = isValidExamTrackId(trackId) ? trackId : 'llm-arch-inference';
  const effectiveSeed = fnv1a32(
    seed !== undefined ? `${safeTrack}|${String(seed)}` : `${safeTrack}|default-v1`,
  );
  const rng = createMulberry32(effectiveSeed);

  // 从卡组提炼最多 3 道真题（前提是卡库至少有 4 条有效不同结论）
  const deckQuestions = buildDeckDerivedQuestions(safeTrack, cards, 3, rng);
  const usedPrompts = new Set<string>(deckQuestions.map((q) => normalizeTextKey(q.prompt)));

  let selectedBankRaw: RawBankQuestion[] = [];

  if (safeTrack === 'grand-master') {
    // 全栈宗师统考：确保 5 大专栏均衡抽题（每专栏先保底 2 题 = 10 题，再跨专栏补齐剩余）
    const perTrackBuckets = CORE_TRACK_IDS.map((tid) =>
      shuffleWithRng(
        BUILTIN_RAW_BANK.filter((q) => q.trackId === tid && !usedPrompts.has(normalizeTextKey(q.prompt))),
        rng,
      ),
    );
    const chosen: RawBankQuestion[] = [];
    const chosenIds = new Set<string>();
    const needBank = Math.max(0, EXAM_QUESTION_COUNT - deckQuestions.length);

    // 轮询各专栏拿题，保证三维度尽量均衡
    const dimensionCounts: Record<ExamQuestionDimension, number> = {
      formula: deckQuestions.filter((q) => q.dimension === 'formula').length,
      architecture: deckQuestions.filter((q) => q.dimension === 'architecture').length,
      antipattern: deckQuestions.filter((q) => q.dimension === 'antipattern').length,
    };

    for (let round = 0; round < 3 && chosen.length < needBank; round += 1) {
      for (const bucket of perTrackBuckets) {
        if (chosen.length >= needBank) break;
        // 挑出当前维度计数最少的一道题
        const available = bucket.filter((q) => !chosenIds.has(q.id));
        if (available.length === 0) continue;
        available.sort((a, b) => dimensionCounts[a.dimension] - dimensionCounts[b.dimension]);
        const pick = available[0];
        chosen.push(pick);
        chosenIds.add(pick.id);
        dimensionCounts[pick.dimension] += 1;
      }
    }
    selectedBankRaw = chosen;
  } else {
    const trackBank = BUILTIN_RAW_BANK.filter(
      (q) => q.trackId === safeTrack && !usedPrompts.has(normalizeTextKey(q.prompt)),
    );
    const needBank = Math.max(0, EXAM_QUESTION_COUNT - deckQuestions.length);

    // 按维度分组抽题，保障 3 维度均衡覆盖
    const byDim: Record<ExamQuestionDimension, RawBankQuestion[]> = {
      formula: shuffleWithRng(trackBank.filter((q) => q.dimension === 'formula'), rng),
      architecture: shuffleWithRng(trackBank.filter((q) => q.dimension === 'architecture'), rng),
      antipattern: shuffleWithRng(trackBank.filter((q) => q.dimension === 'antipattern'), rng),
    };
    const dimCounts: Record<ExamQuestionDimension, number> = {
      formula: deckQuestions.filter((q) => q.dimension === 'formula').length,
      architecture: deckQuestions.filter((q) => q.dimension === 'architecture').length,
      antipattern: deckQuestions.filter((q) => q.dimension === 'antipattern').length,
    };
    const dims: ExamQuestionDimension[] = ['formula', 'architecture', 'antipattern'];
    const chosen: RawBankQuestion[] = [];

    while (chosen.length < needBank) {
      const sortedDims = [...dims]
        .filter((d) => byDim[d].length > 0)
        .sort((a, b) => dimCounts[a] - dimCounts[b]);
      if (sortedDims.length === 0) break;
      const d = sortedDims[0];
      const next = byDim[d].shift();
      if (next) {
        chosen.push(next);
        dimCounts[d] += 1;
      }
    }
    selectedBankRaw = chosen;
  }

  const bankQuestions = selectedBankRaw.map((raw) => materializeBankQuestion(raw, rng));
  const combined = shuffleWithRng([...bankQuestions, ...deckQuestions], rng).slice(
    0,
    EXAM_QUESTION_COUNT,
  );

  return combined;
}

// ============================================================================
// 判分、防伪指纹与 localStorage 证书持久化
// ============================================================================

export function sanitizeHolderName(name?: string | null): string {
  const cleaned = (name || '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
  return cleaned || DEFAULT_CERT_HOLDER_NAME;
}

/**
 * 生成确定性学术防伪指纹（如 `DL-2026-7A3F`）。
 * 相同 `(trackId, holderName, scorePct, issuedDate, correctCount, totalCount)` 永远输出同一指纹。
 */
export function generateCertFingerprint(params: {
  trackId: ExamTrackId;
  holderName: string;
  scorePct: number;
  issuedDate: string;
  correctCount: number;
  totalCount: number;
}): string {
  const yearMatch = /^(\d{4})/.exec(params.issuedDate || '');
  const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
  const payload = [
    params.trackId,
    sanitizeHolderName(params.holderName).toLowerCase(),
    String(params.scorePct),
    params.issuedDate,
    `${params.correctCount}/${params.totalCount}`,
  ].join('|');
  const hex4 = (fnv1a32(payload) & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  return `DL-${year}-${hex4}`;
}

export function getExamGradeTier(scorePct: number): string {
  if (scorePct >= 92) return 'Distinction · 卓越宗师';
  if (scorePct >= EXAM_PASS_THRESHOLD_PCT) return 'Honors Pass · 荣誉通关';
  if (scorePct >= 60) return 'Near Pass · 差临门一脚';
  return 'Needs Review · 基础重塑';
}

function scoreToStars(pct: number, total: number): number {
  if (total <= 0) return 3;
  if (pct >= 95) return 5;
  if (pct >= 75) return 4;
  if (pct >= 50) return 3;
  if (pct >= 25) return 2;
  return 1;
}

export function gradeExamAttempt(params: {
  trackId: ExamTrackId;
  questions: readonly ExamQuestion[];
  answers: Record<string, number | null | undefined>;
  elapsedSeconds: number;
  holderName?: string;
  issuedAtMs?: number;
}): ExamEvaluationResult {
  const { trackId, questions, answers } = params;
  const issuedAtMs = params.issuedAtMs ?? Date.now();
  const safeElapsed = Math.max(1, Math.floor(params.elapsedSeconds || 1));

  const perQuestionResults: ExamQuestionResult[] = questions.map((question) => {
    const rawSelected = answers[question.id];
    const selectedIndex =
      typeof rawSelected === 'number' && rawSelected >= 0 && rawSelected < question.options.length
        ? rawSelected
        : null;
    const isCorrect = selectedIndex !== null && selectedIndex === question.correctIndex;
    return { question, selectedIndex, isCorrect };
  });

  const totalCount = perQuestionResults.length;
  const answeredCount = perQuestionResults.filter((r) => r.selectedIndex !== null).length;
  const correctCount = perQuestionResults.filter((r) => r.isCorrect).length;
  const wrongItems = perQuestionResults.filter((r) => !r.isCorrect);
  const wrongCount = wrongItems.length;
  const scorePct = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const minRequiredCorrect =
    totalCount === EXAM_QUESTION_COUNT
      ? EXAM_PASS_MIN_CORRECT
      : Math.ceil((totalCount * EXAM_PASS_THRESHOLD_PCT) / 100);
  const passed = totalCount > 0 && scorePct >= EXAM_PASS_THRESHOLD_PCT && correctCount >= minRequiredCorrect;
  const gradeTier = getExamGradeTier(scorePct);

  const dims: ExamQuestionDimension[] = ['formula', 'architecture', 'antipattern'];
  const dimensions: ExamDimensionScore[] = dims.map((dim) => {
    const dimItems = perQuestionResults.filter((r) => r.question.dimension === dim);
    const dimTotal = dimItems.length;
    const dimCorrect = dimItems.filter((r) => r.isCorrect).length;
    const pct = dimTotal > 0 ? Math.round((dimCorrect / dimTotal) * 100) : 0;
    return {
      dimension: dim,
      label: EXAM_DIMENSION_META[dim].label,
      total: dimTotal,
      correct: dimCorrect,
      pct,
      stars: scoreToStars(pct, dimTotal),
    };
  });

  let certificate: CurriculumCertificateRecord | null = null;
  if (passed) {
    const spec = getExamTrackSpec(trackId);
    const holderName = sanitizeHolderName(params.holderName);
    const issuedDate = formatLocalDateKey(issuedAtMs);
    const certId = generateCertFingerprint({
      trackId: spec.id,
      holderName,
      scorePct,
      issuedDate,
      correctCount,
      totalCount,
    });
    certificate = {
      certId,
      trackId: spec.id,
      trackTitle: spec.title,
      englishTitle: spec.englishTitle,
      holderName,
      scorePct,
      correctCount,
      totalCount,
      gradeTier,
      issuedDate,
      issuedAtMs,
      elapsedSeconds: safeElapsed,
      dimensions,
    };
  }

  return {
    trackId,
    totalCount,
    answeredCount,
    correctCount,
    wrongCount,
    scorePct,
    passed,
    gradeTier,
    elapsedSeconds: safeElapsed,
    dimensions,
    perQuestionResults,
    wrongItems,
    certificate,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeDimensionScores(raw: unknown): ExamDimensionScore[] {
  const fallback: ExamDimensionScore[] = (['formula', 'architecture', 'antipattern'] as const).map(
    (d) => ({
      dimension: d,
      label: EXAM_DIMENSION_META[d].label,
      total: 4,
      correct: 3,
      pct: 75,
      stars: 4,
    }),
  );
  if (!Array.isArray(raw)) return fallback;
  const cleaned: ExamDimensionScore[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ExamDimensionScore>;
    if (obj.dimension !== 'formula' && obj.dimension !== 'architecture' && obj.dimension !== 'antipattern') {
      continue;
    }
    const total = Math.max(0, Math.floor(Number(obj.total ?? 0)));
    const correct = Math.max(0, Math.min(total || 12, Math.floor(Number(obj.correct ?? 0))));
    const pct = Math.max(0, Math.min(100, Math.round(Number(obj.pct ?? 0))));
    const stars = Math.max(1, Math.min(5, Math.round(Number(obj.stars ?? scoreToStars(pct, total)))));
    cleaned.push({
      dimension: obj.dimension,
      label: EXAM_DIMENSION_META[obj.dimension].label,
      total,
      correct,
      pct,
      stars,
    });
  }
  return cleaned.length === 3 ? cleaned : fallback;
}

export function readCurriculumCerts(): CurriculumCertStore {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(CURRICULUM_CERTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: CurriculumCertStore = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!isValidExamTrackId(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Partial<CurriculumCertificateRecord>;
      const scorePct = Math.round(Number(rec.scorePct));
      if (!Number.isFinite(scorePct) || scorePct < EXAM_PASS_THRESHOLD_PCT || scorePct > 100) {
        continue;
      }
      const spec = getExamTrackSpec(k);
      const totalCount = Math.max(1, Math.floor(Number(rec.totalCount ?? EXAM_QUESTION_COUNT)));
      const correctCount = Math.max(
        0,
        Math.min(totalCount, Math.floor(Number(rec.correctCount ?? Math.round((scorePct / 100) * totalCount)))),
      );
      const holderName = sanitizeHolderName(rec.holderName);
      const issuedDate =
        typeof rec.issuedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.issuedDate)
          ? rec.issuedDate
          : formatLocalDateKey(Number(rec.issuedAtMs) || Date.now());
      const certId =
        typeof rec.certId === 'string' && /^DL-\d{4}-[0-9A-F]{4}$/.test(rec.certId)
          ? rec.certId
          : generateCertFingerprint({
              trackId: k,
              holderName,
              scorePct,
              issuedDate,
              correctCount,
              totalCount,
            });
      clean[k] = {
        certId,
        trackId: k,
        trackTitle: spec.title,
        englishTitle: spec.englishTitle,
        holderName,
        scorePct,
        correctCount,
        totalCount,
        gradeTier: typeof rec.gradeTier === 'string' && rec.gradeTier.trim() ? rec.gradeTier : getExamGradeTier(scorePct),
        issuedDate,
        issuedAtMs: Number.isFinite(Number(rec.issuedAtMs)) ? Number(rec.issuedAtMs) : Date.now(),
        elapsedSeconds: Math.max(1, Math.floor(Number(rec.elapsedSeconds ?? 60))),
        dimensions: sanitizeDimensionScores(rec.dimensions),
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeCurriculumCerts(store: CurriculumCertStore): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CURRICULUM_CERTS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 隐私模式或存储配额满时静默降级
  }
}

export function saveCurriculumCert(cert: CurriculumCertificateRecord): CurriculumCertStore {
  const current = readCurriculumCerts();
  const next: CurriculumCertStore = {
    ...current,
    [cert.trackId]: cert,
  };
  writeCurriculumCerts(next);
  return next;
}

export function updateCertHolderName(
  cert: CurriculumCertificateRecord,
  newHolderName: string,
): CurriculumCertificateRecord {
  const holderName = sanitizeHolderName(newHolderName);
  const certId = generateCertFingerprint({
    trackId: cert.trackId,
    holderName,
    scorePct: cert.scorePct,
    issuedDate: cert.issuedDate,
    correctCount: cert.correctCount,
    totalCount: cert.totalCount,
  });
  return {
    ...cert,
    holderName,
    certId,
  };
}

export function clearCurriculumCerts(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CURRICULUM_CERTS_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// ============================================================================
// 赛博学术荣誉证书 SVG 生成器（严格 XML 转义防注入 + 零 foreignObject）
// ============================================================================

export function escapeXml(input: string): string {
  return String(input ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildStarsString(stars: number): string {
  const clamped = Math.max(1, Math.min(5, Math.round(stars)));
  return `${'★'.repeat(clamped)}${'☆'.repeat(5 - clamped)}`;
}

function buildFingerprintMatrixRects(certId: string, accentHex: string): string {
  const hashA = fnv1a32(`mat-a|${certId}`);
  const hashB = fnv1a32(`mat-b|${certId}`);
  const cells: string[] = [];
  const startX = 1044;
  const startY = 676;
  const size = 14;
  const gap = 4;

  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      const idx = row * 5 + col;
      // 四角定位点恒亮，内部由确定性哈希位决定
      const isCorner = (row === 0 || row === 4) && (col === 0 || col === 4);
      const bit = idx < 16 ? (hashA >>> idx) & 1 : (hashB >>> (idx - 16)) & 1;
      const on = isCorner || bit === 1;
      const x = startX + col * (size + gap);
      const y = startY + row * (size + gap);
      cells.push(
        `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="2.5" fill="${
          on ? escapeXml(accentHex) : '#1E293B'
        }" fill-opacity="${on ? (isCorner ? '0.95' : '0.78') : '0.65'}"/>`,
      );
    }
  }
  return cells.join('');
}

export function formatExamDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * 生成 1200×840 赛博学术荣誉证书纯矢量 SVG 字符串（所有动态文本严格 XML 转义，零 script/foreignObject）。
 */
export function buildCertificateSvg(cert: CurriculumCertificateRecord): string {
  const spec = getExamTrackSpec(cert.trackId);
  const accent = escapeXml(spec.accentHex);
  const secondary = escapeXml(spec.secondaryHex);
  const safeCertId = escapeXml(cert.certId);
  const safeHolder = escapeXml(sanitizeHolderName(cert.holderName));
  const safeTrackTitle = escapeXml(cert.trackTitle || spec.title);
  const safeEnglishTitle = escapeXml(cert.englishTitle || spec.englishTitle);
  const safeGradeTier = escapeXml(cert.gradeTier);
  const safeIssuedDate = escapeXml(cert.issuedDate);
  const safeDuration = escapeXml(formatExamDuration(cert.elapsedSeconds));
  const safeCode = escapeXml(spec.certCodePrefix);
  const scoreText = `${Math.max(0, Math.min(100, Math.round(cert.scorePct)))}%`;
  const ratioText = `${cert.correctCount}/${cert.totalCount}`;

  const holderFontSize = safeHolder.length > 26 ? 32 : safeHolder.length > 18 ? 38 : 44;

  const dims =
    cert.dimensions && cert.dimensions.length === 3
      ? cert.dimensions
      : sanitizeDimensionScores(cert.dimensions);

  const dimCardsSvg = dims
    .map((d, idx) => {
      const cardX = 110 + idx * 336;
      const cardY = 486;
      const dimMeta = EXAM_DIMENSION_META[d.dimension];
      const safeLabel = escapeXml(dimMeta.label);
      const safeEng = escapeXml(dimMeta.english);
      const safeStars = escapeXml(buildStarsString(d.stars));
      const safePct = `${Math.max(0, Math.min(100, Math.round(d.pct)))}%`;
      const barWidth = Math.round((Math.max(0, Math.min(100, d.pct)) / 100) * 260);

      return `<g>
        <rect x="${cardX}" y="${cardY}" width="308" height="122" rx="14" fill="#0F172A" fill-opacity="0.86" stroke="${accent}" stroke-opacity="0.28" stroke-width="1.2"/>
        <text x="${cardX + 24}" y="${cardY + 30}" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11" letter-spacing="1.6">${safeEng}</text>
        <text x="${cardX + 24}" y="${cardY + 56}" fill="#F8FAFC" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="16" font-weight="700">${safeLabel}</text>
        <text x="${cardX + 24}" y="${cardY + 88}" fill="${accent}" font-family="system-ui, sans-serif" font-size="19" letter-spacing="2">${safeStars}</text>
        <text x="${cardX + 284}" y="${cardY + 87}" text-anchor="end" fill="#E2E8F0" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="15" font-weight="700">${safePct}</text>
        <rect x="${cardX + 24}" y="${cardY + 100}" width="260" height="6" rx="3" fill="#1E293B"/>
        <rect x="${cardX + 24}" y="${cardY + 100}" width="${barWidth}" height="6" rx="3" fill="url(#accentGrad)"/>
      </g>`;
    })
    .join('\n');

  const matrixSvg = buildFingerprintMatrixRects(cert.certId, spec.accentHex);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="840" viewBox="0 0 1200 840" role="img" aria-label="DevLog Academic Mastery Certificate ${safeCertId}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#050914"/>
      <stop offset="52%" stop-color="#0B1326"/>
      <stop offset="100%" stop-color="#070E1E"/>
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="${secondary}"/>
    </linearGradient>
    <radialGradient id="glowLeft" cx="18%" cy="16%" r="52%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowRight" cx="84%" cy="82%" r="48%">
      <stop offset="0%" stop-color="${secondary}" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="${secondary}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="cyberGrid" width="36" height="36" patternUnits="userSpaceOnUse">
      <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#94A3B8" stroke-opacity="0.07" stroke-width="1"/>
    </pattern>
  </defs>

  <!-- Background & Cyber Grid -->
  <rect width="1200" height="840" fill="url(#bgGrad)"/>
  <rect width="1200" height="840" fill="url(#cyberGrid)"/>
  <rect width="1200" height="840" fill="url(#glowLeft)"/>
  <rect width="1200" height="840" fill="url(#glowRight)"/>

  <!-- Double Architectural Frame -->
  <rect x="28" y="28" width="1144" height="784" rx="22" fill="none" stroke="${accent}" stroke-opacity="0.34" stroke-width="1.5"/>
  <rect x="42" y="42" width="1116" height="756" rx="16" fill="none" stroke="#94A3B8" stroke-opacity="0.16" stroke-width="1"/>

  <!-- HUD Corner Brackets -->
  <path d="M 56 90 L 56 56 L 90 56" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 1110 56 L 1144 56 L 1144 90" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 56 750 L 56 784 L 90 784" fill="none" stroke="${secondary}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 1110 784 L 1144 784 L 1144 750" fill="none" stroke="${secondary}" stroke-width="3" stroke-linecap="round"/>

  <!-- Top Header Strip -->
  <rect x="86" y="76" width="248" height="34" rx="17" fill="${accent}" fill-opacity="0.15" stroke="${accent}" stroke-opacity="0.45" stroke-width="1"/>
  <text x="210" y="98" text-anchor="middle" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="13" font-weight="700" letter-spacing="1.6">DEVLOG · AI ACADEMY</text>

  <rect x="350" y="76" width="114" height="34" rx="17" fill="#1E293B" stroke="#334155" stroke-width="1"/>
  <text x="407" y="98" text-anchor="middle" fill="#CBD5E1" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="700" letter-spacing="1.4">TRACK · ${safeCode}</text>

  <text x="1114" y="92" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.5">VERIFICATION FINGERPRINT</text>
  <text x="1114" y="114" text-anchor="end" fill="#F8FAFC" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="17" font-weight="700" letter-spacing="1.8">${safeCertId}</text>

  <!-- Title Section -->
  <text x="600" y="164" text-anchor="middle" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="14" font-weight="700" letter-spacing="4.2">CERTIFICATE OF ACADEMIC MASTERY</text>
  <text x="600" y="202" text-anchor="middle" fill="#94A3B8" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="15" letter-spacing="2">兹授予通过 DevLog AI 系统专栏通关认证统考之研究者</text>

  <!-- Researcher Signature -->
  <text x="600" y="274" text-anchor="middle" fill="#FFFFFF" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="${holderFontSize}" font-weight="800" letter-spacing="1.2">${safeHolder}</text>
  <rect x="320" y="294" width="560" height="2.5" rx="1.25" fill="url(#accentGrad)"/>

  <!-- Track Name & English Subtitle -->
  <text x="600" y="346" text-anchor="middle" fill="#F8FAFC" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="29" font-weight="800" letter-spacing="0.8">${safeTrackTitle} · 通关认证</text>
  <text x="600" y="376" text-anchor="middle" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="14" letter-spacing="1.1">${safeEnglishTitle}</text>

  <!-- Score & Grade Pill -->
  <rect x="330" y="402" width="540" height="54" rx="27" fill="#0F172A" fill-opacity="0.92" stroke="${accent}" stroke-opacity="0.48" stroke-width="1.4"/>
  <text x="415" y="436" text-anchor="middle" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="23" font-weight="800">${scoreText}</text>
  <line x1="480" y1="414" x2="480" y2="444" stroke="#334155" stroke-width="1.2"/>
  <text x="546" y="435" text-anchor="middle" fill="#E2E8F0" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="16" font-weight="700">命中 ${ratioText}</text>
  <line x1="612" y1="414" x2="612" y2="444" stroke="#334155" stroke-width="1.2"/>
  <text x="738" y="435" text-anchor="middle" fill="#F8FAFC" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="14" font-weight="700">${safeGradeTier}</text>

  <!-- Three Capability Dimensions -->
  ${dimCardsSvg}

  <!-- Footer Metadata, Vector Seal & Deterministic Matrix -->
  <line x1="86" y1="642" x2="1114" y2="642" stroke="#334155" stroke-opacity="0.7" stroke-width="1"/>

  <text x="110" y="684" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.6">ISSUED DATE / 签发日期</text>
  <text x="110" y="710" fill="#F8FAFC" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" font-weight="700">${safeIssuedDate}</text>
  <text x="110" y="742" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12">EXAM DURATION: ${safeDuration} · THRESHOLD: &gt;= 80%</text>
  <text x="110" y="766" fill="#64748B" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12">VERIFY AT https://blog.qianxi7988.me/deck?mode=exam</text>

  <!-- Academic Vector Crest Seal -->
  <g transform="translate(600, 718)">
    <circle r="54" fill="#0B1326" stroke="${accent}" stroke-width="2" stroke-opacity="0.8"/>
    <circle r="44" fill="none" stroke="${secondary}" stroke-width="1.2" stroke-dasharray="4 3" stroke-opacity="0.75"/>
    <polygon points="0,-24 6,-7 24,-7 10,4 15,21 0,11 -15,21 -10,4 -24,-7 -6,-7" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="1.4"/>
    <text x="0" y="5" text-anchor="middle" fill="#F8FAFC" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="800" letter-spacing="1.2">${safeCode}</text>
    <text x="0" y="34" text-anchor="middle" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" letter-spacing="1.5">CERTIFIED</text>
  </g>

  <!-- Deterministic Verification Matrix -->
  <g>
    <text x="1024" y="694" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.4">CRYPTOGRAPHIC HASH</text>
    <text x="1024" y="718" text-anchor="end" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="15" font-weight="700" letter-spacing="1.4">${safeCertId}</text>
    <text x="1024" y="744" text-anchor="end" fill="#64748B" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11">DEVLOG · QIANXI</text>
    <text x="1024" y="764" text-anchor="end" fill="#64748B" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11">ANTI-FORGERY SEAL</text>
    ${matrixSvg}
  </g>
</svg>`;
}

/**
 * 构建可嵌入 GitHub Profile / Obsidian 的 Markdown 认证徽章代码。
 */
export function buildCertMarkdownBadge(cert: CurriculumCertificateRecord): string {
  const spec = getExamTrackSpec(cert.trackId);
  const encodeShieldPart = (s: string) =>
    encodeURIComponent(s.replace(/-/g, '--').replace(/_/g, '__'));
  const label = encodeShieldPart(`DevLog ${spec.badgeSlug}`);
  const message = encodeShieldPart(`${cert.scorePct}% · ${cert.certId}`);
  const colorHex = spec.accentHex.replace('#', '');
  const badgeUrl = `https://img.shields.io/badge/${label}-${message}-${colorHex}?style=for-the-badge&logo=bookstack&logoColor=white`;
  const examUrl = `https://blog.qianxi7988.me/deck?mode=exam&track=${cert.trackId}`;
  const altText = `DevLog ${cert.trackTitle} 通关认证 (${cert.scorePct}% · ${cert.certId})`;

  return [
    `[![${altText}](${badgeUrl})](${examUrl})`,
    `<!-- DevLog Curriculum Certification | Holder: ${sanitizeHolderName(cert.holderName)} | Track: ${cert.trackId} | Score: ${cert.correctCount}/${cert.totalCount} (${cert.scorePct}%) | Fingerprint: ${cert.certId} | Issued: ${cert.issuedDate} -->`,
  ].join('\n');
}

/**
 * 触发 `.svg` 矢量荣誉证书下载。
 */
export function downloadCertificateSvg(cert: CurriculumCertificateRecord): void {
  const svg = buildCertificateSvg(cert);
  const filename = `devlog-cert-${cert.trackId}-${cert.certId}.svg`;
  triggerTextFileDownload(filename, svg, 'image/svg+xml;charset=utf-8');
}

/**
 * 将赛博学术荣誉证书 SVG 渲染为 `2× Retina PNG`（2400×1680）并触发本地下载。
 */
export async function exportCertificateToRetinaPng(
  cert: CurriculumCertificateRecord,
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('当前环境不支持 PNG 导出');
  }
  const svgString = buildCertificateSvg(cert);
  const width = 1200;
  const height = 840;
  const scale = 2;

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG 渲染为图像失败'));
      image.src = blobUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器 Canvas 上下文不可用');
    }

    ctx.scale(scale, scale);
    ctx.fillStyle = '#050914';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = `devlog-cert-${cert.trackId}-${cert.certId}-2x.png`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
