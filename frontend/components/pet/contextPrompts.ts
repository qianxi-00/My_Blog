export interface ContextStarterPrompt {
  id: string;
  /** 胶囊展示短标题 */
  label: string;
  /** 点击后一键发送给小魄罗的完整提问 */
  prompt: string;
}

export interface ContextPromptSet {
  sceneId: string;
  sceneLabel: string;
  /** 若处于文章/热点详情页，提取出的干净标题 */
  articleTitle?: string;
  prompts: readonly [ContextStarterPrompt, ContextStarterPrompt, ContextStarterPrompt];
}

const SITE_SUFFIX_RE =
  /\s*(?:[-–—·|｜]\s*(?:DevLog|My_?Blog|千禧(?:的)?(?:个人)?博客|AI\s*(?:热点|情报).*|技术博客).*)+$/i;

const GENERIC_TITLES = new Set([
  'devlog',
  'my_blog',
  'myblog',
  '首页',
  '千禧博客',
  '千禧的个人博客',
  '文章详情',
  '热点详情',
  '加载中',
  'loading',
]);

/**
 * 从 document.title 中剥离站点名后缀，提取干净的当前阅读/页面主题标题。
 */
export function extractPageSubjectTitle(rawTitle?: string | null): string {
  if (!rawTitle) return '';
  const cleaned = rawTitle
    .replace(/\s+/g, ' ')
    .trim()
    .replace(SITE_SUFFIX_RE, '')
    .trim();

  if (!cleaned || GENERIC_TITLES.has(cleaned.toLowerCase())) {
    return '';
  }

  return cleaned.length > 36 ? `${cleaned.slice(0, 35).trim()}…` : cleaned;
}

function normalizePathname(pathname: string): string {
  const raw = (pathname || '/').split(/[?#]/)[0].trim();
  if (!raw || raw === '/') return '/';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

function buildDetailPrompts(articleTitle: string): ContextPromptSet {
  const subject = articleTitle ? `《${articleTitle}》` : '本文';
  return {
    sceneId: 'reading-detail',
    sceneLabel: '当前精读',
    articleTitle: articleTitle || undefined,
    prompts: [
      {
        id: 'detail-feynman',
        label: '费曼提炼核心洞见',
        prompt: articleTitle
          ? `用费曼学习法提炼《${articleTitle}》本文最核心的 1 个数学/工程洞见`
          : '用费曼学习法提炼本文最核心的 1 个数学/工程洞见',
      },
      {
        id: 'detail-bottleneck',
        label: '生产瓶颈与失效边界',
        prompt: articleTitle
          ? `针对${subject}，本文方法在生产落地有哪些隐性瓶颈或失效边界？`
          : '本文方法在生产落地有哪些隐性瓶颈或失效边界？',
      },
      {
        id: 'detail-related',
        label: '站内互补进阶连读',
        prompt: articleTitle
          ? `站内还有哪些与${subject}互补的进阶论文值得连读？`
          : '站内还有哪些与本文互补的进阶论文值得连读？',
      },
    ],
  };
}

/**
 * 全站 20+ 场景路由感知的智能引导追问词生成器。
 * 根据当前 location.pathname 与 document.title 动态返回 3 条高度定制的一键提问。
 */
export function getContextStarterPrompts(
  pathname: string,
  documentTitle?: string | null,
): ContextPromptSet {
  const path = normalizePathname(pathname);
  const subjectTitle = extractPageSubjectTitle(documentTitle);

  // 1. 原创文章详情 / 热点论文详情（结合当前 document.title 动态定制）
  if (/^\/(?:articles\/\d+|article\/[^/]+|hotspots\/\d+)$/.test(path)) {
    return buildDetailPrompts(subjectTitle);
  }

  // 2. 交互式代码实验室 (/lab)
  if (path === '/lab' || path.startsWith('/lab/')) {
    return {
      sceneId: 'codelab',
      sceneLabel: '交互实验',
      prompts: [
        {
          id: 'lab-tuning',
          label: '算法超参调优清单',
          prompt: '在手写 Attention / 量化 / 采样算法实验时，最关键的 3 个数值稳定性与超参调优检查点是什么？',
        },
        {
          id: 'lab-perf',
          label: '算子瓶颈与显存诊断',
          prompt: '帮我分析 PyTorch / Triton 实验中常见的显存峰值与算子 IO 瓶颈，给出可直接验证的剖析思路',
        },
        {
          id: 'lab-related',
          label: '推荐可复现实验文章',
          prompt: '站内有哪些带可运行代码片段、适合在代码实验室复现的推理优化或 RL 算法精读？',
        },
      ],
    };
  }

  // 3. 系统算力与显存计算器 (/calculators)
  if (path === '/calculators' || path.startsWith('/calculators/')) {
    return {
      sceneId: 'calculators',
      sceneLabel: '算力估算',
      prompts: [
        {
          id: 'calc-vram',
          label: 'KV Cache 显存瓶颈诊断',
          prompt: '长上下文推理中，KV Cache 显存占用与带宽瓶颈如何估算？FP8/MLA/GQA 分别能压缩多少？',
        },
        {
          id: 'calc-moe',
          label: 'MoE 显存与通信折中',
          prompt: '部署大型 MoE 模型时，Expert Parallelism 与 Tensor Parallelism 在显存和 All-to-All 通信上如何权衡？',
        },
        {
          id: 'calc-batch',
          label: 'Prefill/Decode 吞吐调优',
          prompt: '如何根据 GPU 算力与 HBM 带宽判断当前处于算力受限还是访存受限，并优化 batch size？',
        },
      ],
    };
  }

  // 4. 模型架构透视器 (/inspector)
  if (path === '/inspector' || path.startsWith('/inspector/')) {
    return {
      sceneId: 'inspector',
      sceneLabel: '架构透视',
      prompts: [
        {
          id: 'insp-moe',
          label: 'MoE 路由与负载均衡诊断',
          prompt: '对比主流 MoE 模型（如 DeepSeek / Qwen / Mixtral）的路由策略与激活参数占比，有哪些显存和负载隐患？',
        },
        {
          id: 'insp-attn',
          label: 'MHA/GQA/MLA 参数拆解',
          prompt: '从参数量、KV 压缩率和算子融合难度三个维度，对比 MHA、GQA 与 MLA 注意力结构差异',
        },
        {
          id: 'insp-bottleneck',
          label: '层间激活与显存峰值定位',
          prompt: '剖析大语言模型前向与反向传播中，哪几层最容易成为显存峰值和通信同步瓶颈？',
        },
      ],
    };
  }

  // 5. 基准评测竞技场 (/benchmarks)
  if (path === '/benchmarks' || path.startsWith('/benchmarks/')) {
    return {
      sceneId: 'benchmarks',
      sceneLabel: '基准裁决',
      prompts: [
        {
          id: 'bench-select',
          label: '按场景做模型选型裁决',
          prompt: '在代码工程、长文本 RAG 和复杂推理三类生产场景中，当前主流模型该如何做选型裁决？',
        },
        {
          id: 'bench-trap',
          label: '识别榜单刷分与数据污染',
          prompt: '看大模型 Benchmark 榜单时，如何辨别指标饱和、数据污染和真实生产表现之间的落差？',
        },
        {
          id: 'bench-cost',
          label: '性能-延迟-成本 Pareto 对比',
          prompt: '帮我基于站内评测数据，梳理性价比最高梯队模型的延迟、上下文容量与部署成本取舍',
        },
      ],
    };
  }

  // 6. 技术栈并排对比台 (/compare)
  if (path === '/compare' || path.startsWith('/compare/')) {
    return {
      sceneId: 'compare',
      sceneLabel: '选型对比',
      prompts: [
        {
          id: 'cmp-verdict',
          label: '核心技术栈选型裁决',
          prompt: '对比 vLLM、SGLang、TensorRT-LLM 等主流推理引擎，不同团队规模与硬件约束下该如何拍板？',
        },
        {
          id: 'cmp-rag',
          label: 'RAG vs 长上下文架构抉择',
          prompt: '企业知识库落地时，向量 RAG、零向量多跳检索（SAG2）与超长上下文各自适用边界与迁移成本是什么？',
        },
        {
          id: 'cmp-risk',
          label: '选型踩坑与隐性维护成本',
          prompt: '在技术栈选型对比中，除了吞吐与延迟指标，最容易被忽略的 3 类工程维护隐患是什么？',
        },
      ],
    };
  }

  // 7. AI 技术成熟度雷达 (/radar)
  if (path === '/radar' || path.startsWith('/radar/')) {
    return {
      sceneId: 'radar',
      sceneLabel: '技术雷达',
      prompts: [
        {
          id: 'radar-adopt',
          label: 'Adopt 象限直接落地清单',
          prompt: '技术雷达里哪些 AI 工程方案已经成熟到可直接用于生产，哪些还停留在实验评估阶段？',
        },
        {
          id: 'radar-tradeoff',
          label: '押注前沿 vs 稳健演进',
          prompt: '面对快速迭代的 Agent 框架、推理加速与后训练技术，如何制定 6 个月内不返工的技术栈选型裁决？',
        },
        {
          id: 'radar-trend',
          label: '站内高信号技术趋势',
          prompt: '结合站内近期热点精读，哪些正在升温的技术方向最有可能在未来半年进入生产主流？',
        },
      ],
    };
  }

  // 8. 研究学习路线图 (/roadmaps)
  if (path === '/roadmaps' || path.startsWith('/roadmaps/')) {
    return {
      sceneId: 'roadmaps',
      sceneLabel: '学习路线',
      prompts: [
        {
          id: 'road-plan',
          label: '定制个人进阶学习路线',
          prompt: '我有工程开发基础，想系统攻克大模型推理优化或 Agent 架构，请基于站内文章规划一条 4 周学习路线',
        },
        {
          id: 'road-prereq',
          label: '梳理前置知识与避坑顺序',
          prompt: '从 LLM 架构、后训练 RL 到具身智能 VLA，各条研究路线之间最核心的前置依赖是什么？',
        },
        {
          id: 'road-quiz',
          label: '3 道核心概念摸底自测',
          prompt: '针对大模型系统与 Agent 工程核心基础，给我出 3 道带追问解析的摸底自测题检验掌握度',
        },
      ],
    };
  }

  // 9. 系统教学专栏合集 (/collections)
  if (path === '/collections' || path.startsWith('/collections/')) {
    return {
      sceneId: 'collections',
      sceneLabel: '教学专栏',
      prompts: [
        {
          id: 'col-pick',
          label: '5 大教学专栏选修建议',
          prompt: '站内 5 条系统教学专栏（具身 VLA / Agent / LLM 推理 / RL 后训练 / 多模态世界模型）分别适合什么目标？如何选读？',
        },
        {
          id: 'col-chain',
          label: '串联跨讲关键知识点',
          prompt: '帮我提炼一个系统专栏从入门到工程落地的核心知识主线，并标出最值得精读的几讲',
        },
        {
          id: 'col-quiz',
          label: '专栏随堂自测问答',
          prompt: '基于站内教学专栏的核心难点，给我出 3 道递进式自测问答，并在我作答后逐题点评',
        },
      ],
    };
  }

  // 10. 间隔复习闪卡 (/deck)
  if (path === '/deck' || path.startsWith('/deck/')) {
    return {
      sceneId: 'deck',
      sceneLabel: '闪卡自测',
      prompts: [
        {
          id: 'deck-quiz',
          label: '生成 3 道硬核自测卡',
          prompt: '围绕 Transformer 注意力优化、RLHF/GRPO 和 Agent 记忆检索，出 3 道适合面试与自测的问答闪卡',
        },
        {
          id: 'deck-feynman',
          label: '费曼复述盲区检验',
          prompt: '用「苏格拉底追问法」考我一个大模型核心机制，一步步帮我定位理解模糊的盲区',
        },
        {
          id: 'deck-link',
          label: '串联易混概念记忆锚点',
          prompt: '把 PPO、DPO、GRPO 或 FlashAttention、PagedAttention、RingAttention 做成一眼分清的对比记忆卡',
        },
      ],
    };
  }

  // 11. 论文精读浏览器 (/papers)
  if (path === '/papers' || path.startsWith('/papers/')) {
    return {
      sceneId: 'papers',
      sceneLabel: '论文检索',
      prompts: [
        {
          id: 'papers-top',
          label: '近期高分必读论文精选',
          prompt: '站内近期评分最高的 5 篇前沿论文精读有哪些？分别一句话说明核心创新点',
        },
        {
          id: 'papers-compare',
          label: '同主题多篇论文横向对比',
          prompt: '帮我检索站内关于长上下文推理或稀疏注意力的多篇论文，梳理方法演进与优劣对比',
        },
        {
          id: 'papers-readlist',
          label: '按方向生成精读清单',
          prompt: '我想重点追踪 Agent 工程与推理加速，请从站内论文库挑一份由浅入深的 5 篇连读清单',
        },
      ],
    };
  }

  // 12. 论文解构工作台 (/deconstruct)
  if (path === '/deconstruct' || path.startsWith('/deconstruct/')) {
    return {
      sceneId: 'deconstruct',
      sceneLabel: '论文解构',
      prompts: [
        {
          id: 'decon-method',
          label: '三问拆解论文核心动机',
          prompt: '如何用「问题定义 → 核心假设 → 关键消融」三步法在 10 分钟内看穿一篇 AI 论文的真实含金量？',
        },
        {
          id: 'decon-ablation',
          label: '定位消融实验与评测盲区',
          prompt: '评审或复现一篇大模型论文时，最容易藏雷的基线设置、超参泄露与评测盲区有哪些？',
        },
        {
          id: 'decon-example',
          label: '找站内深度解构范例',
          prompt: '推荐 3 篇站内对论文公式、消融表格和工程局限拆解最透彻的深度精读文章',
        },
      ],
    };
  }

  // 13. AI 热点列表 (/hotspots)
  if (path === '/hotspots') {
    return {
      sceneId: 'hotspots',
      sceneLabel: '热点洞察',
      prompts: [
        {
          id: 'hot-latest',
          label: '本周高价值突破速览',
          prompt: '提炼站内最近最值得工程团队关注的 3 篇 AI 热点精读，并给出各自可落地的启发',
        },
        {
          id: 'hot-infra',
          label: 'AI 基础设施硬核精选',
          prompt: '帮我筛选站内 AI 基础设施与推理优化方向最具实操价值的热点文章',
        },
        {
          id: 'hot-agent',
          label: 'Agent 与后训练趋势汇总',
          prompt: '结合站内近期热点，总结 Agent 编排与 RL 后训练两个方向最新形成的技术共识',
        },
      ],
    };
  }

  // 14. 原创文章与归档 (/articles, /archives)
  if (path === '/articles' || path === '/archives' || path.startsWith('/archives/')) {
    return {
      sceneId: 'articles',
      sceneLabel: '原创沉淀',
      prompts: [
        {
          id: 'art-flagship',
          label: '千禧原创硬核实战推荐',
          prompt: '推荐几篇千禧原创文章里最具工程含金量、带真实踩坑复盘的架构或全栈实践',
        },
        {
          id: 'art-series',
          label: '按主题串联原创归档',
          prompt: '帮我按「AI 工程 / 后端架构 / 性能优化」梳理站内原创文章的阅读脉络',
        },
        {
          id: 'art-search',
          label: '定位特定工程问题解法',
          prompt: '站内原创文章里有哪些关于 SQLite 并发、只读沙箱安全或 React 性能重构的实战经验？',
        },
      ],
    };
  }

  // 15. Prompt 提示词工作台 (/prompts, /prompts/:id)
  if (path === '/prompts' || path.startsWith('/prompts/')) {
    const promptCtx = path.startsWith('/prompts/') && subjectTitle ? `《${subjectTitle}》` : '当前提示词';
    return {
      sceneId: 'prompts',
      sceneLabel: 'Prompt 工坊',
      articleTitle: path.startsWith('/prompts/') && subjectTitle ? subjectTitle : undefined,
      prompts: [
        {
          id: 'prm-opt',
          label: '诊断并升级提示词结构',
          prompt: `帮我从角色约束、输出 Schema 与边界护栏三个维度，给${promptCtx}提出可落地的工程优化建议`,
        },
        {
          id: 'prm-eval',
          label: '设计 3 组边界评测用例',
          prompt: `围绕${promptCtx}，设计 3 组最容易触发模型幻觉或格式漂移的边界测试输入`,
        },
        {
          id: 'prm-recommend',
          label: '推荐站内高星复用模板',
          prompt: '站内 Prompt 仓库有哪些适合代码审查、架构设计或论文精读的高效提示词模板？',
        },
      ],
    };
  }

  // 16. AI 情报中心 / 日报 / 周报 / 天梯 / 额度重置 / 简报 (/aihot*, /ai-daily, /ai-weekly, /leaderboard, /ai-resets, /briefings, /digest)
  if (
    path === '/aihot' ||
    path.startsWith('/aihot/') ||
    path === '/ai-daily' ||
    path === '/ai-weekly' ||
    path === '/leaderboard' ||
    path === '/ai-resets' ||
    path === '/briefings' ||
    path === '/digest'
  ) {
    if (path === '/leaderboard') {
      return {
        sceneId: 'leaderboard',
        sceneLabel: '模型天梯',
        prompts: [
          {
            id: 'lb-compare',
            label: '头部模型综合选型裁决',
            prompt: '综合代码能力、推理深度与 API 成本，当前模型天梯第一梯队该如何按任务分工选型？',
          },
          {
            id: 'lb-open',
            label: '开源权重 vs 闭源旗舰差距',
            prompt: '最新开源权重模型与闭源旗舰在长上下文、工具调用与私有部署性价比上还有多大差距？',
          },
          {
            id: 'lb-agent',
            label: 'Agent 工具调用稳定性排行',
            prompt: '构建多步 Agent 工作流时，挑选底层基座模型最应该看重天梯榜里的哪些细分维度？',
          },
        ],
      };
    }
    return {
      sceneId: 'intelligence',
      sceneLabel: '前沿情报',
      prompts: [
        {
          id: 'intel-signal',
          label: '提炼今日高信号工程动态',
          prompt: '帮我结合站内最新热点与情报，提炼近期最值得关注的 3 个 AI 工程信号（过滤公关噪音）',
        },
        {
          id: 'intel-impact',
          label: '评估新发布对工程栈影响',
          prompt: '近期新发布的推理模型与工具生态，对日常编码、知识库检索和自建推理服务有哪些直接影响？',
        },
        {
          id: 'intel-deep',
          label: '找情报对应的深度精读',
          prompt: '站内有哪些深度文章可以补充理解最近 AI 情报里高频出现的新架构或训练范式？',
        },
      ],
    };
  }

  // 17. 社区论坛 / 问千禧 (/forum*)
  if (path === '/forum' || path.startsWith('/forum/')) {
    return {
      sceneId: 'forum',
      sceneLabel: '社区交流',
      prompts: [
        {
          id: 'forum-search',
          label: '先搜站内已有解答',
          prompt: '帮我先检索站内文章和论坛历史讨论，看看有没有现成的排错思路或最佳实践',
        },
        {
          id: 'forum-draft',
          label: '整理高质量提问模板',
          prompt: '帮我把一个技术卡点整理成结构清晰、带复现步骤与环境信息的「问千禧」高质量提问帖',
        },
        {
          id: 'forum-hot',
          label: '汇总社区近期热议话题',
          prompt: '最近博客社区和文章评论里大家讨论最多的 AI 工程或部署话题是什么？',
        },
      ],
    };
  }

  // 18. 知识星图 & 技术观测站 (/constellation, /observatory)
  if (path === '/constellation' || path === '/observatory') {
    return {
      sceneId: 'constellation',
      sceneLabel: '知识图谱',
      prompts: [
        {
          id: 'graph-bridge',
          label: '挖掘跨领域桥接文章',
          prompt: '通过站内多跳检索，帮我找出连接「推理优化」与「Agent 架构」的跨领域桥接文章',
        },
        {
          id: 'graph-cluster',
          label: '盘点站内核心知识簇',
          prompt: '总结当前 DevLog 知识库沉淀最深厚的 4 个技术主题簇，以及各自的代表作',
        },
        {
          id: 'graph-blind',
          label: '发现值得补齐的关联阅读',
          prompt: '如果我已经读完基础 Transformer 与 RAG，星图里下一批最值得串联阅读的进阶节点有哪些？',
        },
      ],
    };
  }

  // 19. 图表公式工坊 & 术语词典 (/studio, /glossary)
  if (path === '/studio' || path === '/glossary') {
    return {
      sceneId: 'studio-glossary',
      sceneLabel: path === '/studio' ? '图表公式' : '术语词典',
      prompts: [
        {
          id: 'sg-formula',
          label: '直觉拆解核心数学公式',
          prompt: '用直觉和维度变化帮我拆解 RoPE、FlashAttention Online Softmax 或 GRPO 目标函数的推导逻辑',
        },
        {
          id: 'sg-mermaid',
          label: '生成系统架构 Mermaid 图',
          prompt: '帮我用清晰的 Mermaid 流程图梳理一个带检索、重排与引用校验的 Agentic RAG 请求链路',
        },
        {
          id: 'sg-terms',
          label: '辨析易混淆 AI 工程术语',
          prompt: '用工程视角辨析 KV Cache / PagedAttention / Prefix Caching 与 Speculative Decoding 的关系与区别',
        },
      ],
    };
  }

  // 20. 个人研究工作区 (/workspace, /user*, /write)
  if (path === '/workspace' || path.startsWith('/user') || path === '/write') {
    return {
      sceneId: 'workspace',
      sceneLabel: '研究工作区',
      prompts: [
        {
          id: 'ws-outline',
          label: '把零散阅读整理成研报提纲',
          prompt: '教我如何把最近精读的 3~5 篇相关论文整合成一份带对比矩阵与落地结论的技术研报提纲',
        },
        {
          id: 'ws-review',
          label: '技术写作去套话自检清单',
          prompt: '写硬核技术文章或论文笔记时，如何避免空泛套话、确保数据与代码结论经得起推敲？',
        },
        {
          id: 'ws-next',
          label: '规划本周深度学习目标',
          prompt: '结合站内最新论文与专栏内容，帮我挑出本周最值得投入 2 小时精读的 2 个核心主题',
        },
      ],
    };
  }

  // 21. 关于平台 (/about)
  if (path === '/about') {
    return {
      sceneId: 'about',
      sceneLabel: '平台导览',
      prompts: [
        {
          id: 'about-sag2',
          label: '揭秘站内 SAG2 检索架构',
          prompt: '介绍一下 DevLog 博客背后的 Agentic-SAG2 零向量多跳检索与物理只读沙箱架构是如何工作的？',
        },
        {
          id: 'about-guide',
          label: '30 秒上手全站效率工具',
          prompt: '带我快速盘点 DevLog 上最实用的研究工具（算力计算器、模型透视、代码实验室、论文对比等）',
        },
        {
          id: 'about-must',
          label: '新访客必读 3 篇代表作',
          prompt: '第一次来到千禧的 DevLog，最推荐从哪 3 篇高口碑原创或热点精读开始看起？',
        },
      ],
    };
  }

  // 22. 首页 (/) 与通用兜底
  return {
    sceneId: 'home',
    sceneLabel: '全站导览',
    prompts: [
      {
        id: 'home-picks',
        label: '近期必读精华速递',
        prompt: '帮我推荐站内近期最值得精读的 3 篇高分 AI 热点论文或千禧原创工程文章',
      },
      {
        id: 'home-tracks',
        label: '按方向匹配系统专栏',
        prompt: '站内有哪些成体系的教学专栏和进阶学习路线？按推理优化、Agent、RL 帮我快速导航',
      },
      {
        id: 'home-sag2',
        label: '试试多跳知识库深搜',
        prompt: '结合全站文章，总结大模型长上下文推理显存优化的主流技术路线与工程取舍',
      },
    ],
  };
}
