import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookA,
  BookOpen,
  Calculator,
  Check,
  Code2,
  Compass,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  FileCode2,
  Flame,
  FlaskConical,
  Gauge,
  GitBranch,
  GitCompareArrows,
  Globe,
  Layers,
  Library,
  Lock,
  MessageSquare,
  Microscope,
  Network,
  Newspaper,
  Radar,
  Route as RouteIcon,
  Rss,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Swords,
  Terminal,
  Workflow,
  Zap,
} from 'lucide-react';
import { useSiteBootstrap } from '../contexts/SiteBootstrapContext';
import { useToast } from '../components/Toast';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import { EditorialAuroraBackdrop, RollingNumber, SpotlightCard, SplitText } from '../components/motion';
import { usePageMeta } from '../utils/pageMeta';

export type ArchitectureLayerId = 'cache' | 'sandbox' | 'antislop' | 'clientside' | 'protocols';
export type CapabilityCategoryId = 'all' | 'wave9' | 'sandbox' | 'research' | 'knowledge';

export interface ResearchPillar {
  id: string;
  index: string;
  title: string;
  english: string;
  summary: string;
  keywords: readonly string[];
  accentClass: string;
  badgeClass: string;
  href: string;
  ctaLabel: string;
}

export interface ArchitectureStage {
  step: string;
  name: string;
  detail: string;
  tag: string;
}

export interface ArchitectureMetric {
  label: string;
  value: string;
}

export interface ArchitectureLayer {
  id: ArchitectureLayerId;
  index: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  badge: string;
  tradeoffTitle: string;
  tradeoffBody: string;
  rejectedAlternative: string;
  accentHex: string;
  accentSoftClass: string;
  accentBorderClass: string;
  accentTextClass: string;
  icon: React.ComponentType<{ className?: string }>;
  metrics: readonly ArchitectureMetric[];
  stages: readonly ArchitectureStage[];
  ctaLabel: string;
  ctaTo: string;
}

export interface OpenProtocolEntry {
  id: string;
  label: string;
  path: string;
  spec: string;
  note: string;
}

export interface CapabilityLaunchItem {
  id: string;
  title: string;
  desc: string;
  path: string;
  category: Exclude<CapabilityCategoryId, 'all'>;
  categoryLabel: string;
  badge?: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const RESEARCH_PILLARS: readonly ResearchPillar[] = [
  {
    id: 'rl-alignment',
    index: '01',
    title: '强化学习与后训练对齐',
    english: 'RL / GRPO / DPO',
    summary:
      '从马尔可夫决策、贝尔曼最优方程一路推演至 PPO、无 Critic 组内相对优势 GRPO 与偏好优化，关注奖励塑形稳定性与长链推理对齐效率。',
    keywords: ['PPO', 'GRPO', 'DPO', 'Reward Shaping'],
    accentClass: 'from-violet-500/15 via-violet-500/5 to-transparent dark:from-violet-500/20',
    badgeClass: 'text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200/80 dark:border-violet-500/30',
    href: '/collections',
    ctaLabel: '阅读 RL 专著',
  },
  {
    id: 'optimizers-dynamics',
    index: '02',
    title: '现代优化器与训练动力学',
    english: 'Muon / ZeRO / Scaling',
    summary:
      '剖析一阶与二阶近似、正交动量更新（Muon）、分布式显存切分（ZeRO / FSDP）与学习率缩放律，让训练曲线与显存预算均可手算校验。',
    keywords: ['Muon', 'AdamW', 'ZeRO-3', 'Chinchilla'],
    accentClass: 'from-sky-500/15 via-sky-500/5 to-transparent dark:from-sky-500/20',
    badgeClass: 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/15 border-sky-200/80 dark:border-sky-500/30',
    href: '/lab',
    ctaLabel: '打开算法沙盒',
  },
  {
    id: 'attention-inference',
    index: '03',
    title: '高吞吐注意力与推理系统',
    english: 'MLA / FlashAttention',
    summary:
      '聚焦 KV-Cache 压缩、低秩潜在注意力 MLA、IO 感知的分块 FlashAttention 与 Prefill/Decode Roofline 分析，用系统工程压榨每一字节显存带宽。',
    keywords: ['MLA', 'FlashAttention', 'KV-Cache', 'Roofline'],
    accentClass: 'from-emerald-500/15 via-emerald-500/5 to-transparent dark:from-emerald-500/20',
    badgeClass: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200/80 dark:border-emerald-500/30',
    href: '/calculators',
    ctaLabel: '估算显存与吞吐',
  },
  {
    id: 'sag2-agents',
    index: '04',
    title: '零向量超图检索与安全智能体',
    english: 'Agentic-SAG2 & Read-Only Sandbox',
    summary:
      '以 BM25 倒排索引与多跳实体超图替代昂贵向量库，配合内核级只读容器边界约束智能体能力，让可解释检索与纵深防御在单机环境中可靠落地。',
    keywords: ['Agentic-SAG2', 'BM25', 'FTS5', 'Read-Only'],
    accentClass: 'from-amber-500/15 via-amber-500/5 to-transparent dark:from-amber-500/20',
    badgeClass: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border-amber-200/80 dark:border-amber-500/30',
    href: '/observatory',
    ctaLabel: '查看透明观测台',
  },
];

export const OPEN_PROTOCOLS: readonly OpenProtocolEntry[] = [
  {
    id: 'rss',
    label: 'RSS 2.0',
    path: '/rss.xml',
    spec: 'application/rss+xml',
    note: '全量原创文章与精读订阅源',
  },
  {
    id: 'atom',
    label: 'Atom 1.0',
    path: '/atom.xml',
    spec: 'application/atom+xml',
    note: '标准时间线与阅读器兼容格式',
  },
  {
    id: 'jsonfeed',
    label: 'JSON Feed 1.1',
    path: '/feed.json',
    spec: 'application/feed+json',
    note: '面向程序化消费的结构化订阅',
  },
  {
    id: 'llms',
    label: 'llms.txt',
    path: '/llms.txt',
    spec: 'text/plain',
    note: 'AI 原生站点地图与语料导航清单',
  },
  {
    id: 'sitemap',
    label: 'Sitemap XML',
    path: '/sitemap.xml',
    spec: 'application/xml',
    note: '搜索引擎规范路由索引',
  },
];

export interface V6MilestonePillar {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  badge: string;
  highlights: readonly string[];
  accentClass: string;
  badgeClass: string;
  href: string;
  ctaLabel: string;
}

export const V6_MILESTONE_PILLARS: readonly V6MilestonePillar[] = [
  {
    id: 'weak-etag-304',
    code: 'V6 · 01',
    title: '全站 HTTP Weak ETag 304 零拷贝字节缓存层',
    subtitle: 'PRAGMA data_version / mtime_ns 驱动亚毫秒条件协商',
    badge: 'SUB-MS 304',
    highlights: [
      '覆盖 Prompts、Hotspots、Articles、Forum、Search 五大高频核心链路',
      '贯通 Collections、Stats、Radar、Briefings 公开分析与专题接口',
      '未变更请求直返 304 Not Modified，零冗余 JSON 序列化与带宽回传',
    ],
    accentClass: 'from-sky-500/10 via-transparent to-transparent dark:from-sky-500/15',
    badgeClass:
      'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/15 border-sky-200/80 dark:border-sky-500/30',
    href: '/observatory',
    ctaLabel: '查看 304 实时探针',
  },
  {
    id: 'research-matrix-16',
    code: 'V6 · 02',
    title: '16 大极客科研生态矩阵',
    subtitle: '学习闭环 · 机理可视化 · 算力仿真 · 学术出版全链路',
    badge: '16-MODULE OS',
    highlights: [
      '一至四期 20 条 AI 专栏体系（236 讲）· 一期 5 门通关统考与防伪 SVG / Retina 荣誉证书颁发闭环',
      '8 透镜大模型机理显微镜（PagedAttention / Radix / MTP / EAGLE）',
      '6 维工业算力与 PD 分离 / BF16·FP8·AWQ·NF4·BitNet 全精度量化计算器',
      '80 词条概念血缘词典 + Overleaf LaTeX booktabs / Zotero .ris 出版桥接',
    ],
    accentClass: 'from-violet-500/10 via-transparent to-transparent dark:from-violet-500/15',
    badgeClass:
      'text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200/80 dark:border-violet-500/30',
    href: '/workspace',
    ctaLabel: '打开科研工作台',
  },
  {
    id: 'dual-ast-guard',
    code: 'V6 · 03',
    title: '双 AST 静态工程防线与物理只读沙箱',
    subtitle: '编译期零容忍契约守卫 + 内核级最小权限隔离',
    badge: 'ZERO-DRIFT CI',
    highlights: [
      '全站 61 页 React Rules-of-Hooks #310 零早返回违规 AST 守卫',
      '全仓 0 原生弹窗 AST 守卫（统一收敛为无阻塞 Toast 反馈）',
      '4 层物理只读 qianxi-agent-sandbox（--read-only --cap-drop=ALL 零写权限）',
    ],
    accentClass: 'from-emerald-500/10 via-transparent to-transparent dark:from-emerald-500/15',
    badgeClass:
      'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200/80 dark:border-emerald-500/30',
    href: '/about#architecture-blueprint',
    ctaLabel: '核验架构防线',
  },
];

export const ARCHITECTURE_LAYERS: readonly ArchitectureLayer[] = [
  {
    id: 'cache',
    index: '01',
    shortLabel: 'ETag 304 零拷贝缓存',
    title: '全站 HTTP Weak ETag 304 零拷贝字节缓存层',
    subtitle: 'Cloudflare Edge → Nginx Microcache → Weak ETag 304 (data_version / mtime_ns) → Scheme A 预渲染',
    badge: 'WEAK ETAG 304 · <35ms',
    tradeoffTitle: '用版本戳驱动 304 亚毫秒协商，替代多级分布式缓存集群',
    tradeoffBody:
      '个人研究站点以读多写少为核心特征。与其引入 Redis 哨兵与复杂的消息队列失效协议，不如利用 SQLite 原生 PRAGMA data_version 与快照文件 mtime_ns 生成 Weak ETag：Prompts、Hotspots、Articles、Forum、Search、Collections、Stats、Radar、Briefings 全站公开只读接口支持亚毫秒 304 条件协商，数据变更即瞬时失效，上游再叠加 Nginx /dev/shm 微缓存与 Cloudflare 边缘节点。',
    rejectedAlternative: '放弃：多节点缓存集群 + 复杂双写一致性协调层（运维复杂度远超收益）',
    accentHex: '#0ea5e9',
    accentSoftClass: 'bg-sky-50/80 dark:bg-sky-500/10',
    accentBorderClass: 'border-sky-300 dark:border-sky-500/50',
    accentTextClass: 'text-sky-700 dark:text-sky-300',
    icon: Zap,
    metrics: [
      { label: '目标 P95 首包', value: '<35 ms' },
      { label: '条件协商', value: 'Weak ETag 304' },
      { label: '失效信号', value: 'data_version / mtime_ns' },
      { label: '覆盖链路', value: '9 大核心模块' },
    ],
    stages: [
      {
        step: 'L1',
        name: 'Cloudflare Edge',
        detail: '就近终结 TLS、压缩传输并边缘缓存只读静态 JSON 与不可变构建产物。',
        tag: 'EDGE',
      },
      {
        step: 'L2',
        name: 'Nginx /dev/shm Microcache',
        detail: '热点 API 响应落入内存文件系统微缓存，吸收突发爬虫与并发刷新峰值。',
        tag: 'RAM',
      },
      {
        step: 'L3',
        name: 'PRAGMA data_version 字节缓存',
        detail: 'FastAPI 在 SQLite 写入代数变化时毫秒级失效预序列化响应字节，零脏读。',
        tag: 'IN-PROC',
      },
      {
        step: 'L4',
        name: 'Scheme A 静态预渲染壳',
        detail: '关键阅读页预生成完整 SEO HTML 元信息壳，爬虫与弱网用户即开即读。',
        tag: 'SSR-LITE',
      },
    ],
    ctaLabel: '查看实时工程指标',
    ctaTo: '/observatory',
  },
  {
    id: 'sandbox',
    index: '02',
    shortLabel: '物理只读沙箱',
    title: '100% 物理只读双端 AI 安全沙箱',
    subtitle: '独立最小权限容器边界（--read-only --cap-drop=ALL）+ 零向量 Agentic-SAG2 BM25 超图多跳',
    badge: 'ZERO-WRITE · ZERO-VECTOR',
    tradeoffTitle: '用内核物理隔离取代“请不要写数据库”的提示词祈祷',
    tradeoffBody:
      '系统提示词不是安全边界。站内 AI 智能体运行于独立物理只读容器，挂载脱敏后的静态只读语料快照，主业务库与敏感凭据在操作系统层面完全不可见；检索侧放弃高内存占用的稠密向量库，采用基于 FTS5 的 Agentic-SAG2 BM25 多跳超图检索，每一条引用均可逐词溯源、可审计、零外部索引服务依赖。',
    rejectedAlternative: '放弃：带写权限的 SQL 工具调用 + 常驻高内存向量数据库服务',
    accentHex: '#10b981',
    accentSoftClass: 'bg-emerald-50/80 dark:bg-emerald-500/10',
    accentBorderClass: 'border-emerald-300 dark:border-emerald-500/50',
    accentTextClass: 'text-emerald-700 dark:text-emerald-300',
    icon: ShieldCheck,
    metrics: [
      { label: '写操作能力', value: '0（物理禁止）' },
      { label: 'Linux 权限', value: 'cap-drop=ALL' },
      { label: '检索底座', value: 'FTS5 BM25' },
      { label: '向量库开销', value: '0 MB' },
    ],
    stages: [
      {
        step: 'S1',
        name: '只读根文件系统',
        detail: '容器以 --read-only 启动并丢弃全部 Linux Capabilities，阻断提权与篡改。',
        tag: 'KERNEL',
      },
      {
        step: 'S2',
        name: '脱敏语料单向挂载',
        detail: '仅以只读方式暴露脱敏后的公开文章与知识快照，主业务数据物理隔离。',
        tag: 'ISOLATED',
      },
      {
        step: 'S3',
        name: 'Agentic-SAG2 多跳检索',
        detail: '基于 BM25 词法召回与实体超图邻居扩展，在低内存环境下完成跨篇证据串联。',
        tag: 'SAG2',
      },
      {
        step: 'S4',
        name: '增量锁对账同步',
        detail: '内容发布后经跨进程文件锁增量更新倒排语料库，并定期执行压紧与完整性校验。',
        tag: 'SYNC',
      },
    ],
    ctaLabel: '核验 SAG2 覆盖率',
    ctaTo: '/observatory',
  },
  {
    id: 'antislop',
    index: '03',
    shortLabel: 'Anti-Slop v3',
    title: 'Anti-Slop v3 循证内容质检引擎',
    subtitle: 'arXiv 一手正文/公式/实验表提取 + 事实账本防盲审 + 词频硬熔断',
    badge: 'EVIDENCE-FIRST PIPELINE',
    tradeoffTitle: '宁可退回重修，绝不放行空洞的“AI 味”综述',
    tradeoffBody:
      '高质量技术写作的核心瓶颈不是生成速度，而是事实密度与论证可靠性。流水线强制从一手论文提取正文、公式与实验表格建立事实账本，审稿节点只能依据账本打分，无法靠印象盲审；同时引入高频套话词频硬熔断与参考资料消毒闸门，未达质量阈值的稿件自动进入待精修池，避免低质内容污染知识库。',
    rejectedAlternative: '放弃：只看标题摘要直接扩写 + 无事实锚点的单次模型自评',
    accentHex: '#f59e0b',
    accentSoftClass: 'bg-amber-50/80 dark:bg-amber-500/10',
    accentBorderClass: 'border-amber-300 dark:border-amber-500/50',
    accentTextClass: 'text-amber-700 dark:text-amber-300',
    icon: ScanSearch,
    metrics: [
      { label: '核心机制', value: '事实账本' },
      { label: '套话治理', value: '词频硬熔断' },
      { label: '参考链接', value: '多层消毒' },
      { label: '低分处置', value: '待精修拦截' },
    ],
    stages: [
      {
        step: 'E1',
        name: '一手信源提取',
        detail: '抓取论文正文、公式推导与真实实验对比表，剔除二手转述噪声。',
        tag: 'SOURCE',
      },
      {
        step: 'E2',
        name: '事实账本锚定',
        detail: '将关键指标、消融结论与作者假设沉淀为结构化账本，防审稿幻觉与盲审。',
        tag: 'LEDGER',
      },
      {
        step: 'E3',
        name: '词频与结构熔断',
        detail: '自动检测高频空话套词、无效链接及图表缺失，触发局部定点修订。',
        tag: 'LINTER',
      },
      {
        step: 'E4',
        name: '精修池分级发布',
        detail: '高分通过后同步进入知识星图与全文倒排索引，边界稿件自动暂存精修。',
        tag: 'GATE',
      },
    ],
    ctaLabel: '体验论文拆解与体检',
    ctaTo: '/deconstruct',
  },
  {
    id: 'clientside',
    index: '04',
    shortLabel: '零服务器科研套件',
    title: '纯浏览器端零服务器开销科研套件',
    subtitle: 'WebWorker + 按需 WASM 沙箱、SM-2 助记引擎、Network-First PWA 离线飞行仓',
    badge: 'LOCAL-FIRST COMPUTE',
    tradeoffTitle: '把计算还给读者设备，让单机后端专注知识与检索',
    tradeoffBody:
      '算法仿真、显存计算器、Mermaid/KaTeX 工坊、闪卡调度与离线阅读仓均采用 Local-First 架构：繁重计算在浏览器线程或 WebWorker 中完成，按需懒加载重型模块，避免首屏带宽浪费与后端 GPU/CPU 争抢；PWA 采用 Network-First 策略配合离线阅读仓，在通勤或无网环境下依然可以流畅复习核心长文与公式。',
    rejectedAlternative: '放弃：每次滑块拖动都请求后端计算 + 首屏捆绑全部重型可视化库',
    accentHex: '#8b5cf6',
    accentSoftClass: 'bg-violet-50/80 dark:bg-violet-500/10',
    accentBorderClass: 'border-violet-300 dark:border-violet-500/50',
    accentTextClass: 'text-violet-700 dark:text-violet-300',
    icon: Cpu,
    metrics: [
      { label: '交互计算成本', value: '$0 / 请求' },
      { label: '隔离线程', value: 'WebWorker' },
      { label: '记忆算法', value: 'SM-2 SRS' },
      { label: '离线策略', value: 'Network-First' },
    ],
    stages: [
      {
        step: 'C1',
        name: 'WebWorker 与按需 WASM',
        detail: '将数值模拟与解析逻辑移出主线程，避免滑块调节与绘图时掉帧卡顿。',
        tag: 'WORKER',
      },
      {
        step: 'C2',
        name: '路由级按需分包',
        detail: '二十大极客工具各自独立懒加载，访问首页无需下载实验室与编辑器体积。',
        tag: 'CHUNKS',
      },
      {
        step: 'C3',
        name: 'SM-2 主动回忆引擎',
        detail: '基于本地间隔重复调度算法管理记忆曲线，复习进度与课程打卡无缝联动。',
        tag: 'SRS',
      },
      {
        step: 'C4',
        name: 'PWA 离线飞行阅读仓',
        detail: '支持整册专著与单篇长文缓存至本地，弱网自动降级离线阅读不白屏。',
        tag: 'OFFLINE',
      },
    ],
    ctaLabel: '进入算法显存沙盒',
    ctaTo: '/lab',
  },
  {
    id: 'protocols',
    index: '05',
    shortLabel: '开放与 AI 协议',
    title: '开放网络与 AI 原生协议支持',
    subtitle: 'RSS 2.0 / Atom 1.0 / JSON Feed 1.1 / OPML / BibTeX / .ics / /llms.txt',
    badge: 'OPEN WEB & AI-NATIVE',
    tradeoffTitle: '拒绝信息孤岛，同时服务人类阅读器与 AI 智能体',
    tradeoffBody:
      '好的个人研究站点应当拥有极长的生命力与可迁移性。平台原生输出 RSS 2.0、Atom 1.0、JSON Feed 1.1 等开放订阅协议，并在引用与学习规划模块支持 BibTeX、GB/T 7714 与 .ics 日历格式；同时提供面向大模型爬虫与编码助手的 /llms.txt 与定制化订阅源，确保知识资产不被任何单一平台锁定。',
    rejectedAlternative: '放弃：仅限站内 App 或私有 JSON 消费的封闭内容孤岛',
    accentHex: '#ec4899',
    accentSoftClass: 'bg-pink-50/80 dark:bg-pink-500/10',
    accentBorderClass: 'border-pink-300 dark:border-pink-500/50',
    accentTextClass: 'text-pink-700 dark:text-pink-300',
    icon: Globe,
    metrics: [
      { label: '订阅标准', value: 'RSS / Atom / JSON' },
      { label: '学术引用', value: 'BibTeX / GB/T' },
      { label: 'AI 索引协议', value: '/llms.txt' },
      { label: '可迁移性', value: 'OPML & .ics' },
    ],
    stages: [
      {
        step: 'P1',
        name: '三标准全量订阅源',
        detail: '同步发布 RSS 2.0、Atom 1.0 与 JSON Feed 1.1，兼容全部主流聚合器。',
        tag: 'FEEDS',
      },
      {
        step: 'P2',
        name: '按主题定制与 OPML',
        detail: '支持筛选感兴趣的 AI 领域与专栏生成专属订阅链接，便于批量导入导出。',
        tag: 'DIGEST',
      },
      {
        step: 'P3',
        name: '学术引用与日历计划',
        detail: '一键生成 BibTeX、IEEE、APA 7th 规范引用及学习进度 .ics 日历文件。',
        tag: 'EXPORT',
      },
      {
        step: 'P4',
        name: 'AI 原生导航清单',
        detail: '维护结构化 /llms.txt 与站点地图，让外部智能体低成本理解站内知识脉络。',
        tag: 'AI-WEB',
      },
    ],
    ctaLabel: '前往定制专属订阅',
    ctaTo: '/digest',
  },
];

export const TWENTY_CAPABILITIES: readonly CapabilityLaunchItem[] = [
  // Wave 9 新旗舰 (4)
  {
    id: 'workspace',
    title: '个人科研工作台',
    desc: '一站式聚合在读专著、学习进度、闪卡队列与快捷研究入口',
    path: '/workspace',
    category: 'wave9',
    categoryLabel: 'Wave 9',
    badge: 'NEW',
    icon: Compass,
  },
  {
    id: 'inspector',
    title: 'LLM 内部机制显微镜',
    desc: '8 透镜交互仿真：分词、注意力、PagedAttention/Radix 前缀共享与 MTP/EAGLE 投机解码',
    path: '/inspector',
    category: 'wave9',
    categoryLabel: 'Wave 9',
    badge: 'NEW',
    icon: Microscope,
  },
  {
    id: 'briefings',
    title: 'AI 工程精读周刊',
    desc: '按期精选高信噪比论文拆解、系统演进与可复现工程洞见',
    path: '/briefings',
    category: 'wave9',
    categoryLabel: 'Wave 9',
    badge: 'NEW',
    icon: Newspaper,
  },
  {
    id: 'about',
    title: '关于与系统架构',
    desc: '站长工程宣言、四层物理只读架构蓝图与能力全景展厅',
    path: '/about',
    category: 'wave9',
    categoryLabel: 'Wave 9',
    badge: '当前页',
    icon: ShieldCheck,
  },
  // ① 交互沙盒与计算器 (4)
  {
    id: 'lab',
    title: '算法显存沙盒',
    desc: 'Muon / GRPO / KV-Cache 实时浏览器端仿真',
    path: '/lab',
    category: 'sandbox',
    categoryLabel: '交互沙盒',
    shortcut: 'g → l',
    icon: FlaskConical,
  },
  {
    id: 'calculators',
    title: '系统与显存计算器',
    desc: '6 维工业算力矩阵：PD 分离跨机 KV 传输与 BF16/FP8/AWQ/NF4/BitNet 全精度量化估算',
    path: '/calculators',
    category: 'sandbox',
    categoryLabel: '交互沙盒',
    shortcut: 'g → v',
    icon: Calculator,
  },
  {
    id: 'studio',
    title: '架构图与公式工坊',
    desc: 'Mermaid 矢量图导出与 KaTeX 数学公式实时推导',
    path: '/studio',
    category: 'sandbox',
    categoryLabel: '交互沙盒',
    shortcut: 'g → u',
    icon: Workflow,
  },
  {
    id: 'prompts',
    title: 'Prompt A/B 竞技场',
    desc: '双路流式盲测、模板变量填槽、Diff 与 SDK 生成',
    path: '/prompts',
    category: 'sandbox',
    categoryLabel: '交互沙盒',
    shortcut: 'g → p',
    icon: Swords,
  },
  // ② 评测、雷达与论文库 (5)
  {
    id: 'papers',
    title: '论文与代码探索器',
    desc: 'arXiv 前沿脉冲检索与开源实现仓库直达精读',
    path: '/papers',
    category: 'research',
    categoryLabel: '评测与论文',
    shortcut: 'g → e',
    icon: FileCode2,
  },
  {
    id: 'benchmarks',
    title: '模型帕累托榜',
    desc: '性能成本帕累托前沿对比与目标显卡显存匹配',
    path: '/benchmarks',
    category: 'research',
    categoryLabel: '评测与论文',
    shortcut: 'g → b',
    icon: Gauge,
  },
  {
    id: 'compare',
    title: '架构对决矩阵',
    desc: '大模型与系统架构多维雷达横向 PK 与报告导出',
    path: '/compare',
    category: 'research',
    categoryLabel: '评测与论文',
    shortcut: 'g → m',
    icon: GitCompareArrows,
  },
  {
    id: 'radar',
    title: 'AI 技术雷达与演进史',
    desc: '四象限技术成熟度分布与关键里程碑时间轴',
    path: '/radar',
    category: 'research',
    categoryLabel: '评测与论文',
    shortcut: 'g → t',
    icon: Radar,
  },
  {
    id: 'deconstruct',
    title: '论文拆解与反 Slop 体检',
    desc: '流式证据链拆解、方法复核与写作套话检测',
    path: '/deconstruct',
    category: 'research',
    categoryLabel: '评测与论文',
    shortcut: 'g → x',
    icon: ScanSearch,
  },
  // ③ 体系专著、星图与助记 (7)
  {
    id: 'collections',
    title: '技术专著书架',
    desc: '体系化专题合集、深度长文与一键离线打包',
    path: '/collections',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → z',
    icon: Library,
  },
  {
    id: 'roadmaps',
    title: '六大通关路线图',
    desc: '原创长文 × 一至四期 236 讲系统专栏跨语料技能树',
    path: '/roadmaps',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → k',
    icon: RouteIcon,
  },
  {
    id: 'constellation',
    title: '神经知识星图',
    desc: '交互式拓扑关系星轨与专栏课程进度打卡',
    path: '/constellation',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → c',
    icon: Network,
  },
  {
    id: 'deck',
    title: 'SM-2 记忆闪卡',
    desc: '基于间隔重复调度算法的主动回忆核心概念复习',
    path: '/deck',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → d',
    icon: Layers,
  },
  {
    id: 'glossary',
    title: '核心概念词典',
    desc: '80 词条概念血缘图谱、公式直觉、Overleaf LaTeX booktabs 与 Zotero .ris 引用桥接',
    path: '/glossary',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → w',
    icon: BookA,
  },
  {
    id: 'observatory',
    title: '透明观测台',
    desc: 'SAG2 语料覆盖率、审稿分布与公开协议实时状态',
    path: '/observatory',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → o',
    icon: Activity,
  },
  {
    id: 'digest',
    title: '专属订阅定制',
    desc: '按领域与标签过滤的高信噪比定制 Feed 聚合器',
    path: '/digest',
    category: 'knowledge',
    categoryLabel: '专著与知识',
    shortcut: 'g → s',
    icon: Rss,
  },
];

const PHILOSOPHY_COMPARISONS = [
  {
    dimension: '数据存储与检索',
    common: 'MySQL + Elasticsearch + 独立向量数据库',
    devlog: 'SQLite WAL + FTS5 BM25 + Agentic-SAG2 超图',
    reason: '零跨网络序列化开销，单文件可热备、可审计、可随处迁移。',
  },
  {
    dimension: '热路径缓存失效',
    common: 'Redis 集群 + 异步事件广播与 TTL 猜测',
    devlog: 'Weak ETag 304 + data_version / mtime_ns 字节缓存',
    reason: '写代数与文件时间戳驱动亚毫秒 304 协商，读命中零序列化、无脏缓存窗口。',
  },
  {
    dimension: 'AI 工具安全边界',
    common: 'Prompt 软约束 + 给模型开放数据库查询接口',
    devlog: '4 层物理只读沙箱 + 脱敏快照单向挂载',
    reason: '假设模型会被注入攻击，用内核级隔离保证零破坏半径。',
  },
  {
    dimension: '前端静态工程质量',
    common: '人工代码走查 + 线上偶发 Hooks 崩溃与阻塞弹窗',
    devlog: '双 AST 静态防线（61 页 #310 零违规 + 0 原生弹窗）',
    reason: '在 CI 编译期用 TypeScript AST 阻断规则违规，杜绝回归进入生产。',
  },
  {
    dimension: '交互工具算力归属',
    common: '后端常驻重型计算服务 + 每次调参走接口',
    devlog: 'WebWorker + 按需 WASM + PWA 离线飞行仓',
    reason: '边缘与终端算力零边际成本，弱网环境下仍保持可学习体验。',
  },
] as const;

const CAPABILITY_TABS: ReadonlyArray<{ id: CapabilityCategoryId; label: string }> = [
  { id: 'all', label: '全部 20' },
  { id: 'wave9', label: '新旗舰 4' },
  { id: 'sandbox', label: '交互沙盒 4' },
  { id: 'research', label: '评测与论文 5' },
  { id: 'knowledge', label: '专著与知识 7' },
];

const BLUEPRINT_MODULE_NODES = [
  { id: 'M01', label: '/workspace 科研工作台' },
  { id: 'M02', label: '/inspector 8透镜显微镜' },
  { id: 'M03', label: '/calculators 6维算力矩阵' },
  { id: 'M04', label: '/lab 算法显存沙盒' },
  { id: 'M05', label: '/studio 架构与公式工坊' },
  { id: 'M06', label: '/prompts Prompt A/B 竞技场' },
  { id: 'M07', label: '/papers 论文代码探索器' },
  { id: 'M08', label: '/benchmarks 模型帕累托榜' },
  { id: 'M09', label: '/compare 架构对决矩阵' },
  { id: 'M10', label: '/radar AI 技术雷达' },
  { id: 'M11', label: '/deconstruct 论文拆解体检' },
  { id: 'M12', label: '/collections 技术专著书架' },
  { id: 'M13', label: '/roadmaps 六大通关路线图' },
  { id: 'M14', label: '/constellation 神经知识星图' },
  { id: 'M15', label: '/deck SM-2 记忆闪卡' },
  { id: 'M16', label: '/glossary 80词条概念词典' },
] as const;

export function formatArchitectureBlueprintMarkdown(): string {
  const layerSummaryRows = ARCHITECTURE_LAYERS.map(
    (layer) => `| ${layer.index} · ${layer.shortLabel} | ${layer.badge} | ${layer.tradeoffTitle} |`,
  ).join('\n');

  const moduleLines = BLUEPRINT_MODULE_NODES.map(
    (mod) => `    ${mod.id}["${mod.label}"]`,
  ).join('\n');

  return [
    '# DevLog v6 · 全栈架构与安全拓扑蓝图',
    '',
    '> 仅展示公开软件工程原理、协议与设计取舍（Zero IP / Zero Secrets / Zero Private Paths）。',
    '',
    '```mermaid',
    'flowchart TB',
    '  subgraph L1["Layer 04 · 读者终端与零服务器科研套件 (Local-First)"]',
    '    C1["React 19 BrowserRouter + 按需分包"]',
    '    C2["WebWorker / 按需 WASM 计算沙箱"]',
    '    C3["SM-2 主动回忆 + Network-First PWA 离线仓"]',
    '  end',
    '',
    '  subgraph L2["Layer 01 · 边缘分发与 HTTP Weak ETag 304 零拷贝缓存层"]',
    '    E1["Cloudflare Edge (TLS / 静态产物边缘缓存)"]',
    '    E2["Nginx /dev/shm 微缓存 + Scheme A SEO 壳"]',
    '    E3["FastAPI 核心服务 + SQLite WAL"]',
    '    E4["Weak ETag 304 字节缓存 (PRAGMA data_version / mtime_ns)"]',
    '  end',
    '',
    '  subgraph L3["Layer 02 · 物理只读双端 AI 安全沙箱 (Zero-Write)"]',
    '    S1["独立沙箱容器 (--read-only --cap-drop=ALL)"]',
    '    S2["脱敏只读语料快照单向挂载 (零业务凭据可见)"]',
    '    S3["Agentic-SAG2 FTS5 BM25 零向量多跳超图"]',
    '    S4["跨进程文件锁增量对账同步"]',
    '  end',
    '',
    '  subgraph L4["Layer 03 · Anti-Slop v3 循证质检流水线"]',
    '    A1["arXiv 一手正文 / 公式 / 实验表提取"]',
    '    A2["结构化事实账本 (防盲审与指标幻觉)"]',
    '    A3["词频硬熔断 + 参考资料多层消毒"]',
    '    A4["评分闸门与待精修池分级发布"]',
    '  end',
    '',
    '  subgraph L5["Layer 05 · 开放网络与 AI 原生协议"]',
    '    P1["RSS 2.0 / Atom 1.0 / JSON Feed 1.1"]',
    '    P2["/llms.txt + Sitemap XML"]',
    '    P3["Overleaf LaTeX booktabs / Zotero .ris / BibTeX / .ics"]',
    '  end',
    '',
    '  subgraph M16["DevLog Research OS · 16 核心科研模块拓扑"]',
    moduleLines,
    '  end',
    '',
    '  C1 --> E1 --> E2 --> E3',
    '  E3 --> E4',
    '  E4 -. "未变更直返 304 Not Modified" .-> E1',
    '  C1 --> C2 --> C3',
    '  C1 --> M16',
    '  E3 --> S1 --> S2 --> S3',
    '  E3 --> A1 --> A2 --> A3 --> A4',
    '  A4 --> S4 --> S3',
    '  E3 --> P1',
    '  E3 --> P2',
    '  M12 --> P3',
    '  M16 --> P3',
    '```',
    '',
    '## 架构规格与工程取舍摘要',
    '',
    '| 层级 | 核心机制 | 关键设计取舍 |',
    '|---|---|---|',
    layerSummaryRows,
    '',
    '## 静态工程与安全防线',
    '',
    '- **双 AST 静态工程防线**：全站 61 页 React Rules-of-Hooks #310 零早返回违规 + 全仓 0 原生阻塞弹窗。',
    '- **5 层纵深只读安全边界**：只读根文件系统、丢弃全部 Linux Capabilities、脱敏快照单向挂载、零向量可溯源检索、零明文凭据暴露。',
    '- **HTTP Weak ETag 304 覆盖**：Prompts、Hotspots、Articles、Forum、Search、Collections、Stats、Radar、Briefings 全站公开只读链路亚毫秒条件协商。',
    '- **开放地址**：`https://blog.qianxi7988.me/about`',
    '',
  ].join('\n');
}

function sanitizePublicUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

interface TopologyDiagramProps {
  activeLayer: ArchitectureLayerId;
  onSelect: (id: ArchitectureLayerId) => void;
}

const TopologyDiagram: React.FC<TopologyDiagramProps> = ({ activeLayer, onSelect }) => {
  const is = (id: ArchitectureLayerId) => activeLayer === id;

  return (
    <div
      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090D16] p-3 sm:p-5 overflow-hidden"
      data-testid="architecture-topology-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
          <Terminal className="w-3.5 h-3.5 text-sky-500" />
          Interactive System Topology · 点击节点切换设计取舍
        </span>
        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
          CONCEPTUAL ARCHITECTURE · ZERO SECRETS
        </span>
      </div>

      {/* 可交互原生 SVG 架构拓扑图（移动端等比缩放，零横向溢出） */}
      <svg
        viewBox="0 0 920 330"
        className="w-full h-auto block select-none"
        role="img"
        aria-label="DevLog 系统架构交互拓扑图：涵盖四层缓存、物理只读 AI 沙箱、Anti-Slop v3 质检、浏览器端科研套件与开放协议"
      >
        <defs>
          <pattern id="devlog-topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="1" fill="currentColor" className="text-slate-300/70 dark:text-slate-700/70" />
          </pattern>
          <marker id="topo-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="currentColor" className="text-slate-400 dark:text-slate-600" />
          </marker>
          <marker id="topo-arrow-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0ea5e9" />
          </marker>
        </defs>

        <rect x="0" y="0" width="920" height="330" rx="14" fill="url(#devlog-topo-grid)" />

        {/* 主干连线 */}
        <path
          d="M 192 88 L 238 88"
          fill="none"
          stroke={is('clientside') || is('cache') ? '#0ea5e9' : 'currentColor'}
          strokeWidth={is('clientside') || is('cache') ? 2.4 : 1.5}
          strokeDasharray="5 4"
          className="text-slate-300 dark:text-slate-700 transition-colors"
          markerEnd={is('clientside') || is('cache') ? 'url(#topo-arrow-sky)' : 'url(#topo-arrow)'}
        />
        <path
          d="M 426 88 L 474 88"
          fill="none"
          stroke={is('cache') ? '#0ea5e9' : 'currentColor'}
          strokeWidth={is('cache') ? 2.4 : 1.5}
          strokeDasharray="5 4"
          className="text-slate-300 dark:text-slate-700 transition-colors"
          markerEnd={is('cache') ? 'url(#topo-arrow-sky)' : 'url(#topo-arrow)'}
        />
        <path
          d="M 678 88 L 722 88"
          fill="none"
          stroke={is('protocols') ? '#ec4899' : 'currentColor'}
          strokeWidth={is('protocols') ? 2.4 : 1.5}
          className="text-slate-300 dark:text-slate-700 transition-colors"
          markerEnd="url(#topo-arrow)"
        />

        {/* 纵向总线：核心层到沙箱与 Anti-Slop */}
        <path
          d="M 576 132 L 576 184 L 408 184 L 408 206"
          fill="none"
          stroke={is('sandbox') ? '#10b981' : 'currentColor'}
          strokeWidth={is('sandbox') ? 2.4 : 1.5}
          strokeDasharray="4 4"
          className="text-slate-300 dark:text-slate-700 transition-colors"
          markerEnd="url(#topo-arrow)"
        />
        <path
          d="M 576 132 L 576 184 L 700 184 L 700 206"
          fill="none"
          stroke={is('antislop') ? '#f59e0b' : 'currentColor'}
          strokeWidth={is('antislop') ? 2.4 : 1.5}
          strokeDasharray="4 4"
          className="text-slate-300 dark:text-slate-700 transition-colors"
          markerEnd="url(#topo-arrow)"
        />
        <path
          d="M 106 132 L 106 206"
          fill="none"
          stroke={is('clientside') ? '#8b5cf6' : 'currentColor'}
          strokeWidth={is('clientside') ? 2.4 : 1.5}
          strokeDasharray="4 4"
          className="text-slate-300 dark:text-slate-700 transition-colors"
          markerEnd="url(#topo-arrow)"
        />

        {/* 节点 0: Reader / Browser */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看纯浏览器端零服务器开销科研套件"
          data-testid="topo-node-clientside-top"
          onClick={() => onSelect('clientside')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('clientside');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="22"
            y="44"
            width="170"
            height="88"
            rx="12"
            className={`transition-all ${
              is('clientside')
                ? 'fill-violet-50 dark:fill-violet-950/60 stroke-violet-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-violet-400'
            }`}
            strokeWidth={is('clientside') ? 2.5 : 1.5}
          />
          <text x="38" y="69" className="fill-violet-600 dark:fill-violet-400 text-[10px] font-mono font-semibold">
            CLIENT · BROWSER
          </text>
          <text x="38" y="92" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            读者终端与 PWA
          </text>
          <text x="38" y="112" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            React 19 · Local-First
          </text>
        </g>

        {/* 节点 1: Edge + Microcache */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看四层缓存与极速响应体系"
          data-testid="topo-node-cache"
          onClick={() => onSelect('cache')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('cache');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="238"
            y="44"
            width="188"
            height="88"
            rx="12"
            className={`transition-all ${
              is('cache')
                ? 'fill-sky-50 dark:fill-sky-950/60 stroke-sky-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-sky-400'
            }`}
            strokeWidth={is('cache') ? 2.5 : 1.5}
          />
          <text x="254" y="69" className="fill-sky-600 dark:fill-sky-400 text-[10px] font-mono font-semibold">
            LAYER 01 · &lt;35ms
          </text>
          <text x="254" y="92" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            CF Edge → Nginx 内存
          </text>
          <text x="254" y="112" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            /dev/shm · Scheme A
          </text>
        </g>

        {/* 节点 2: FastAPI Core + SQLite */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看 FastAPI 与 SQLite WAL/FTS5 核心缓存层"
          onClick={() => onSelect('cache')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('cache');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="474"
            y="44"
            width="204"
            height="88"
            rx="12"
            className={`transition-all ${
              is('cache')
                ? 'fill-sky-50 dark:fill-sky-950/60 stroke-sky-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-sky-400'
            }`}
            strokeWidth={is('cache') ? 2.5 : 1.5}
          />
          <text x="490" y="69" className="fill-sky-600 dark:fill-sky-400 text-[10px] font-mono font-semibold">
            CORE · SINGLE-NODE
          </text>
          <text x="490" y="92" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            FastAPI + SQLite WAL
          </text>
          <text x="490" y="112" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            data_version · FTS5
          </text>
        </g>

        {/* 节点 3: Open Protocols */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看开放网络与 AI 原生协议支持"
          data-testid="topo-node-protocols"
          onClick={() => onSelect('protocols')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('protocols');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="722"
            y="44"
            width="176"
            height="88"
            rx="12"
            className={`transition-all ${
              is('protocols')
                ? 'fill-pink-50 dark:fill-pink-950/60 stroke-pink-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-pink-400'
            }`}
            strokeWidth={is('protocols') ? 2.5 : 1.5}
          />
          <text x="738" y="69" className="fill-pink-600 dark:fill-pink-400 text-[10px] font-mono font-semibold">
            LAYER 05 · OPEN WEB
          </text>
          <text x="738" y="92" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            开放与 AI 原生协议
          </text>
          <text x="738" y="112" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            RSS · Atom · /llms.txt
          </text>
        </g>

        {/* 节点 4: Browser Compute Suite */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看纯浏览器端科研套件详情"
          data-testid="topo-node-clientside"
          onClick={() => onSelect('clientside')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('clientside');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="22"
            y="206"
            width="210"
            height="94"
            rx="12"
            className={`transition-all ${
              is('clientside')
                ? 'fill-violet-50 dark:fill-violet-950/60 stroke-violet-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-violet-400'
            }`}
            strokeWidth={is('clientside') ? 2.5 : 1.5}
          />
          <text x="38" y="232" className="fill-violet-600 dark:fill-violet-400 text-[10px] font-mono font-semibold">
            LAYER 04 · ZERO-SERVER
          </text>
          <text x="38" y="255" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            浏览器科研与离线套件
          </text>
          <text x="38" y="276" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            Worker · WASM · SM-2 · PWA
          </text>
        </g>

        {/* 节点 5: 4-Layer Physical Read-Only Sandbox */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看 100% 物理只读双端 AI 安全沙箱"
          data-testid="topo-node-sandbox"
          onClick={() => onSelect('sandbox')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('sandbox');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="270"
            y="206"
            width="276"
            height="94"
            rx="12"
            className={`transition-all ${
              is('sandbox')
                ? 'fill-emerald-50 dark:fill-emerald-950/60 stroke-emerald-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-emerald-400'
            }`}
            strokeWidth={is('sandbox') ? 2.5 : 1.5}
          />
          <text x="286" y="232" className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-mono font-semibold">
            LAYER 02 · PHYSICAL READ-ONLY
          </text>
          <text x="286" y="255" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            4 层只读 AI 沙箱 + Agentic-SAG2
          </text>
          <text x="286" y="276" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            --read-only --cap-drop=ALL · BM25
          </text>
        </g>

        {/* 节点 6: Anti-Slop v3 Evidence Engine */}
        <g
          role="button"
          tabIndex={0}
          aria-label="查看 Anti-Slop v3 循证内容质检引擎"
          data-testid="topo-node-antislop"
          onClick={() => onSelect('antislop')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect('antislop');
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          <rect
            x="584"
            y="206"
            width="314"
            height="94"
            rx="12"
            className={`transition-all ${
              is('antislop')
                ? 'fill-amber-50 dark:fill-amber-950/60 stroke-amber-500'
                : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 hover:stroke-amber-400'
            }`}
            strokeWidth={is('antislop') ? 2.5 : 1.5}
          />
          <text x="600" y="232" className="fill-amber-600 dark:fill-amber-400 text-[10px] font-mono font-semibold">
            LAYER 03 · EVIDENCE ENGINE
          </text>
          <text x="600" y="255" className="fill-slate-900 dark:fill-white text-[13px] font-bold">
            Anti-Slop v3 循证质检流水线
          </text>
          <text x="600" y="276" className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono">
            arXiv 一手正文 · 事实账本 · 词频硬熔断
          </text>
        </g>
      </svg>
    </div>
  );
};

const AboutPlatform: React.FC = () => {
  const { settings, counts, loading } = useSiteBootstrap();
  const { showToast } = useToast();
  const [activeLayerId, setActiveLayerId] = useState<ArchitectureLayerId>('cache');
  const [capabilityTab, setCapabilityTab] = useState<CapabilityCategoryId>('all');
  const [copiedProtocolId, setCopiedProtocolId] = useState<string | null>(null);
  const [blueprintCopied, setBlueprintCopied] = useState(false);

  usePageMeta({
    title: '关于站长与系统架构 · DevLog',
    description:
      'QianXi · DevLog v6 工程宣言：全站 HTTP Weak ETag 304 零拷贝缓存、16 大极客科研生态矩阵、双 AST 静态工程防线与 4 层物理只读 AI 沙箱。',
    canonicalPath: '/about',
  });

  const activeLayer = useMemo(
    () => ARCHITECTURE_LAYERS.find((item) => item.id === activeLayerId) ?? ARCHITECTURE_LAYERS[0],
    [activeLayerId],
  );

  const filteredCapabilities = useMemo(() => {
    if (capabilityTab === 'all') return TWENTY_CAPABILITIES;
    return TWENTY_CAPABILITIES.filter((item) => item.category === capabilityTab);
  }, [capabilityTab]);

  const assetCards = useMemo(
    () => [
      {
        label: '原创深度长文',
        value: counts?.articles ?? null,
        suffix: '篇',
        to: '/articles',
        icon: BookOpen,
      },
      {
        label: '前沿论文精读',
        value: counts?.hotspots ?? null,
        suffix: '篇',
        to: '/hotspots',
        icon: Flame,
      },
      {
        label: '系统教学专栏',
        value: counts?.curriculum_lessons ?? null,
        suffix: '讲',
        to: '/roadmaps',
        icon: RouteIcon,
      },
      {
        label: '精选工程提示词',
        value: counts?.prompts ?? null,
        suffix: '条',
        to: '/prompts',
        icon: Sparkles,
      },
    ],
    [counts],
  );

  const githubUrl = useMemo(
    () => sanitizePublicUrl(settings?.contact?.github) ?? 'https://github.com/qianxi-00/My_Blog',
    [settings?.contact?.github],
  );
  const bilibiliUrl = useMemo(
    () => sanitizePublicUrl(settings?.contact?.bilibili),
    [settings?.contact?.bilibili],
  );
  const twitterUrl = useMemo(
    () => sanitizePublicUrl(settings?.contact?.twitter),
    [settings?.contact?.twitter],
  );

  const ActiveLayerIcon = activeLayer.icon;

  const handleCopyProtocol = async (proto: OpenProtocolEntry) => {
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${proto.path}` : proto.path;
    const ok = await copyToClipboard(fullUrl);
    if (ok) {
      setCopiedProtocolId(proto.id);
      showToast(`已复制 ${proto.label} 地址`, 'success');
      window.setTimeout(() => {
        setCopiedProtocolId((cur) => (cur === proto.id ? null : cur));
      }, 2000);
    } else {
      showToast('复制失败，请直接打开链接查看', 'error');
    }
  };

  const handleCopyBlueprint = async () => {
    const markdown = formatArchitectureBlueprintMarkdown();
    const ok = await copyToClipboard(markdown);
    if (ok) {
      setBlueprintCopied(true);
      showToast('已复制 DevLog v6 全栈架构 Mermaid 蓝图 (.md)', 'success');
      window.setTimeout(() => {
        setBlueprintCopied(false);
      }, 2000);
    } else {
      showToast('复制失败，请检查浏览器剪贴板权限', 'error');
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-9 space-y-10 sm:space-y-14 overflow-x-clip">
      {/* ==================== 第一幕 · 研究者与工程师定位 ==================== */}
      <section className="relative rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] editorial-grid-bg overflow-hidden min-w-0">
        <EditorialAuroraBackdrop intensity="subtle" showGrid={false} />
        <div className="relative z-10 p-5 sm:p-8 lg:p-10 space-y-7">
          {/* 刊头徽章与标题 */}
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 min-w-0">
            <div className="space-y-4 max-w-3xl min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-[11px] font-mono font-semibold tracking-wider uppercase">
                  <Code2 className="w-3.5 h-3.5 text-sky-400 dark:text-sky-600" />
                  QIANXI · DEVLOG v6 MANIFESTO
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                  <Lock className="w-3 h-3" />
                  4-LAYER READ-ONLY AI ARCHITECTURE
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/80 dark:bg-sky-500/10 text-[11px] font-mono text-sky-700 dark:text-sky-300">
                  <Zap className="w-3 h-3" />
                  WEAK ETAG 304 · DUAL AST GUARD
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200/80 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  RESEARCH OS · 16+ MATRIX
                </span>
              </div>

              <h1 className="text-2xl sm:text-4xl lg:text-[36px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.22] text-balance">
                <SplitText text="把大模型论文、系统工程与" />
                <span className="block mt-1 bg-gradient-to-r from-sky-600 via-violet-600 to-emerald-600 dark:from-sky-400 dark:via-violet-400 dark:to-emerald-400 bg-clip-text text-transparent">
                  单机极致可靠性拧成一座{' '}
                  <span className="whitespace-nowrap">AI 研究操作系统</span>
                </span>
              </h1>

              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {settings?.admin_bio?.trim()
                  ? settings.admin_bio
                  : '你好，我是千禧（QianXi）。DevLog 是一座长期演进的 AI 研究与系统工程数字花园——拒绝二手水文与过度微服务堆砌，坚持一手论文推导、可验证实验数据、物理只读安全边界与零边际成本的浏览器端科研工具。'}
              </p>

              {/* 工程宣言三条信条 */}
              <div className="flex flex-wrap gap-2 pt-1">
                {[
                  '循证推导胜于二手搬运',
                  '物理隔离胜于提示词约束',
                  '简洁节制胜于微服务膨胀',
                ].map((tenet) => (
                  <span
                    key={tenet}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-slate-200/90 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    <Sparkles className="w-3 h-3 text-sky-500 shrink-0" />
                    {tenet}
                  </span>
                ))}
              </div>
            </div>

            {/* 右侧站长卡片（几何徽章 + 快捷操作） */}
            <div className="w-full lg:w-[290px] shrink-0 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 backdrop-blur-sm p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-3 min-w-0">
                {sanitizePublicUrl(settings?.admin_avatar) ? (
                  <img
                    src={settings?.admin_avatar}
                    alt="QianXi"
                    className="w-12 h-12 rounded-xl object-cover border border-slate-200/80 dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-slate-900 dark:bg-sky-500/20 border border-slate-800 dark:border-sky-500/35 flex items-center justify-center text-white dark:text-sky-300 font-mono font-bold text-lg shrink-0">
                    QX
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    千禧 · QianXi
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                    AI Systems &amp; Post-Training
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-2.5 py-2">
                  <div className="text-slate-400 dark:text-slate-500">AI 隔离</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    100% Read-Only
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-2.5 py-2">
                  <div className="text-slate-400 dark:text-slate-500">检索引擎</div>
                  <div className="font-semibold text-sky-600 dark:text-sky-400 mt-0.5">
                    Agentic-SAG2
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <a
                  href="#architecture-blueprint"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold transition-colors"
                >
                  探索系统架构蓝图
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-sky-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    开源仓库
                  </a>
                  <Link
                    to="/observatory"
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-sky-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    观测台
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {/* 实时知识资产规模（直连 SiteBootstrapContext） */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="live-asset-counters">
            {assetCards.map((item) => {
              const Icon = item.icon;
              const display =
                item.value !== null && item.value > 0
                  ? formatCompactNumber(item.value)
                  : loading
                    ? '…'
                    : '—';
              return (
                <Link
                  key={item.label}
                  to={item.to}
                  className="group rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/70 hover:border-sky-300 dark:hover:border-sky-500/50 p-4 flex items-start justify-between gap-2 transition-colors min-w-0"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {item.label}
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
                        {item.value !== null && item.value > 0 && item.value < 1000 ? <RollingNumber value={item.value} /> : display}
                      </span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        {item.suffix}
                      </span>
                    </div>
                  </div>
                  <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-400 flex items-center justify-center shrink-0 transition-colors">
                    <Icon className="w-4 h-4" />
                  </span>
                </Link>
              );
            })}
          </div>

          {/* 四大硬核技术研究主线 */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-mono font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                Core Research Pillars · 四大硬核技术主线
              </h2>
              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                01 — 04
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {RESEARCH_PILLARS.map((pillar) => (
                <SpotlightCard
                  key={pillar.id}
                  className={`rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-gradient-to-br ${pillar.accentClass} bg-white dark:bg-slate-900/60 p-5 flex flex-col justify-between gap-4 min-w-0`}
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-mono font-semibold ${pillar.badgeClass}`}
                      >
                        {pillar.index} · {pillar.english}
                      </span>
                    </div>
                    <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                      {pillar.title}
                    </h3>
                    <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {pillar.summary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                    <div className="flex flex-wrap gap-1.5">
                      {pillar.keywords.map((kw) => (
                        <span
                          key={kw}
                          className="px-2 py-0.5 rounded bg-slate-100/90 dark:bg-slate-800/90 text-[10.5px] font-mono text-slate-600 dark:text-slate-300"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                    <Link
                      to={pillar.href}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline shrink-0"
                    >
                      {pillar.ctaLabel}
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </SpotlightCard>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 第二幕 · 可交互系统架构蓝图 ==================== */}
      <section id="architecture-blueprint" className="space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-sky-600 dark:text-sky-400">
              <Database className="w-3.5 h-3.5" />
              ACT II · DEVLOG v6 INTERACTIVE ARCHITECTURE
            </span>
            <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              DevLog v6 全景架构里程碑与交互拓扑蓝图
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              仅展示公开软件工程原理与设计取舍，点击拓扑图节点或下方底座卡片即可切换详解。
            </p>
          </div>
          <button
            type="button"
            data-testid="copy-architecture-mermaid"
            onClick={() => void handleCopyBlueprint()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-sky-400 dark:hover:border-sky-500 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors shrink-0 leading-snug"
          >
            {blueprintCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>已复制 Mermaid 蓝图 (.md)</span>
              </>
            ) : (
              <span>📋 复制 DevLog v6 全栈架构 Mermaid 蓝图 (.md)</span>
            )}
          </button>
        </div>

        {/* DevLog v6 三大核心里程碑总览 */}
        <div
          className="grid grid-cols-1 lg:grid-cols-3 gap-3.5"
          data-testid="v6-milestones-panel"
        >
          {V6_MILESTONE_PILLARS.map((milestone) => (
            <div
              key={milestone.id}
              data-testid={`v6-milestone-${milestone.id}`}
              className={`rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-gradient-to-br ${milestone.accentClass} bg-white dark:bg-[#0B0F17] p-5 flex flex-col justify-between gap-4 min-w-0`}
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10.5px] font-mono font-semibold ${milestone.badgeClass}`}
                  >
                    {milestone.code}
                  </span>
                  <span className="text-[10.5px] font-mono font-semibold text-slate-400 dark:text-slate-500">
                    {milestone.badge}
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug">
                  {milestone.title}
                </h3>
                <p className="text-[11.5px] font-mono text-slate-500 dark:text-slate-400">
                  {milestone.subtitle}
                </p>
                <ul className="space-y-1.5 pt-1">
                  {milestone.highlights.map((line) => (
                    <li
                      key={line}
                      className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800/70">
                <Link
                  to={milestone.href}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                >
                  {milestone.ctaLabel}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>

        {/* SVG 拓扑图 */}
        <TopologyDiagram activeLayer={activeLayerId} onSelect={setActiveLayerId} />

        {/* 五大核心技术底座切换栏 */}
        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5"
          role="tablist"
          aria-label="系统核心技术底座"
        >
          {ARCHITECTURE_LAYERS.map((layer) => {
            const Icon = layer.icon;
            const selected = layer.id === activeLayerId;
            return (
              <button
                key={layer.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`arch-tab-${layer.id}`}
                onClick={() => setActiveLayerId(layer.id)}
                className={`text-left rounded-xl border p-3.5 transition-all min-w-0 ${
                  selected
                    ? `${layer.accentSoftClass} ${layer.accentBorderClass} shadow-sm`
                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="font-mono text-[10.5px] font-semibold text-slate-400 dark:text-slate-500">
                    {layer.index}
                  </span>
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      selected ? layer.accentTextClass : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                </div>
                <div className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate">
                  {layer.shortLabel}
                </div>
                <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {layer.badge}
                </div>
              </button>
            );
          })}
        </div>

        {/* 选中架构底座的深度详情面板 */}
        <div
          className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] p-5 sm:p-7 space-y-6"
          data-testid="arch-detail-panel"
        >
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
            <div className="space-y-2.5 max-w-3xl min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-mono font-semibold ${activeLayer.accentSoftClass} ${activeLayer.accentBorderClass} ${activeLayer.accentTextClass}`}
                >
                  <ActiveLayerIcon className="w-3.5 h-3.5" />
                  LAYER {activeLayer.index} · {activeLayer.badge}
                </span>
              </div>
              <h3 className="text-lg sm:text-2xl font-extrabold text-slate-900 dark:text-white">
                {activeLayer.title}
              </h3>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 break-words">
                {activeLayer.subtitle}
              </p>
            </div>

            <Link
              to={activeLayer.ctaTo}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold transition-colors shrink-0"
            >
              {activeLayer.ctaLabel}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* 设计取舍 + 关键指标 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 sm:p-5 space-y-2">
              <div className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Engineering Trade-Off · 设计取舍
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {activeLayer.tradeoffTitle}
              </div>
              <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {activeLayer.tradeoffBody}
              </p>
              <div className="pt-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {activeLayer.rejectedAlternative}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {activeLayer.metrics.map((metric) => (
                <div
                  key={metric.label}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3.5 flex flex-col justify-center"
                >
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {metric.label}
                  </span>
                  <span
                    className={`mt-1 text-sm sm:text-base font-extrabold font-mono tabular-nums break-words ${activeLayer.accentTextClass}`}
                  >
                    {metric.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 四段式链路拆解 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {activeLayer.stages.map((stage) => (
              <div
                key={stage.step}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center justify-center px-2 py-0.5 rounded font-mono text-[10.5px] font-bold ${activeLayer.accentSoftClass} ${activeLayer.accentTextClass}`}
                  >
                    {stage.step}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                    {stage.tag}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {stage.name}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {stage.detail}
                </p>
              </div>
            ))}
          </div>

          {/* 开放协议一键复制卡片（在 protocols 视图额外呈现） */}
          {activeLayer.id === 'protocols' && (
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-3">
              <div className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Public Endpoints · 公开标准协议直达
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {OPEN_PROTOCOLS.map((proto) => {
                  const isCopied = copiedProtocolId === proto.id;
                  return (
                    <div
                      key={proto.id}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 flex flex-col justify-between gap-2.5 min-w-0"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {proto.label}
                        </div>
                        <div className="text-[11px] font-mono text-pink-600 dark:text-pink-400 truncate">
                          {proto.path}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                          {proto.note}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyProtocol(proto)}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-700 hover:border-pink-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              已复制
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              复制
                            </>
                          )}
                        </button>
                        <a
                          href={proto.path}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`打开 ${proto.label}`}
                          className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 hover:border-pink-400 text-slate-500 dark:text-slate-400 transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 单机百万级性能设计哲学对比矩阵 */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                单机百万级性能设计哲学：克制胜过堆叠
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                在并发与数据规模到达真正瓶颈之前，每一个额外的中间件都是故障放大器。
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              BORING TECH · SHARP EDGES
            </span>
          </div>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {PHILOSOPHY_COMPARISONS.map((row) => (
              <div
                key={row.dimension}
                className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 px-5 py-3.5 text-xs items-start"
              >
                <div className="md:col-span-2 font-bold text-slate-900 dark:text-white">
                  {row.dimension}
                </div>
                <div className="md:col-span-3 text-slate-500 dark:text-slate-400 line-through decoration-slate-300 dark:decoration-slate-700">
                  {row.common}
                </div>
                <div className="md:col-span-4 font-mono font-semibold text-sky-700 dark:text-sky-300">
                  {row.devlog}
                </div>
                <div className="md:col-span-3 text-slate-600 dark:text-slate-300 leading-relaxed">
                  {row.reason}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== 第三幕 · 二十大能力全景发射台 + 互动入口 ==================== */}
      <section id="research-os-launcher" className="space-y-5 min-w-0">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-violet-600 dark:text-violet-400">
              <Layers className="w-3.5 h-3.5" />
              ACT III · DEVLOG RESEARCH OS
            </span>
            <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              二十大极客能力全景快速发射台
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              按需懒加载、键盘快捷键直达（按 <kbd className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px]">?</kbd> 查看全部 G Chords）。
            </p>
          </div>

          <div
            className="flex flex-wrap gap-1.5"
            role="tablist"
            aria-label="筛选 DevLog Research OS 能力"
          >
            {CAPABILITY_TABS.map((tab) => {
              const active = capabilityTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`cap-tab-${tab.id}`}
                  onClick={() => setCapabilityTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-sky-400'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          data-testid="capabilities-grid"
        >
          {filteredCapabilities.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.id}
                to={item.path}
                data-capability-card={item.id}
                className="group rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-sky-300 dark:hover:border-sky-500/50 hover:bg-sky-50/30 dark:hover:bg-sky-500/5 p-4 flex flex-col justify-between gap-3 transition-all min-w-0"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950/70 text-slate-600 dark:text-slate-300 group-hover:text-sky-600 dark:group-hover:text-sky-400 flex items-center justify-center shrink-0 transition-colors">
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.badge && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                            item.badge === 'NEW'
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                      {item.shortcut && (
                        <kbd className="px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {item.shortcut}
                        </kbd>
                      )}
                    </div>
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-sky-700 dark:group-hover:text-sky-300 transition-colors">
                    {item.title}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {item.desc}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/70 text-[11px] font-mono">
                  <span className="text-slate-400 dark:text-slate-500 truncate">{item.path}</span>
                  <span className="text-sky-600 dark:text-sky-400 inline-flex items-center gap-0.5 shrink-0">
                    进入
                    <ArrowUpRight className="w-3 h-3" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>

        {/* 开源、订阅与社区互动入口 */}
        <div className="rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 dark:from-[#0E1422] dark:via-[#0B0F17] dark:to-[#111827] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-sky-400">
              OPEN SOURCE · SUBSCRIBE · COMMUNITY
            </div>
            <h3 className="text-lg sm:text-2xl font-extrabold tracking-tight">
              一起打磨更高信噪比的 AI 研究工具链
            </h3>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              无论是交流强化学习推导、提出架构改进建议、订阅定制主题周刊，还是探索开源实现与系统观测台指标，欢迎从以下任意入口与我连接。
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            <a
              href={githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold transition-colors"
            >
              <GitBranch className="w-4 h-4" />
              GitHub 开源仓库
            </a>
            <Link
              to="/digest"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold transition-colors"
            >
              <Rss className="w-4 h-4" />
              定制 RSS 订阅
            </Link>
            <Link
              to="/forum"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-600 hover:border-slate-400 text-slate-100 text-xs font-semibold transition-colors"
            >
              <MessageSquare className="w-4 h-4" />
              极客论坛交流
            </Link>
            {bilibiliUrl && (
              <a
                href={bilibiliUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-600 hover:border-slate-400 text-slate-200 text-xs font-semibold transition-colors"
              >
                Bilibili
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            {twitterUrl && (
              <a
                href={twitterUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-600 hover:border-slate-400 text-slate-200 text-xs font-semibold transition-colors"
              >
                X / Twitter
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};

export default AboutPlatform;
