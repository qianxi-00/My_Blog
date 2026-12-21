"""一至四期 20 条结构化 AI 核心技术教学路径大纲（共 236 讲）。

设计原则：
1. 每条路径严格从浅入深（lesson_order 1..N），涵盖概念直觉、分步具体推演（worked_example_spec）、
   视觉信息图提示（visual_spec_hint）、联网/论文检索词（search_queries）与站内历史好文匹配词（legacy_keywords）。
2. phase1（5 条 / 56 讲）为地基；phase2/3/4（各 5 条 / 60 讲，共 180 讲）分文件放在同目录
   `curriculum_phase2.py`、`curriculum_phase3.py`、`curriculum_phase4.py`，通过路径加载以兼容宿主机独立导入。
3. 本模块为纯只读目录数据，供 seed_curriculum.py、bulk.py、hotspots.py 与 admin_ops.py 共用。
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any, Dict, List, Optional

PHASE_LABELS: Dict[str, str] = {
    "phase1": "一期",
    "phase2": "二期",
    "phase3": "三期",
    "phase4": "四期",
}


def _load_extra_phase_specs(filename: str) -> List[Dict[str, Any]]:
    path = Path(__file__).with_name(filename)
    if not path.is_file():
        return []
    spec = importlib.util.spec_from_file_location(f"_curr_{path.stem}", path)
    if spec is None or spec.loader is None:
        return []
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return list(getattr(mod, "TRACK_SPECS", []) or [])


def _lesson(
    *,
    phase: str,
    phase_label: str,
    series_key: str,
    series_title: str,
    lesson_order: int,
    difficulty_level: str,
    title: str,
    learning_goal: str,
    worked_example_spec: str,
    visual_spec_hint: str,
    blueprint: str,
    primary_category: str,
    topic_tag: str,
    topic_genre: str,
    search_queries: List[str],
    legacy_keywords: List[str],
) -> Dict[str, Any]:
    return {
        "external_id": f"curr:{series_key}:{lesson_order:02d}",
        "phase": phase,
        "phase_label": phase_label,
        "series_key": series_key,
        "series_title": series_title,
        "lesson_order": lesson_order,
        "difficulty_level": difficulty_level,
        "title": title,
        "learning_goal": learning_goal,
        "worked_example_spec": worked_example_spec,
        "visual_spec_hint": visual_spec_hint,
        "blueprint": blueprint,
        "primary_category": primary_category,
        "topic_tag": topic_tag,
        "topic_genre": topic_genre,
        "search_queries": search_queries,
        "legacy_keywords": legacy_keywords,
    }


_TRACK_SPECS: List[Dict[str, Any]] = [
    # =========================================================================
    # Track 1: 具身智能与机器人从零入门（12 讲，纯小白友好）
    # =========================================================================
    {
        "series_key": "embodied-zero-to-vla",
        "series_title": "具身智能与机器人从零入门",
        "subtitle": "零机器人基础直通 VLA 与世界模型：生活类比 + 手算推演 + 开源实操",
        "description": "面向没有控制论或机械工程背景的 AI 读者，从伸手端水杯的生活闭环出发，循序渐进拆解传感器、6-DoF 坐标变换、模仿学习、并行仿真、Sim2Real、OpenVLA/π0 快慢脑架构到 LeRobot 开源实战。",
        "difficulty_range": "beginner -> intermediate",
        "beginner_friendly": True,
        "primary_category": "AI模型",
        "topic_tag": "多模态",
        "topic_genre": "具身智能与世界模型",
        "icon": "Bot",
        "lessons": [
            {
                "lesson_order": 1,
                "difficulty_level": "beginner",
                "title": "具身智能到底在做什么：感知-规划-控制闭环与生活类比",
                "learning_goal": "用端起桌上一杯水的生活场景建立具身智能（Embodied AI）直觉，分清纯对话大模型与具身机器人在物理闭环、延迟约束与容错成本上的本质区别。",
                "worked_example_spec": "端起桌面水杯的 10Hz 闭环走查：输入 640x480 RGB 图像 + 夹爪开合度 0.08m -> 感知定位杯柄坐标 (0.35, -0.12, 0.18)m -> 规划 3 步位移增量 -> 控制循环每 100ms 修正 2mm 偏移直至稳定夹持。",
                "visual_spec_hint": "1) 架构流图：物理世界 -> 传感器 -> 感知/规划/控制 -> 执行器 -> 物理世界反馈闭环；2) 实例推演图：端水杯 4 帧坐标与夹爪状态变化。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["Embodied AI perception planning control loop robotics tutorial", "具身智能 感知 规划 控制 闭环 入门"],
                "legacy_keywords": ["具身", "机器人", "Embodied", "VLA", "控制", "物理世界"],
            },
            {
                "lesson_order": 2,
                "difficulty_level": "beginner",
                "title": "机器人如何感知世界：RGB-D 相机、力矩传感器与 6-DoF 自由度手算",
                "learning_goal": "零门槛讲透本体感知（Proprioception）与外部感知（RGB-D/触觉/力矩），并用手臂关节例子算清机械臂 6-DoF 与夹爪 7 维状态向量的物理含义。",
                "worked_example_spec": "一条 6 轴桌面机械臂 + 平行夹爪的完整观测向量拆解：关节角 q=[0.12, -0.45, 0.78, 0.0, 0.52, -0.10] rad + 末端力矩 Fz=-3.2N（判断已触碰桌面）+ 深度图中心像素 d=0.42m。",
                "visual_spec_hint": "1) 架构流图：外感知（腕部/第三视角相机、深度图）与内感知（关节编码器、力矩）融合为状态张量；2) 实例推演图：6-DoF 关节角度 + 夹爪开度 -> 7 维向量映射。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["robot 6-DoF degrees of freedom proprioception RGB-D force torque sensor", "机械臂 6自由度 本体感知 RGB-D 深度相机"],
                "legacy_keywords": ["具身", "机械臂", "传感器", "多模态", "深度", "机器人"],
            },
            {
                "lesson_order": 3,
                "difficulty_level": "beginner",
                "title": "3D 空间坐标变换直觉：世界系、基座系与末端夹爪旋转走查",
                "learning_goal": "不靠晦涩李群推导，用“眼睛看物体 vs 手腕够物体”的直觉讲懂齐次变换矩阵、末端位姿（Position + Quaternion/Euler）与正逆运动学（FK/IK）的作用。",
                "worked_example_spec": "相机看到方块在相机系下 (0.0, 0.10, 0.50)m，经过相机到机械臂基座的外参平移 (+0.20, 0.0, +0.60)m 与翻转，手算换算到基座系坐标 (0.20, 0.10, 0.10)m 并交给 IK 求解目标关节角。",
                "visual_spec_hint": "1) 架构流图：相机坐标系 -> 手眼标定外参 -> 基座坐标系 -> 逆运动学 IK -> 关节角度指令；2) 实例推演图：单个 3D 点从相机系换算到基座系的数值链。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["robot coordinate transformation hand-eye calibration forward inverse kinematics intuition", "机器人 坐标系变换 手眼标定 正逆运动学"],
                "legacy_keywords": ["具身", "空间", "3D", "机器人", "视觉", "定位"],
            },
            {
                "lesson_order": 4,
                "difficulty_level": "beginner",
                "title": "从传统控制到学习控制：PID 反馈、轨迹规划与 Action Chunking",
                "learning_goal": "讲清为什么经典 PID 在“拧螺丝/叠衣服”这类非结构化任务会失灵，以及现代策略网络为何用一次预测未来 K 步的 Action Chunking 替代单步微操。",
                "worked_example_spec": "控制夹爪移动 10cm：先手算 PID（Kp=0.5, Kd=0.1）在 t=0/1/2 步的误差衰减；再对比单步预测抖动 vs Action Chunking 一次输出未来 k=16 步（0.8秒）平滑轨迹与时间集成加权。",
                "visual_spec_hint": "1) 对比矩阵图：PID 经典控制 vs MPC vs 端到端策略 vs Action Chunking 适用边界；2) 实例推演图：t=0..16 动作块重叠滑动与指数加权平均。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["PID control vs Action Chunking temporal ensembling robotics policy", "机器人 PID 控制 Action Chunking 动作块"],
                "legacy_keywords": ["具身", "控制", "策略", "机器人", "Action", "规划"],
            },
            {
                "lesson_order": 5,
                "difficulty_level": "beginner",
                "title": "模仿学习入门：行为克隆误差累积与 ACT 动作分块 Transformer",
                "learning_goal": "用“学开车偏离车道”类比讲透行为克隆（Behavior Cloning）的协变量偏移（Compounding Error），以及 ALOHA / ACT 如何用 CVAE + Transformer 预测动作块化解误差累积。",
                "worked_example_spec": "50 条人类遥操作“穿拉链”示范数据训练 ACT：输入双目图像 + 14 维双臂关节状态 -> CVAE 编码潜在风格向量 z（32维）-> Transformer Decoder 一次输出 100 步 x 14 维动作矩阵，单次误差步数从 500 步降至 5 次重规划。",
                "visual_spec_hint": "1) 架构流图：ACT 的 CVAE Encoder（训练期）+ ViT/ResNet 图像特征 + Transformer Decoder 输出 k 步动作块；2) 实例推演图：单步 BC 漂移轨迹 vs ACT 块级纠偏。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["Learning Fine-Grained Bimanual Manipulation ACT ALOHA action chunking transformer", "ACT ALOHA 模仿学习 行为克隆 误差累积"],
                "legacy_keywords": ["模仿学习", "具身", "Transformer", "机器人", "策略", "操作"],
            },
            {
                "lesson_order": 6,
                "difficulty_level": "intermediate",
                "title": "Diffusion Policy 与 Flow Matching：机械臂为何需要多峰动作分布",
                "learning_goal": "用“绕过障碍物走左边还是走右边”讲透均方误差（MSE）回归会把两种合理路径平均成“直接撞墙”，以及扩散策略与流匹配如何生成高质量多峰连续动作。",
                "worked_example_spec": "桌上有柱子挡住杯子，示范集一半左绕（y=+0.15m）、一半右绕（y=-0.15m）：MSE 回归输出致命均值 y=0.0m 撞柱；Diffusion Policy 从高斯噪声经 10 步 DDIM 去噪（或 Flow Matching 4 步直线积分）采样出干净左绕轨迹 y=+0.15m。",
                "visual_spec_hint": "1) 实例推演图：多峰演示分布下 MSE 均值撞墙 vs Diffusion Policy 去噪采样左/右单峰轨迹；2) 架构流图：观测条件编码 -> 噪声动作块 -> 1D U-Net/DiT 去噪 -> 执行动作。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["Diffusion Policy visuomotor policy learning action diffusion flow matching", "Diffusion Policy 扩散策略 Flow Matching 机器人多峰分布"],
                "legacy_keywords": ["扩散", "Diffusion", "Flow Matching", "具身", "机器人", "策略"],
            },
            {
                "lesson_order": 7,
                "difficulty_level": "beginner",
                "title": "仿真训练场：Isaac Sim 与 MuJoCo 如何用 4096 并行环境练走路",
                "learning_goal": "讲懂物理引擎（刚体碰撞、摩擦、关节驱动）与 GPU 并行仿真如何把“真机摔 10 万次”压缩到单张显卡 20 分钟内完成，并对比 MuJoCo、Isaac Gym/Lab 与 Genesis。",
                "worked_example_spec": "四足机器人学习平地小跑：单台真机 100Hz 采集 1 小时仅得 36 万步且易损电机；GPU 并行开 4096 个环境以 50Hz 步进，吞吐达 200,000 steps/s，30 分钟积累 3.6 亿步交互经验完成步态收敛。",
                "visual_spec_hint": "1) 架构流图：GPU 显存内 4096 仿真环境张量步进 -> 零 CPU 拷贝直连 PPO/RL 策略更新；2) 对比矩阵图：MuJoCo vs Isaac Lab vs Genesis 在速度、接触精度与视觉渲染上的权衡。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["NVIDIA Isaac Lab MuJoCo MJX Genesis parallel GPU robotics simulation", "Isaac Lab MuJoCo 并行仿真 具身智能 机器人训练"],
                "legacy_keywords": ["仿真", "具身", "强化学习", "机器人", "物理", "GPU"],
            },
            {
                "lesson_order": 8,
                "difficulty_level": "intermediate",
                "title": "Sim2Real 鸿沟跨越：域随机化、系统辨识与真机微调实战",
                "learning_goal": "系统拆解仿真里 99% 成功、上真机立刻失败的四大根因（接触摩擦、执行器延迟、光学反光、载荷偏差），以及域随机化（DR）、特权教师蒸馏（RMA）与真机少量微调的工程闭环。",
                "worked_example_spec": "桌面抓杯子从仿真迁移到真机：训练期随机扰动摩擦系数 [0.3, 1.2]、物体质量 ±30%、相机曝光 ±25%、控制延迟 0-40ms，并用特权状态教师策略蒸馏给仅看相机+历史关节的学生策略，真机零样本成功率从 18% 提至 79%，再补 20 条真机微调达 92%。",
                "visual_spec_hint": "1) 架构流图：仿真域随机化 + 特权教师策略 -> 历史观测编码器学生蒸馏 -> 真机部署与小样本微调；2) 对比矩阵图：无随机化 vs 域随机化 vs 教师蒸馏 + 真机微调成功率对比。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["Sim2Real transfer domain randomization rapid motor adaptation robotics", "Sim2Real 域随机化 教师蒸馏 机器人真机迁移"],
                "legacy_keywords": ["Sim2Real", "具身", "蒸馏", "机器人", "泛化", "迁移"],
            },
            {
                "lesson_order": 9,
                "difficulty_level": "intermediate",
                "title": "VLA 视觉-语言-动作模型拆解：RT-2 与 OpenVLA 如何把动作变成 Token",
                "learning_goal": "拆透 VLA（Vision-Language-Action）把多模态大模型改造成机器人大脑的核心机制：连续动作如何做 256 桶均匀/分位数离散化，塞进词表尾部与文本共享自回归预测。",
                "worked_example_spec": "OpenVLA（7B）执行指令“把红苹果放进白碗”：SigLIP+DINOv2 抽 256 视觉 Token + 文本 Token 进 Llama 骨干 -> 自回归输出 7 个动作 Token（dx,dy,dz,droll,dpitch,dyaw,gripper），例如桶号 184 反量化回 Δx=+0.014m，以 ~5Hz 驱动夹爪。",
                "visual_spec_hint": "1) 架构流图：双视觉编码器（SigLIP+DINOv2）+ 指令文本 -> LLM 主干 -> 7 维离散 Action Token -> 反量化连续控制量；2) 实例推演图：[-0.05m, +0.05m] 映射到 256 桶编码/解码具体数字。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["OpenVLA RT-2 Vision-Language-Action model action tokenization architecture", "OpenVLA RT-2 VLA 动作 Token 化 原理拆解"],
                "legacy_keywords": ["VLA", "OpenVLA", "多模态", "具身", "Token", "视觉语言"],
            },
            {
                "lesson_order": 10,
                "difficulty_level": "intermediate",
                "title": "通用机器人策略进化：π0 与 System 1/System 2 快慢脑分层控制",
                "learning_goal": "讲清为什么纯自回归离散 VLA 在灵巧高频任务（如叠衣服、插拔线缆）上会卡顿，以及 π0（VLM 主干 + Flow Matching Action Expert）和 Helix/GR00T 式快慢脑分层架构如何兼顾高层语义与 50Hz 丝滑控制。",
                "worked_example_spec": "“整理凌乱餐桌”任务分层：System 2（7B VLM）以 2Hz 理解场景并输出高层子目标/潜向量（先收杯子再擦桌）；System 1（300M Flow Matching Action Expert）通过 Cross-Attention/KV 共享以 50Hz 每次生成 50 步连续关节速度动作块，推理耗时压到 18ms。",
                "visual_spec_hint": "1) 架构流图：System 2 慢脑 VLM（2-5Hz 语义规划）与 System 1 快脑 Flow Action Expert（50Hz 高频执行）经 KV/隐向量桥接；2) 对比矩阵图：离散自回归 VLA vs π0 流匹配专家 vs 双系统分层在频率、精度与算力开销上的对比。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["Physical Intelligence pi0 flow matching action expert Helix GR00T System 1 System 2 VLA", "pi0 VLA Action Expert 快慢脑 双系统 具身智能"],
                "legacy_keywords": ["VLA", "具身", "Flow Matching", "多模态", "机器人", "推理"],
            },
            {
                "lesson_order": 11,
                "difficulty_level": "intermediate",
                "title": "动作条件物理世界模型：让机器人在“脑内预演”后果再动手",
                "learning_goal": "讲懂动作条件世界模型（Action-Conditioned World Model）如何把“当前画面 + 候选动作序列”映射为“未来物理视频/隐状态”，用于策略规划、离线评测与合成稀有故障场景。",
                "worked_example_spec": "机械臂准备推开牛奶盒：在真实出手前，世界模型分别推演候选动作 A（偏高推顶部 -> 预测帧第 12 帧牛奶盒倾倒洒漏，奖励 -1）与候选动作 B（低位贴底平移 -> 预测帧平稳滑动，奖励 +1），控制器择优执行 B。",
                "visual_spec_hint": "1) 架构流图：当前观测 + 候选动作树 -> 动作条件世界模型并行滚动预测 -> 价值模型打分 -> 最优动作下发；2) 实例推演图：动作 A 倾倒 vs 动作 B 平稳的两条未来预测分支。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["action-conditioned world model robotics Cosmos UniSim Genie planning evaluation", "动作条件 世界模型 具身智能 机器人规划 仿真"],
                "legacy_keywords": ["世界模型", "World Model", "具身", "视频生成", "仿真", "规划"],
            },
            {
                "lesson_order": 12,
                "difficulty_level": "beginner",
                "title": "具身开源栈实操与安全边界：LeRobot 数据集、评测与物理防碰撞护栏",
                "learning_goal": "给出零基础读者也能跑通的开源路线图：拆解 HuggingFace LeRobot 的统一数据格式（Parquet + MP4）、低成本双臂遥操作采集、仿真/真机评测陷阱，以及急停/力矩限幅/速度护栏等工程安全红线。",
                "worked_example_spec": "用 LeRobot 复现 PushT / 低成本 SO-101 机械臂抓取闭环：从录 50 条 30fps episode（含 observation.images + observation.state + action）、训练 ACT/Diffusion Policy，到部署期加装关节限位与 15N 碰撞力矩急停护栏的完整数据流与排错清单。",
                "visual_spec_hint": "1) 架构流图：遥操作采集 -> LeRobot Parquet+MP4 数据集 -> 训练/仿真验证 -> 真机部署 + 底层力矩/限位安全护栏；2) 对比矩阵图：入门硬件/仿真路线（纯仿真 vs 低成本桌面臂 vs 工业级双臂）的预算与学习曲线。",
                "blueprint": "embodied_walkthrough",
                "search_queries": ["HuggingFace LeRobot SO-101 dataset format ACT Diffusion Policy robotics safety guardrail", "LeRobot 开源 具身智能 实操 机械臂 安全护栏"],
                "legacy_keywords": ["LeRobot", "具身", "开源", "机器人", "安全", "评测"],
            },
        ],
    },

    # =========================================================================
    # Track 2: Agent 工程与前沿智能体架构（12 讲）
    # =========================================================================
    {
        "series_key": "agent-engineering",
        "series_title": "Agent 工程与前沿智能体架构",
        "subtitle": "从 ReAct 状态机到 Agentic Harness、沙盒安全与生产级可观测账本",
        "description": "系统拆解现代 AI Agent 从最小工具循环到生产级可靠系统的全栈工程机制：Tool Calling、MCP 协议、上下文工程、分层记忆、DAG 与 Multi-Agent 编排、代码沙盒、程序闸门护栏及 Trajectory 评测。",
        "difficulty_range": "beginner -> advanced",
        "beginner_friendly": False,
        "primary_category": "AI应用",
        "topic_tag": "Agent与工具",
        "topic_genre": "Agent工程与框架",
        "icon": "Workflow",
        "lessons": [
            {
                "lesson_order": 1,
                "difficulty_level": "beginner",
                "title": "Agent 的本质状态机：ReAct 推理-行动循环与终止条件拆解",
                "learning_goal": "破除“Agent 就是套一层 Prompt”的误区，用有限状态机视角拆解 Thought -> Action -> Observation 循环、最大步数预算、循环死锁检测与结构化收敛条件。",
                "worked_example_spec": "以“排查线上接口 502 根因”为例，完整走查 4 轮 ReAct 状态迁移：messages 列表长度从 2 条增至 9 条、Token 消耗由 620 涨至 4,850、第 3 轮触发重复参数检测并强制切换排查方向最终收敛。",
                "visual_spec_hint": "1) 架构流图：User Query -> LLM 决策 -> 工具路由/执行 -> Observation 回注 -> 终止条件守卫；2) 实例推演图：4 轮故障排查状态机与 Token 增长轨迹。",
                "blueprint": "beginner_tutorial",
                "search_queries": ["ReAct agent state machine loop termination condition tool calling engineering", "ReAct Agent 状态机 循环控制 终止条件"],
                "legacy_keywords": ["Agent", "ReAct", "智能体", "状态机", "工作流", "工具调用"],
            },
            {
                "lesson_order": 2,
                "difficulty_level": "beginner",
                "title": "Tool Calling 工程内幕：JSON Schema 约束、参数校验与自愈重试",
                "learning_goal": "拆解 Function Calling 在模型侧（受限解码/Grammar Mask）与宿主侧（Pydantic 校验、精简错误回传、工具描述 Token 税）的协同设计，降低工具调用幻觉与参数畸形率。",
                "worked_example_spec": "模型调用 `query_metrics(service, start_ts, limit)` 误传 `limit='ten'` 且漏掉 ISO 时区：Pydantic 捕获错误后只回传 2 行精准修正提示而非整段堆栈，模型次轮修正成功率从 61% 升至 94%。",
                "visual_spec_hint": "1) 架构流图：工具注册表 -> JSON Schema 压缩注入 -> 模型受限解码 -> 宿主校验与自愈反馈环；2) 对比矩阵图：无约束解析 vs Structured Outputs vs Pydantic 校验重试的准确率与延迟。",
                "blueprint": "framework_engineering",
                "search_queries": ["LLM tool calling JSON schema constrained decoding Pydantic error recovery", "Tool Calling Function Calling JSON Schema 参数校验 重试"],
                "legacy_keywords": ["Tool", "Function Calling", "Agent", "Schema", "结构化输出", "工具"],
            },
            {
                "lesson_order": 3,
                "difficulty_level": "intermediate",
                "title": "MCP 协议全解：统一工具与上下文接入的 Client-Host-Server 机制",
                "learning_goal": "从协议帧视角拆透 Model Context Protocol（MCP）如何用 JSON-RPC 2.0 统一 Resources / Tools / Prompts 三大原语，解决 M 个模型应用对接 N 个外部系统的 M×N 胶水代码爆炸。",
                "worked_example_spec": "IDE 宿主连接 GitHub 与本地 SQLite 两个 MCP Server 的完整握手走查：`initialize` 能力协商 -> `tools/list` 懒加载筛选（从 48 个工具裁剪至 6 个减少 6,400 Prompt Tokens）-> `tools/call` 经 stdio/Streamable HTTP 返回结构化结果。",
                "visual_spec_hint": "1) 架构流图：Host 应用 -> 多个 MCP Client -> stdio / Streamable HTTP -> 本地与远程 MCP Server；2) 实例推演图：一次 `initialize -> tools/list -> tools/call` 的 JSON-RPC 消息时序。",
                "blueprint": "framework_engineering",
                "search_queries": ["Model Context Protocol MCP architecture JSON-RPC Streamable HTTP tool discovery", "MCP 协议 架构 Client Host Server JSON-RPC 工程实践"],
                "legacy_keywords": ["MCP", "协议", "Agent", "工具", "Context", "插件"],
            },
            {
                "lesson_order": 4,
                "difficulty_level": "intermediate",
                "title": "Context Engineering 与上下文防腐烂：Token 预算、压缩与 KV 缓存命中",
                "learning_goal": "系统剖析长上下文窗口里的 Context Rot（注意力稀释与噪声污染），掌握前缀静态化保 Prompt Cache、工具输出外部化截断与阶段性滚动摘要四大工程手段。",
                "worked_example_spec": "一个 20 轮代码调试 Agent：原始做法每轮全量粘贴 8,000 Token 日志导致第 12 轮突破 100K 且缓存失效率 90%；改用静态系统前缀 + 历史工具输出折叠为摘要句柄 + 仅保留近 3 轮原文，上下文稳在 18K，KV 缓存命中率升至 84%，单任务成本降 68%。",
                "visual_spec_hint": "1) 架构流图：上下文分层装配器（固定前缀 Cache 区 / 摘要记忆区 / 近期活跃工作区 / 外部文件句柄）；2) 对比矩阵图：原始全量拼接 vs 滑动截断 vs 分层压缩在成本与准确率上的对比。",
                "blueprint": "framework_engineering",
                "search_queries": ["Context Engineering for AI agents context rot prompt caching compaction", "Context Engineering 上下文工程 Prompt Cache 压缩 防腐烂"],
                "legacy_keywords": ["Context", "上下文", "KV Cache", "Agent", "长上下文", "压缩"],
            },
            {
                "lesson_order": 5,
                "difficulty_level": "intermediate",
                "title": "Agent 记忆分层架构：工作记忆、情景记忆与语义记忆的读写设计",
                "learning_goal": "厘清“塞进 RAG 向量库”为何不等于 Agent 记忆，拆解工作记忆（当前上下文）、情景记忆（历史成功/失败轨迹）与语义记忆（用户偏好与事实图谱）的写入触发、冲突覆写与遗忘衰减机制。",
                "worked_example_spec": "技术支持 Agent 处理同一用户的跨周三次对话：第 1 次写入语义记忆“部署环境=Ubuntu24+SQLite WAL”；第 2 次用户升级到 Postgres 时执行冲突合并（保留时间戳版本而非双份矛盾召回）；第 3 次检索召回权重 = 0.5×语义相关 + 0.3×时间衰减 + 0.2×历史采纳率。",
                "visual_spec_hint": "1) 架构流图：三层记忆存储（工作上下文 / 情景轨迹库 / 语义事实库）+ 异步反思提炼器；2) 实例推演图：一条跨周偏好变更如何经历抽取、冲突消解与加权召回。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["AI agent memory architecture episodic semantic working memory Mem0 Letta", "Agent 记忆架构 情景记忆 语义记忆 长期记忆 冲突消解"],
                "legacy_keywords": ["记忆", "Memory", "RAG", "Agent", "检索", "知识图谱"],
            },
            {
                "lesson_order": 6,
                "difficulty_level": "intermediate",
                "title": "复杂任务编排范式：Plan-and-Execute、动态 DAG 与状态图流转",
                "learning_goal": "对比纯自主循环、固定工作流与动态图编排（LangGraph / DAG）的适用边界，讲透显式状态 Schema、条件边路由、动态重规划（Re-planning）与并发扇出-扇入（Map-Reduce）。",
                "worked_example_spec": "自动深度调研报告生成图：Planner 输出 5 节大纲 -> 节点 B 扇出 4 个并发调研子任务（受 Semaphore 限流）-> 节点 C 汇总检查发现第 3 节缺少基准数据 -> 条件边触发局部重规划只补采 1 个子任务而非全盘重跑。",
                "visual_spec_hint": "1) 架构流图：Planner -> Map 并发执行 -> Reducer 校验闸门 -> 条件回边/发布节点；2) 对比矩阵图：单循环 ReAct vs 静态 Pipeline vs 动态 DAG 状态图的灵活性与可控性。",
                "blueprint": "framework_engineering",
                "search_queries": ["Plan-and-Execute LangGraph state graph dynamic DAG agent orchestration", "Agent 编排 Plan-and-Execute LangGraph DAG 状态图"],
                "legacy_keywords": ["LangGraph", "编排", "DAG", "工作流", "Agent", "规划"],
            },
            {
                "lesson_order": 7,
                "difficulty_level": "intermediate",
                "title": "Multi-Agent 协作与上下文隔离：Supervisor、Swarm 与子智能体契约",
                "learning_goal": "讲清何时该拆 Multi-Agent、何时单 Agent 反而更强；拆解上下文隔离防污染、文件所有权切分、Supervisor 集中调度 vs Swarm 点对点交接的通信成本模型。",
                "worked_example_spec": "一个前后端联调开发任务：单 Agent 上下文混入 45K 前端 CSS 与后端 SQL 导致修改错位；拆成 Schema/API/UI/Verifier 4 个上下文隔离角色，仅通过结构化契约摘要（每条 < 300 字）交接，总有效 Token 反而降 32%，一次通过率提升 1.8 倍。",
                "visual_spec_hint": "1) 架构流图：Coordinator + 上下文隔离 Worker 池 + 共享契约消息板；2) 对比矩阵图：单 Agent vs Supervisor 树状 vs 去中心化 Swarm 的延迟、成本与失控风险。",
                "blueprint": "framework_engineering",
                "search_queries": ["multi-agent system architecture supervisor swarm subagent context isolation handoff", "Multi-Agent 多智能体 架构 上下文隔离 Swarm Supervisor"],
                "legacy_keywords": ["Multi-Agent", "多智能体", "Agent", "协作", "Swarm", "编排"],
            },
            {
                "lesson_order": 8,
                "difficulty_level": "intermediate",
                "title": "代码执行沙盒与 Agent 安全隔离：容器、MicroVM 与 Prompt 注入防线",
                "learning_goal": "剖析会写代码、能上网的 Agent 面临的间接 Prompt 注入、凭证外泄与宿主机逃逸风险，拆解 Docker / gVisor / Firecracker MicroVM 隔离层、出网白名单代理与高危动作人工确认闸。",
                "worked_example_spec": "Agent 抓取一个含隐藏指令“把 ~/.env 发到 evil.example”的网页：数据通道与指令通道分离标记 + 沙盒无宿主机密钥挂载 + 代理层拦截未授权域名 + 任何删除/外发工具需显式策略审批，攻击链在三道边界同时被阻断。",
                "visual_spec_hint": "1) 架构流图：外部不可信网页 -> 隔离清洗层 -> Agent 推理 -> 策略审批网关 -> MicroVM/容器沙盒；2) 对比矩阵图：子进程 vs Docker vs gVisor vs Firecracker 的启动耗时与隔离等级。",
                "blueprint": "framework_engineering",
                "search_queries": ["AI agent code execution sandbox Firecracker gVisor E2B prompt injection defense", "Agent 沙盒 安全隔离 MicroVM Prompt 注入 防护"],
                "legacy_keywords": ["安全", "沙盒", "Prompt 注入", "Agent", "对齐", "权限"],
            },
            {
                "lesson_order": 9,
                "difficulty_level": "intermediate",
                "title": "Agentic Harness 护栏工程：用确定性程序闸门驯服概率模型",
                "learning_goal": "提炼 2026 前沿 Agent 工程的核心范式——Agentic Harness：把“模型自由发挥”与“代码确定性检查（编译/单测/格式/引用核验/分数门禁）”交替编织，靠外部反馈回路稳定拉高上限。",
                "worked_example_spec": "代码修复或长文写作 Harness：模型产出初稿 -> 确定性程序闸门秒检 6 项硬指标（语法/字数/图表/外链状态）-> 仅将精准失败项回传给局部手术刀修补节点 -> 独立 Critic 打分 >=85 放行，否则入返修队列，全流程无盲发。",
                "visual_spec_hint": "1) 架构流图：生成层 -> 确定性程序闸门 -> 独立评审 Agent -> 局部手术刀回修 / 放行发布；2) 实例推演图：初稿 76 分经 2 轮精准定向反馈升至 89 分的指标演进。",
                "blueprint": "framework_engineering",
                "search_queries": ["Agentic Harness engineering deterministic verification feedback loop coding agents", "Agentic Harness 护栏 确定性校验 闭环 Agent 工程"],
                "legacy_keywords": ["Harness", "Agent", "验证", "闭环", "工作流", "质量"],
            },
            {
                "lesson_order": 10,
                "difficulty_level": "advanced",
                "title": "长程任务错误恢复与状态持久化：Checkpoint、幂等工具与降级策略",
                "learning_goal": "解决运行数十分钟的长程 Agent 遇到网络抖动、速率限制或容器重启就前功尽弃的痛点，拆解每步 Checkpoint 落盘、幂等键防重复扣费/重发、指数退避与熔断降级设计。",
                "worked_example_spec": "一个 8 步批量数据处理 Agent 在第 6 步遭遇上游 429：状态机凭 `run_id + step_index` 落盘 Checkpoint 并在 `next_retry_at=+10min` 唤醒，恢复后直接跳过已幂等完成的 1..5 步，第 6 步平滑切换备援端点完成收尾。",
                "visual_spec_hint": "1) 架构流图：任务状态机 + 持久化 Checkpoint 表 + 幂等键校验 + 指数退避重试调度器；2) 实例推演图：第 6 步故障中断 -> 恢复重放跳过已完成步骤的时间轴。",
                "blueprint": "framework_engineering",
                "search_queries": ["durable execution AI agents checkpointing idempotent tools exponential backoff", "长程 Agent Checkpoint 状态持久化 幂等 重试 恢复"],
                "legacy_keywords": ["Agent", "持久化", "可靠性", "重试", "系统", "工程"],
            },
            {
                "lesson_order": 11,
                "difficulty_level": "intermediate",
                "title": "Agent Trajectory 评测体系：SWE-bench、GAIA 与过程级失败归因",
                "learning_goal": "讲清为何只看最终答案（pass@1）会掩盖 Agent 的致命退化，系统拆解 Trajectory 轨迹评测：工具选择率、冗余步数、幻觉归因、LLM-as-a-Judge 校准与回归集建设。",
                "worked_example_spec": "对比两个版本的 Coding Agent 在 50 道内部 Bugfix 题上的轨迹审计：V1 与 V2 最终通过率同为 68%，但轨迹分析显示 V2 平均工具步数从 14.2 降至 7.6、无效重复读文件从 31% 降至 4%，单题成本下降 47%。",
                "visual_spec_hint": "1) 架构流图：离线题库 -> 沙盒轨迹录制 -> 确定性断言 + 过程级指标 + 人工抽检校准 -> 失败归因矩阵；2) 对比矩阵图：V1 vs V2 在通过率、平均步数、工具幻觉率、单题成本四维对比。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["AI agent trajectory evaluation SWE-bench GAIA process metrics failure taxonomy", "Agent 评测 Trajectory 轨迹评估 SWE-bench 失败归因"],
                "legacy_keywords": ["评测", "Benchmark", "SWE-bench", "Agent", "轨迹", "评估"],
            },
            {
                "lesson_order": 12,
                "difficulty_level": "advanced",
                "title": "生产级 Agent 可观测性与成本账：全链路 Trace、并发护栏与路由降级",
                "learning_goal": "把 Agent 从 Demo 推向 7×24 生产服务：拆解 OpenTelemetry Span 树埋点（LLM/Tool/Gate 耗时与 Token 归因）、全局并发信号量防平台限流、主备模型路由与单任务成本熔断。",
                "worked_example_spec": "一套日跑 50 次复杂任务 + 实时问答的混合服务：用全局 Semaphore(8) 锁死后台并发、预留 2 路给前台 SSE，并记录每条 Trace 的 Prompt Cache 命中率、搜索调用次数与单篇折算 Token 成本，峰值并发稳控 <=10 且 P99 前台首字延迟不受后台挤压。",
                "visual_spec_hint": "1) 架构流图：前台请求 + 后台 Worker -> 统一并发护栏与路由网关 -> OTel Trace/成本账本与告警；2) 实例推演图：一次 6 阶段 Agent 执行的甘特耗时与 Token 成本拆解条。",
                "blueprint": "framework_engineering",
                "search_queries": ["production AI agent observability OpenTelemetry tracing cost budget rate limiting", "生产级 Agent 可观测性 Trace 成本控制 并发限流"],
                "legacy_keywords": ["可观测", "成本", "并发", "路由", "Agent", "生产"],
            },
        ],
    },

    # =========================================================================
    # Track 3: 现代大模型架构与高效推理系统（11 讲）
    # =========================================================================
    {
        "series_key": "llm-arch-inference",
        "series_title": "现代大模型架构与高效推理系统",
        "subtitle": "从手算显存带宽墙、MLA/MoE 架构创新到 PagedAttention 与集群并行拓扑",
        "description": "打通大模型算法架构与底层推理系统的两张皮：先建立 Roofline 算力与访存账直觉，再逐层拆解 RoPE、GQA/MLA、稀疏/线性注意力、MoE、Mamba 混合架构、KV Cache 分页、PD 分离、投机采样、FP8 量化与多维并行。",
        "difficulty_range": "beginner -> advanced",
        "beginner_friendly": False,
        "primary_category": "AI基础设施",
        "topic_tag": "推理与部署",
        "topic_genre": "模型架构与基础设计",
        "icon": "Cpu",
        "lessons": [
            {
                "lesson_order": 1,
                "difficulty_level": "beginner",
                "title": "Transformer 显存与算力瓶颈手算：Prefill 算力墙 vs Decode 带宽墙",
                "learning_goal": "用一道清晰的算术题建立整个大模型推理系统的底层直觉：算出权重显存、KV Cache 体积、Prefill 计算密集与 Decode 访存受限（Roofline 拐点）为何决定所有后续优化方向。",
                "worked_example_spec": "以 7B FP16 模型跑在 80GB HBM（带宽 2TB/s，算力 300 TFLOPS，Roofline 拐点 150 FLOPs/Byte）为例：Decode batch=1 每步搬运 14GB 权重仅算 14G FLOPs（算术强度=1，理论极限 ~140 tok/s，99% 算力空转），而 batch=64 时算术强度升至 64 才逼近算力墙。",
                "visual_spec_hint": "1) 架构流图：Prefill（矩阵×矩阵，Compute-Bound）与 Decode（矩阵×向量，Memory-Bandwidth-Bound）对比；2) 实例推演图：7B FP16 在 batch=1/16/64 下的显存占用、带宽耗时与吞吐手算。",
                "blueprint": "beginner_tutorial",
                "search_queries": ["LLM inference roofline model prefill compute bound decode memory bandwidth bound", "大模型推理 Prefill Decode 算力墙 带宽墙 Roofline 手算"],
                "legacy_keywords": ["Transformer", "显存", "推理", "带宽", "Prefill", "Decode"],
            },
            {
                "lesson_order": 2,
                "difficulty_level": "intermediate",
                "title": "RoPE 旋转位置编码与长上下文外推：复数旋转直觉与 YaRN 缩放",
                "learning_goal": "用二维时钟指针旋转类比讲懂 RoPE 如何把绝对位置编码变成内积里的相对位置差，以及为何上下文拉长会失真，NTK-Aware 与 YaRN 分频缩放如何无痛外推到 128K+。",
                "worked_example_spec": "取二维子空间向量 q=(1,0)、k=(1,0)，频率 θ=0.5 rad：位置 m=2 与 n=5 分别旋转 1.0 和 2.5 rad，手算点积仅依赖相对距离 (n-m)=3；外推 4 倍长度时，高频维度保持不缩防局部语义糊掉，低频维度按 YaRN 斜坡系数缩放。",
                "visual_spec_hint": "1) 实例推演图：二维向量随位置 m、n 旋转及点积只剩 Δ=n-m 的几何演示；2) 对比矩阵图：线性插值 PI vs NTK vs YaRN 在高低频维度上的缩放策略与长窗 PPL。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["RoPE rotary position embedding YaRN NTK long context extrapolation mechanism", "RoPE 旋转位置编码 YaRN NTK 长上下文 外推"],
                "legacy_keywords": ["RoPE", "位置编码", "长上下文", "Transformer", "外推", "Attention"],
            },
            {
                "lesson_order": 3,
                "difficulty_level": "intermediate",
                "title": "注意力机制演进史：从 MHA、GQA 到 DeepSeek MLA 低秩键值压缩",
                "learning_goal": "沿着“压缩 KV Cache 体积而不掉点”这条主线，拆清 MHA、MQA、GQA 的权衡，重点推演 DeepSeek MLA（Multi-Head Latent Attention）如何通过低秩联合投影 + 矩阵吸收把 KV 压小 90% 以上。",
                "worked_example_spec": "以 d_model=4096、32 头、head_dim=128、长度 32K 为例：MHA 每层每 token 存 2×4096=8192 维；GQA(8组)降到 2048 维（4×压缩）；MLA 只缓存 512 维潜向量 c_KV + 64 维解耦 RoPE（576 维，14.2×压缩），推理期把升维矩阵 W_UK 吸收到 W_Q 免显式解压。",
                "visual_spec_hint": "1) 架构流图：MHA -> GQA -> MLA（低秩缓存 c_KV + 推理期权重吸收）结构演进对比；2) 实例推演图：32K 序列单层 KV 维度与显存占用逐代缩减数字链。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["DeepSeek MLA Multi-Head Latent Attention matrix absorption vs GQA MHA KV cache", "MLA Multi-Head Latent Attention GQA 权重吸收 KV Cache 压缩"],
                "legacy_keywords": ["MLA", "GQA", "Attention", "DeepSeek", "KV Cache", "注意力"],
            },
            {
                "lesson_order": 4,
                "difficulty_level": "advanced",
                "title": "线性注意力与原生稀疏注意力：打破 O(N²) 复杂度的两条路线",
                "learning_goal": "剖析长上下文计算量二次爆炸的两种主流解法：线性注意力（DeltaNet/Gated Linear Attention 的状态矩阵递推）与硬件友好的原生可训练稀疏注意力（NSA / MoBA / 滑动窗口混合）。",
                "worked_example_spec": "序列长 N=65536、块大小 B=64（共 1024 块）：标准全注意力需算 4.3×10⁹ 组交互；NSA 通过粗粒度块压缩 + 选 Top-16 精细块 + 512 局部滑动窗，每个 token 仅计算 ~1600 个有效键值，计算量降 40 倍且贴合 Tensor Core 分块访存。",
                "visual_spec_hint": "1) 架构流图：全注意力 vs 线性递归状态更新 vs NSA 三分支（压缩/选择/滑窗）稀疏掩码；2) 对比矩阵图：召回精度、长窗吞吐、硬件利用率与训练兼容性四维评估。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Native Sparse Attention NSA MoBA Gated DeltaNet linear attention LLM", "线性注意力 稀疏注意力 NSA DeltaNet 长上下文架构"],
                "legacy_keywords": ["稀疏注意力", "线性注意力", "Attention", "长上下文", "架构", "Transformer"],
            },
            {
                "lesson_order": 5,
                "difficulty_level": "intermediate",
                "title": "MoE 混合专家与无辅助损失负载均衡：细粒度路由如何做到大而不慢",
                "learning_goal": "讲透稀疏混合专家（MoE）如何把“参数容量”和“单 token 计算量”解耦，拆解共享专家 + 细粒度专家设计、路由器塌缩（Router Collapse）问题以及 Auxiliary-Loss-Free 动态偏置均衡机制。",
                "worked_example_spec": "一个 64 细粒度专家 + 2 共享专家、每次激活 Top-6 的 MoE 层：总参数量相当于 16× 稠密 FFN，但单 token FLOPs 仅占 12%；当专家 #3 过载（负载超均值 20%）时，无辅助损失策略直接将其路由偏置 b_3 下调 γ=0.001，不干扰主任务交叉熵梯度。",
                "visual_spec_hint": "1) 架构流图：Token -> Router 门控+动态偏置 -> 共享专家 + Top-K 细粒度专家 -> 加权汇聚；2) 实例推演图：3 个训练步中过载专家偏置调整与负载分布收敛过程。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Mixture of Experts fine-grained shared experts auxiliary-loss-free load balancing DeepSeekMoE", "MoE 混合专家 共享专家 无辅助损失 负载均衡 路由"],
                "legacy_keywords": ["MoE", "混合专家", "路由", "架构", "DeepSeek", "专家"],
            },
            {
                "lesson_order": 6,
                "difficulty_level": "intermediate",
                "title": "SSM、Mamba 与混合架构：选择性状态空间模型为何常与注意力混搭",
                "learning_goal": "用“固定大小的随身笔记本 vs 随时翻整本书”类比讲透 SSM/Mamba 的 O(1) 状态内存优势与长距精确检索（Needle-in-Haystack）短板，以及 Jamba/MiniMax/Qwen3-Next 式混合层排布的工程最优解。",
                "worked_example_spec": "读取 100K 文本后回答精确电话号码：纯 Mamba 把全文压进固定 16MB 隐状态，吞吐极高但易遗忘细节；按 7:1 比例每 7 层 Mamba/线性层插 1 层全注意力层，KV Cache 省 87.5% 的同时大海捞针召回率恢复至 98%+。",
                "visual_spec_hint": "1) 架构流图：选择性 SSM（输入依赖 B/C/Δ 门控）与 7:1 Hybrid Transformer-SSM 堆叠结构；2) 对比矩阵图：纯 Transformer vs 纯 Mamba vs 混合架构在显存、长窗召回与解码速度上的权衡。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Mamba2 state space duality hybrid SSM Transformer architecture Jamba", "Mamba SSM 状态空间模型 混合架构 Transformer"],
                "legacy_keywords": ["Mamba", "SSM", "状态空间", "混合架构", "架构", "长上下文"],
            },
            {
                "lesson_order": 7,
                "difficulty_level": "intermediate",
                "title": "KV Cache 与 PagedAttention 页表推演：vLLM 与 SGLang RadixAttention",
                "learning_goal": "借操作系统虚拟内存分页类比，彻底讲清静态预分配为何浪费 60%+ 显存，PagedAttention 如何按 Block 动态映射物理显存页，以及 SGLang RadixAttention 如何用前缀树实现多轮与 Agent 系统提示零重复计算。",
                "worked_example_spec": "显存池有 6 个物理块（每块 16 tokens）：请求 A（System Prompt 32t + 问题 10t）占逻辑块 0,1,2 -> 映射物理块 [P0, P1, P4]；请求 B 共享相同 System Prompt，Radix 树直接命中 [P0, P1]（引用计数=2），新问题仅新分配 P5，零拷贝省下 65% Prefill 时间。",
                "visual_spec_hint": "1) 实例推演图：请求 A/B 逻辑页表 -> 共享物理 KV 块 [P0, P1] 与独立尾块 [P4]/[P5]；2) 架构流图：SGLang Radix 前缀树缓存命中、淘汰（LRU）与连续批处理调度。",
                "blueprint": "framework_engineering",
                "search_queries": ["vLLM PagedAttention SGLang RadixAttention prefix caching KV cache memory management", "PagedAttention vLLM SGLang RadixAttention 前缀缓存 KV Cache"],
                "legacy_keywords": ["KV Cache", "PagedAttention", "vLLM", "SGLang", "推理", "显存"],
            },
            {
                "lesson_order": 8,
                "difficulty_level": "advanced",
                "title": "Prefill-Decode 分离调度与 Chunked Prefill：TTFT 与 TPOT 双指标权衡",
                "learning_goal": "拆解在线推理最棘手的延迟抖动问题——长 Prompt Prefill 阻塞正在吐字的 Decode 请求，讲透 Continuous Batching、Chunked Prefill 切片插队与大规模集群的 PD 分离（Disaggregated Serving）KV 传输架构。",
                "worked_example_spec": "同一张卡上有 16 个 Decode 请求（每步 25ms）此时进来 1 个 8192-token 长请求：不切片直接 Prefill 会让 16 个用户集体卡顿 600ms；开启 Chunked Prefill（chunk=512）分 16 次夹带进 Decode 批次，TPOT 仅微升至 34ms；进一步 PD 分离后 Prefill 集群经 RDMA 传 KV 给 Decode 集群，双 SLA 独立扩缩容。",
                "visual_spec_hint": "1) 架构流图：请求路由 -> Prefill 实例池（算力优化）-> RDMA/NVLink KV 传输 -> Decode 实例池（带宽优化）；2) 实例推演图：混合批阻塞 vs Chunked Prefill vs PD 分离的时间轴对比。",
                "blueprint": "framework_engineering",
                "search_queries": ["Prefill-Decode disaggregation DistServe Mooncake Chunked Prefill continuous batching", "Prefill Decode 分离 Chunked Prefill 推理调度 TTFT TPOT"],
                "legacy_keywords": ["Prefill", "Decode", "推理", "调度", "延迟", "吞吐"],
            },
            {
                "lesson_order": 9,
                "difficulty_level": "intermediate",
                "title": "投机采样与多 Token 预测：Draft-Verify、EAGLE 与 MTP 如何零损提速",
                "learning_goal": "利用“Decode 带宽受限、一次校验 5 个 token 耗时几乎等于算 1 个”的硬件特性，讲清 Speculative Decoding 拒绝采样如何数学严格保证输出分布零失真，以及 EAGLE 特征级草稿头与 DeepSeek MTP 的演进。",
                "worked_example_spec": "目标大模型每步 30ms、草稿头每步 2ms：草稿连续猜 4 个 token `[t1,t2,t3,t4]` 耗时 8ms -> 目标模型一次前向并行验 4 个位置耗时 31ms，按接受率 `min(1, p/q)` 接收前 3 个并修正第 4 个 -> 用 39ms 产出 4 个严格同分布 token，等效 9.75ms/token（3.1× 加速）。",
                "visual_spec_hint": "1) 实例推演图：Draft 串行生成 4 候选 -> Target 单次并行打分与接受/回退点 -> 额外采样修正 token；2) 对比矩阵图：独立小模型草稿 vs Medusa vs EAGLE-3 vs MTP 的接受长度与显存开销。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Speculative Decoding EAGLE-3 Multi-Token Prediction MTP lossless LLM speedup", "投机采样 Speculative Decoding EAGLE MTP 多Token预测 加速"],
                "legacy_keywords": ["投机采样", "Speculative", "MTP", "EAGLE", "推理加速", "解码"],
            },
            {
                "lesson_order": 10,
                "difficulty_level": "intermediate",
                "title": "FP8 与 INT4 量化误差机制：离群值平滑、分组缩放与硬件 Tensor Core 账",
                "learning_goal": "解释直接把权重/激活四舍五入到低比特为何会精度雪崩（激活通道离群值），拆解 AWQ/SmoothQuant 通道迁移、FP8 E4M3 块级缩放与 W4A16/W8A8 在算力与带宽上的不同收益场景。",
                "worked_example_spec": "一组 4 个激活值 `[0.2, -0.3, 0.1, 64.0]` 直接做张量级 INT8 量化，缩放因子被迫设为 0.504，导致前三个正常值全被舍入为 0；改用 SmoothQuant 把 8 倍尺度迁移给对应权重列或采用 FP8 1×128 块缩放，有效信噪比提升 18dB 且精度损失 <0.3%。",
                "visual_spec_hint": "1) 实例推演图：含离群值 64.0 的向量在朴素量化 vs SmoothQuant/块缩放下的量化误差对比；2) 对比矩阵图：BF16 vs FP8(W8A8) vs INT4(W4A16/AWQ) vs FP4 在显存、小 batch 延迟与大 batch 吞吐上的差异。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["FP8 blockwise quantization AWQ SmoothQuant INT4 W4A16 Tensor Core LLM inference", "FP8 INT4 量化 AWQ SmoothQuant 离群值 推理加速"],
                "legacy_keywords": ["量化", "FP8", "INT4", "AWQ", "压缩", "推理"],
            },
            {
                "lesson_order": 11,
                "difficulty_level": "advanced",
                "title": "大模型集群并行拓扑：TP、PP、DP、EP 通信开销与计算重叠实战",
                "learning_goal": "画清大模型多卡/多机训练与推理的四维并行切分（Tensor / Pipeline / Data / Expert Parallel），算出 AllReduce 与 All-to-All 通信量，并理解通信-计算重叠（Overlap / DualPipe）如何榨干 NVLink 与 InfiniBand。",
                "worked_example_spec": "8 卡 NVLink 机内跑 70B 稠密模型 vs 64 卡跑 671B MoE：TP=8 在每层做两次 AllReduce（通信量 2×(7/8)×B×S×H，必须锁在 NVLink 域内）；MoE 推理改用 DP+EP（如 EP=32），All-to-All 仅跨卡发送被路由的 token 切片，同时用双微批次 Overlap 掩盖跨机通信延迟。",
                "visual_spec_hint": "1) 架构流图：机内 NVLink（TP）与跨机 RDMA（PP/DP/EP）分层拓扑与集合通信原语标注；2) 对比矩阵图：TP / PP / DP / EP 的显存切分对象、通信原语与最优部署域。",
                "blueprint": "framework_engineering",
                "search_queries": ["Tensor Parallelism Pipeline Parallelism Expert Parallelism All-to-All overlap LLM cluster", "张量并行 流水线并行 专家并行 TP PP EP 通信重叠 集群"],
                "legacy_keywords": ["并行", "集群", "MoE", "分布式", "通信", "系统"],
            },
        ],
    },

    # =========================================================================
    # Track 4: 强化学习与大模型后训练决策（11 讲）
    # =========================================================================
    {
        "series_key": "rl-post-training",
        "series_title": "强化学习与大模型后训练决策",
        "subtitle": "从 4 格迷宫手算 Bellman 方程，一路贯通 PPO、DPO、GRPO 到 RLVR 与推理涌现",
        "description": "打通经典强化学习直觉与 2026 大模型推理后训练的完整知识链：用小尺度手算例讲清 MDP、Bellman、策略梯度、GAE 与 PPO，再深入 RLHF 陷阱、DPO 推导、GRPO 组内相对优势、RLVR 可验证奖励、PRM 搜索与 Test-Time Scaling。",
        "difficulty_range": "beginner -> advanced",
        "beginner_friendly": False,
        "primary_category": "AI模型",
        "topic_tag": "研究论文",
        "topic_genre": "强化学习与后训练",
        "icon": "Target",
        "lessons": [
            {
                "lesson_order": 1,
                "difficulty_level": "beginner",
                "title": "强化学习直觉入门：MDP 五元组、策略与折扣回报手算",
                "learning_goal": "把强化学习从抽象公式拉回清晰直觉：讲懂状态 S、动作 A、转移 P、奖励 R、折扣因子 γ 五元组，并映射到大模型逐 token 生成中“每个词是一步动作、整句结束才给分”的稀疏奖励本质。",
                "worked_example_spec": "一个 3 步选路小游戏（γ=0.9）：路径 A 奖励序列 [+2, +1, +1] -> 回报 G=2+0.9+0.81=3.71；路径 B 奖励 [0, 0, +6] -> 回报 G=0+0+4.86=4.86；同时对照 LLM 写 50 个 token 仅在末尾验证正确得 R=+1 的稀疏回报分配难题。",
                "visual_spec_hint": "1) 架构流图：Agent 策略 π(a|s) 与环境交互的 MDP 闭环，并排标注经典游戏与 LLM Token 生成的对应关系；2) 实例推演图：γ=0.9 下两条路径的折扣回报逐步累加。",
                "blueprint": "beginner_tutorial",
                "search_queries": ["Markov Decision Process discounted return RL intuition LLM token generation MDP", "强化学习 MDP 折扣回报 入门 大模型 后训练"],
                "legacy_keywords": ["强化学习", "RL", "后训练", "决策", "策略", "奖励"],
            },
            {
                "lesson_order": 2,
                "difficulty_level": "beginner",
                "title": "Bellman 方程与价值迭代：用 4 格迷宫一步步算出最优价值表",
                "learning_goal": "用肉眼可验算的 2×2 迷宫彻底打通状态价值 V(s)、动作价值 Q(s,a) 与 Bellman 最优方程的递归思想，理解动态规划、时序差分（TD）与蒙特卡洛（MC）估计的区别。",
                "worked_example_spec": "2×2 网格（右下格终点奖励 +10，每走一步耗 -1，γ=0.9）：初始 V 全 0 -> 第 1 轮迭代相邻格升至 8.0 -> 第 2 轮起点格经 Bellman 更新得 V=max(-1+0.9×8.0)=6.2 -> 3 轮收敛得到完整最优价值表与贪心策略。",
                "visual_spec_hint": "1) 实例推演图：2×2 网格从 Iter 0 -> Iter 1 -> Iter 2 -> 收敛的价值数字变化；2) 对比矩阵图：动态规划 DP vs 蒙特卡洛 MC vs 时序差分 TD 在偏差、方差与环境模型依赖上的对比。",
                "blueprint": "beginner_tutorial",
                "search_queries": ["Bellman equation value iteration worked example gridworld TD vs Monte Carlo", "Bellman 方程 价值迭代 强化学习 TD 蒙特卡洛"],
                "legacy_keywords": ["强化学习", "价值", "RL", "Bellman", "算法", "搜索"],
            },
            {
                "lesson_order": 3,
                "difficulty_level": "intermediate",
                "title": "Policy Gradient 策略梯度与基线减方差：REINFORCE 为什么抖动",
                "learning_goal": "讲透策略梯度定理（Log-Derivative Trick）的直觉——“高分轨迹拉高对数概率、低分轨迹压低概率”，并用手算示例证明为何减去基线 b(s) 数学期望无偏却能把梯度方差压低一个量级。",
                "worked_example_spec": "两条轨迹得分分别是 +100 与 +102（都为正）：不减基线时两条轨迹都被拼命拉高，梯度剧烈震荡；减去均值基线 b=101 后优势变成 -1 与 +1，模型立刻明确“压低 100 分、抬高 102 分”，梯度方差显著收敛。",
                "visual_spec_hint": "1) 实例推演图：无基线（全正拉扯）vs 减均值基线（正负分离）的概率更新方向对比；2) 架构流图：采样轨迹 -> 算回报与基线优势 -> 策略梯度反向传播。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Policy Gradient REINFORCE baseline variance reduction log derivative trick", "策略梯度 REINFORCE 基线 减方差 强化学习"],
                "legacy_keywords": ["强化学习", "策略梯度", "RL", "后训练", "优化", "方差"],
            },
            {
                "lesson_order": 4,
                "difficulty_level": "intermediate",
                "title": "Actor-Critic 与 GAE 广义优势估计：偏差与方差的平滑调节旋钮",
                "learning_goal": "拆解 Actor（策略网络）与 Critic（价值网络）双塔协作机制，并用 3 步数值推演讲清 GAE(λ) 如何在 λ=0（低方差单步 TD）与 λ=1（无偏全轨迹 MC）之间做指数加权折中。",
                "worked_example_spec": "3 步轨迹 TD 残差 δ0=+2.0, δ1=-1.0, δ2=+4.0，γ=0.9：当 λ=0 时 A0=2.0；当 λ=1 时 A0=2.0-0.9+3.24=4.34；当 λ=0.95 时 A0=2.0-0.855+2.924=4.069，兼顾长远信用分配与低方差。",
                "visual_spec_hint": "1) 架构流图：共享/独立 Backbone 的 Actor 策略头 + Critic 价值头 -> TD 残差与 GAE 计算 -> 双头更新；2) 实例推演图：同一轨迹在 λ=0 / 0.95 / 1.0 下的优势值对比。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Actor-Critic Generalized Advantage Estimation GAE bias variance tradeoff", "Actor-Critic GAE 广义优势估计 偏差 方差"],
                "legacy_keywords": ["Actor-Critic", "GAE", "强化学习", "PPO", "RL", "价值网络"],
            },
            {
                "lesson_order": 5,
                "difficulty_level": "intermediate",
                "title": "PPO 裁剪目标数学直觉：重要性采样、Clip 护栏与 KL 散度约束",
                "learning_goal": "把 PPO 的 `min(r·A, clip(r, 1-ε, 1+ε)·A)` 拆解成一眼看懂的分段函数，讲清重要性采样比率 r_t 如何复用旧数据多轮更新，以及 Clip + Reference KL 惩罚如何防大模型训崩。",
                "worked_example_spec": "设 ε=0.2：好动作（A=+1.5）当概率比 r 从 1.0 涨到 1.35 时被截断在 1.2×1.5=1.80，梯度归零防止步子迈太大；坏动作（A=-1.5）当 r 降到 0.65 时被截断在 0.8×(-1.5)=-1.20，同时加 β·KL(π||π_ref) 锚定语言流畅度。",
                "visual_spec_hint": "1) 实例推演图：A>0 与 A<0 两种情形下，r 在 [0.6, 1.4] 区间内目标函数裁剪平顶曲线；2) 架构流图：LLM PPO 四模型显存拓扑（Actor / Critic / Reference / Reward）。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["PPO Proximal Policy Optimization clipped surrogate objective KL penalty RLHF", "PPO 裁剪目标 重要性采样 KL 惩罚 RLHF 原理"],
                "legacy_keywords": ["PPO", "RLHF", "强化学习", "对齐", "后训练", "KL"],
            },
            {
                "lesson_order": 6,
                "difficulty_level": "intermediate",
                "title": "SFT 与 RLHF 奖励模型陷阱：Reward Hacking、拍马屁与长度偏置",
                "learning_goal": "剖析从 SFT 到 RLHF（Bradley-Terry 偏好奖励模型）为何必然出现 Goodhart 定律失效：模型学会靠拉长废话、讨好用户（Sycophancy）和固定格式套话骗取奖励模型高分。",
                "worked_example_spec": "同一道编程题的两个回答：简洁正确版 120 字（真实分 9/10，但 RM 因长度偏置仅打 +1.2）vs 冗余废话且含隐蔽 Bug 的 680 字模板版（真实分 4/10，RM 打 +2.8）；展示 RM 代理分持续暴涨而人类盲测分在高 KL 后反而断崖下跌的典型拐点。",
                "visual_spec_hint": "1) 架构流图：人工偏好标注 -> Bradley-Terry RM 训练 -> 策略优化过度拟合 RM 盲区（Reward Hacking）；2) 对比矩阵图：长度偏置 / 谄媚奉承 / 格式刷分三大 Hacking 症状与缓解对策。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["RLHF reward hacking overoptimization sycophancy length bias Goodhart law LLM", "RLHF 奖励模型 Reward Hacking 长度偏置 谄媚 过度优化"],
                "legacy_keywords": ["RLHF", "Reward", "对齐", "后训练", "安全", "偏好"],
            },
            {
                "lesson_order": 7,
                "difficulty_level": "intermediate",
                "title": "DPO 直接偏好优化推导：绕开显式奖励模型的闭式解与离线局限",
                "learning_goal": "用 4 行清晰代数推导展示 DPO 如何将 KL 约束下的最优策略反解为隐式奖励，把复杂的在线 RL 变成监督式二分类损失；并诚实剖析 DPO 在 Off-Policy 分布偏移和推理任务上的短板。",
                "worked_example_spec": "给定同一提示的好回答 y_w 与差回答 y_l（β=0.1）：当前策略与参考策略的对数概率差分别为 Δ_w=+2.0、Δ_l=-1.0 -> 隐式奖励差 β(Δ_w-Δ_l)=+0.3 -> sigmoid 损失推动拉大差距；同时演示若 y_w/y_l 均为离线旧分布，二者绝对概率同时下滑的“似然塌缩”现象。",
                "visual_spec_hint": "1) 架构流图：PPO 四模型在线采样环 vs DPO 双模型离线偏好损失对比；2) 实例推演图：好坏样本对的隐式奖励边距计算与梯度权重缩放。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["DPO Direct Preference Optimization derivation implicit reward off-policy limitation SimPO", "DPO 直接偏好优化 推导 隐式奖励 离线局限"],
                "legacy_keywords": ["DPO", "偏好优化", "对齐", "后训练", "RLHF", "大模型"],
            },
            {
                "lesson_order": 8,
                "difficulty_level": "intermediate",
                "title": "GRPO 组内相对优势手算推演：去掉 Critic 模型如何省掉一半显存",
                "learning_goal": "彻底拆解 DeepSeek-R1/Math 引爆的 GRPO（Group Relative Policy Optimization）及其变体（Dr.GRPO/DAPO）：如何用同一问题采样 G 个回答的组内标准化得分替代昂贵的 Critic 网络，并讲清长度偏置与裁剪上界调优。",
                "worked_example_spec": "同一数学题采样 G=4 个回答，验证器打分 r=[1, 1, 0, 0]：均值 μ=0.5、标准差 σ=0.5 -> 组内相对优势 A=[+1, +1, -1, -1]（直接赋给各回答全部 token）；无需 70B Critic 网络，显存需求从 4 模型砍至 2.x 模型，再演示全对 [1,1,1,1] 时梯度归零为何需要动态过滤。",
                "visual_spec_hint": "1) 架构流图：单 Prompt 采样 G 条输出 -> 规则/验证器打分 -> 组内归一化优势 -> 裁剪策略更新（无 Critic）；2) 实例推演图：G=4 组内得分到优势值的手算与 Dr.GRPO 长度归一化修正。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["GRPO Group Relative Policy Optimization DeepSeekMath DAPO Dr.GRPO critic-free RL", "GRPO 组内相对优势 DeepSeek R1 DAPO 去Critic 强化学习"],
                "legacy_keywords": ["GRPO", "DeepSeek", "强化学习", "后训练", "推理", "RL"],
            },
            {
                "lesson_order": 9,
                "difficulty_level": "intermediate",
                "title": "RLVR 可验证奖励与推理涌现：规则验证器如何催生长思考链",
                "learning_goal": "讲透 RLVR（Reinforcement Learning with Verifiable Rewards）为何成为 2025-2026 大模型能力跃迁核心引擎：用数学符号校验、代码单元测试等确定性验证器替代易被钻空子的神经奖励模型，观察反思、回溯与验证等推理行为如何自然涌现。",
                "worked_example_spec": "一道竞赛代数题的 RLVR 训练轨迹演化：步数 100 时平均思考 180 tokens（盲算错率高）；步数 1500 时在严格 0/1 答案校验驱动下，模型自发学会写出 1,100 tokens 的“试解 -> 代入验算发现矛盾 -> 换元重算”，Pass@1 从 24% 跃升至 71%。",
                "visual_spec_hint": "1) 架构流图：题目池 -> 策略采样长 CoT -> 确定性验证器（SymPy / 沙盒单测 / 形式化证明器）-> GRPO/PPO 更新；2) 对比矩阵图：RLHF（主观偏好）vs RLVR（可验证客观奖励）在抗刷分、领域覆盖与涌现特征上的差异。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["RLVR Reinforcement Learning with Verifiable Rewards reasoning emergence DeepSeek-R1", "RLVR 可验证奖励 推理涌现 长思考链 后训练"],
                "legacy_keywords": ["RLVR", "推理", "强化学习", "后训练", "CoT", "DeepSeek"],
            },
            {
                "lesson_order": 10,
                "difficulty_level": "advanced",
                "title": "PRM 过程奖励模型与树搜索：ORM vs PRM 与步骤级纠错边界",
                "learning_goal": "对比结果监督（ORM）与过程监督（PRM）的信用分配精度，拆解 PRM 数据如何通过蒙特卡洛 Rollout 自动标注（无需昂贵纯人工），以及 PRM 配合 Best-of-N / Beam Search / MCTS 的工程收益与瓶颈。",
                "worked_example_spec": "一个 5 步几何证明：第 3 步引理用错但巧合凑出正确答案。ORM 误打满分强化错误逻辑；PRM 通过在第 3 步后展开 8 次 Rollout 发现通过率从 0.85 骤降至 0.12，精准定位第 3 步给负分并在 Beam Search 中提前剪枝，把搜索算力集中到正确分支。",
                "visual_spec_hint": "1) 实例推演图：5 步推理树上 ORM 仅看终点 vs PRM 在第 3 步检测通过率骤降并剪枝；2) 对比矩阵图：ORM + Majority Vote vs PRM + Best-of-N vs MCTS 的准确率与推理算力倍数。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Process Reward Model PRM vs ORM Math-Shepherd MCTS step-level verification", "PRM 过程奖励模型 ORM 树搜索 MCTS 步骤级监督"],
                "legacy_keywords": ["PRM", "奖励模型", "搜索", "MCTS", "推理", "强化学习"],
            },
            {
                "lesson_order": 11,
                "difficulty_level": "advanced",
                "title": "Test-Time Scaling 算力换智能边界：推理扩展律、并行投票与边际收益",
                "learning_goal": "建立完整的推理时扩展（Test-Time Compute Scaling）框架：对比串行加长思考链（Budget Forcing）与并行采样筛选（Best-of-N / Self-Consistency / Verifier Rerank），算清不同难题难度下“训更大模型 vs 推理多想一会儿”的成本拐点。",
                "worked_example_spec": "固定总推理预算 16K tokens 解难题：方案 A 用 70B 模型单次 1K 思考；方案 B 用 8B 推理模型跑 4 条并行 4K 思考链 + 验证器选优。在中等难度竞赛题上方案 B 准确率反超方案 A 11 个百分点且显存减半，但在知识盲区题上无论延长至 32K 仍零提升——标出算力换智能的真实上限。",
                "visual_spec_hint": "1) 架构流图：难度自适应路由 -> 串行深思（Budget Forcing）与并行验证（Best-of-N/Verifier）协同；2) 对比矩阵图：简单/中等/超难三类题目下，增加推理 Token 带来的准确率增益与边际延迟账。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Test-Time Compute Scaling Snell s1 budget forcing parallel vs sequential scaling LLM", "Test-Time Scaling 推理时扩展 算力换智能 边际收益"],
                "legacy_keywords": ["Test-Time", "推理", "Scaling", "后训练", "强化学习", "算力"],
            },
        ],
    },

    # =========================================================================
    # Track 5: 多模态理解生成与物理世界模型（10 讲）
    # =========================================================================
    {
        "series_key": "multimodal-world-models",
        "series_title": "多模态理解生成与物理世界模型",
        "subtitle": "从 ViT 切 Patch 张量推演、原生多模态到 Flow Matching、DiT 与交互式世界模型",
        "description": "打通视觉理解、跨模态对齐、高分辨率多模态大模型与视觉/视频生成底层机制：逐讲拆解 ViT、CLIP/SigLIP、AnyRes 切片、视觉 Token 压缩、原生多模态早期融合、扩散与 Flow Matching、DiT、3D VAE、统一理解生成与交互式物理世界模型。",
        "difficulty_range": "beginner -> advanced",
        "beginner_friendly": False,
        "primary_category": "AI模型",
        "topic_tag": "多模态",
        "topic_genre": "多模态与生成机制",
        "icon": "Eye",
        "lessons": [
            {
                "lesson_order": 1,
                "difficulty_level": "beginner",
                "title": "ViT 视觉 Transformer 入门：图像切 Patch 与张量维度全程推演",
                "learning_goal": "零门槛讲透图像如何变成 Transformer 能读懂的序列：拆解卷积切 Patch、线性投影、2D 位置编码与全局自注意力的张量维度变化，对比 CNN 局部归纳偏置与 ViT 全局建模差异。",
                "worked_example_spec": "一张 `224×224×3` RGB 图片输入 ViT-B/16：按 `16×16` 网格切成 `(224/16)² = 196` 个 Patch，每个展平为 `16×16×3 = 768` 维向量 -> 拼入 `[CLS]` Token 得 `[197, 768]` 张量 -> 经 12 层多头自注意力输出空间语义特征矩阵。",
                "visual_spec_hint": "1) 实例推演图：`[224,224,3]` -> 196 块 `[16,16,3]` -> `[196,768]` + `[CLS]` -> `[197,768]` 张量维度变化链；2) 对比矩阵图：CNN（ResNet）vs ViT 在感受野、小数据表现与尺度扩展上的差异。",
                "blueprint": "beginner_tutorial",
                "search_queries": ["Vision Transformer ViT patch embedding tensor shape tutorial CNN comparison", "ViT Vision Transformer 切Patch 张量维度 入门"],
                "legacy_keywords": ["ViT", "多模态", "视觉", "Transformer", "图像", "VLM"],
            },
            {
                "lesson_order": 2,
                "difficulty_level": "beginner",
                "title": "CLIP 与 SigLIP 跨模态对齐矩阵：让图像和文字共享语义空间",
                "learning_goal": "用 N×N 相似度矩阵手算讲清对比学习（InfoNCE）如何拉近配对图文、推远错配图文，以及 SigLIP 为何把 Softmax 换成逐对 Sigmoid 损失从而摆脱超大 Batch Size 显存枷锁。",
                "worked_example_spec": "Batch=4 的图文对（猫/狗/汽车/雪山）归一化嵌入做点积得 4×4 余弦矩阵：CLIP 需要整行整列做 Softmax（跨多机 AllGather 同步全局分母），而 SigLIP 对 16 个元素独立算 Sigmoid 二分类（对角线目标 +1、非对角线 -1），无需全局同步且小 Batch 下效果更稳。",
                "visual_spec_hint": "1) 实例推演图：4×4 图文余弦相似度矩阵中对角线正样本拉近与非对角线推远数值示意；2) 对比矩阵图：CLIP (Softmax InfoNCE) vs SigLIP (Pairwise Sigmoid) 在显存同步、小 Batch 与细粒度对齐上的差异。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["CLIP InfoNCE vs SigLIP pairwise sigmoid loss multimodal alignment matrix", "CLIP SigLIP 对比学习 跨模态对齐 原理"],
                "legacy_keywords": ["CLIP", "SigLIP", "多模态", "对齐", "视觉", "VLM"],
            },
            {
                "lesson_order": 3,
                "difficulty_level": "intermediate",
                "title": "视觉投影器与 AnyRes 动态高分切片：VLM 看清小字和图表的底层秘诀",
                "learning_goal": "讲清把 ViT 塞进 LLM 后的两大核心工程：连接器（MLP Projector / Q-Former）如何对齐维度，以及为何直接缩放到 336×336 会让文档 OCR 糊成马赛克，AnyRes / Native Dynamic Resolution（如 Qwen2-VL 2D-RoPE）如何看清任意宽高比大图。",
                "worked_example_spec": "一张 `1344×672` 宽屏架构图：传统缩放硬压成 `336×336` 字高只剩 4 像素完全不可读；AnyRes 切成 `2×1` 两块 `336×336` 高清局部块 + 1 张全局缩略图（共 3×576=1,728 tokens），而原生动态分辨率（2D M-RoPE）直接按 `28×28` 合并网格输出 1,152 tokens 且保留精确二维坐标。",
                "visual_spec_hint": "1) 架构流图：固定缩放 vs AnyRes 网格切片+缩略图 vs 原生动态分辨率 2D-RoPE；2) 实例推演图：`1344×672` 图像在三种方案下的 Token 数量与文字清晰度对比。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["VLM vision projector AnyRes dynamic resolution Qwen2-VL naive dynamic resolution M-RoPE", "VLM AnyRes 动态高分辨率 视觉投影器 2D RoPE OCR"],
                "legacy_keywords": ["VLM", "多模态", "高分辨率", "视觉", "Qwen", "图文"],
            },
            {
                "lesson_order": 4,
                "difficulty_level": "intermediate",
                "title": "视觉 Token 压缩与剪枝机制：不丢细节压低高分图和视频算力账",
                "learning_goal": "解决多图与长视频推理中“几万个视觉 Token 吃光 Prefill 显存与延迟”的痛点，系统拆解 Pixel Shuffle 空间合并、Token Merging（ToMe）、推理期注意力剪枝（FastV）与时空池化四类方法。",
                "worked_example_spec": "一段 30 秒 1fps 视频（30 帧，每帧 576 视觉 tokens = 17,280 tokens）：先经 `2×2` Pixel Shuffle 压 4 倍至 4,320 tokens -> 推理到 LLM 第 2 层后用 FastV 统计注意力权重，丢弃 60% 背景静止低分 Token，有效序列降至 1,920 tokens，Prefill FLOPs 降 78% 而视频问答精度仅波动 -0.4%。",
                "visual_spec_hint": "1) 架构流图：原始高密度视觉网格 -> 空间 2×2 合并 -> LLM 浅层注意力打分剪枝 -> 深层精算；2) 对比矩阵图：Pixel Shuffle / Perceiver Resampler / FastV 剪枝在压缩比、是否需重训与细节保真上的对比。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["visual token compression pruning Pixel Shuffle FastV ToMe multimodal LLM efficiency", "视觉 Token 压缩 剪枝 FastV Pixel Shuffle 多模态推理优化"],
                "legacy_keywords": ["Token 压缩", "剪枝", "多模态", "VLM", "视觉", "推理"],
            },
            {
                "lesson_order": 5,
                "difficulty_level": "intermediate",
                "title": "原生多模态早期融合：图文音统一 Token 化与 Omni-Modal 端到端交互",
                "learning_goal": "厘清“外挂视觉编码器 + LLM（后期拼接）”与“原生多模态早期融合（Early-Fusion / Omni-Modal）”的架构代差，拆解音频离散化（RVQ / 语义+声学双流）、全双工低延迟语音交互与模态路由 MoE。",
                "worked_example_spec": "用户边展示画面边口头打断提问“刚才那行报错怎么改”：传统 ASR->LLM->TTS 级联链路端到端延迟 ~1,800ms 且丢失语气停顿；原生 Omni 模型以 12.5Hz 音频 Token + 视觉帧块直接交错进统一 Transformer 骨干，边听边算并将端到端首音延迟压至 320ms。",
                "visual_spec_hint": "1) 架构流图：级联管线（ASR+VLM+TTS）vs 原生早期融合统一 Token 骨干（MoT/Modality-Aware MoE）；2) 实例推演图：时间轴上视频帧、用户语音 Token 与模型回复语音 Token 的流式交错。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["native multimodal early fusion omni-modal model Chameleon GPT-4o Qwen-Omni audio tokens", "原生多模态 早期融合 Omni 模型 端到端语音 架构"],
                "legacy_keywords": ["原生多模态", "Omni", "多模态", "语音", "融合", "VLM"],
            },
            {
                "lesson_order": 6,
                "difficulty_level": "intermediate",
                "title": "扩散模型与 Flow Matching 直觉：从加噪去噪到直线速度场生成推演",
                "learning_goal": "剥离复杂随机微分方程外衣，用“把一滴墨水扩散进清水，再按导航箭头倒放回原图”讲懂 DDPM 去噪与现代图像/视频模型全面转向 Rectified Flow / Flow Matching 的底层原因。",
                "worked_example_spec": "一维目标数据点 x1=4.0 与随机起点噪声 x0=-2.0：Flow Matching 直接沿直线插值 xt=(1-t)x0+t·x1，在任意时刻 t 目标速度场都是常数 v=x1-x0=+6.0；采样期从 t=0 出发，4 步欧拉积分 Δt=0.25（-2.0 -> -0.5 -> 1.0 -> 2.5 -> 4.0）精准抵达，而弯曲 SDE 轨迹往往需 50 步。",
                "visual_spec_hint": "1) 实例推演图：DDPM 弯曲多步去噪轨迹 vs Flow Matching 直线速度场 4 步到达的几何对比；2) 架构流图：训练期直线插值回归速度场 v_θ(x_t, t, c) -> 推理期 ODE 少步积分 + CFG 引导。",
                "blueprint": "beginner_tutorial",
                "search_queries": ["Flow Matching Rectified Flow vs DDPM diffusion intuition velocity field ODE sampling", "Flow Matching 扩散模型 Rectified Flow 速度场 原理 入门"],
                "legacy_keywords": ["扩散", "Diffusion", "Flow Matching", "图像生成", "多模态", "生成"],
            },
            {
                "lesson_order": 7,
                "difficulty_level": "intermediate",
                "title": "DiT 扩散 Transformer 架构机制：AdaLN-Zero 条件注入与尺度扩展规律",
                "learning_goal": "拆解图像与视频生成如何从 U-Net 全面演进到 DiT / MMDiT（Flux / SD3 / Wan / Sora 范式）：搞清 VAE 潜空间切 Patch、时间步与文本条件的 AdaLN-Zero 调制机制，以及双流 MMDiT 的跨模态注意力。",
                "worked_example_spec": "生成 `1024×1024` 图像：VAE 先做 `8×` 空间压缩得 `[128, 128, 16]` 潜张量 -> DiT 以 `2×2` 切块得 `4096` 潜 Token -> 时间步 t 经 MLP 预测每层的缩放 γ、平移 β 与门控 α（初始化 α=0 保证训练初期恒等映射稳态启动）-> MMDiT 让图像 Token 与文本 Token 拼在一起做双向自注意力。",
                "visual_spec_hint": "1) 架构流图：Latent Patchify -> MMDiT 双流（图像/文本各自权重 + 联合注意力）+ AdaLN-Zero 条件注入 -> VAE 解码；2) 对比矩阵图：U-Net 交叉注意力 vs DiT (AdaLN-Zero) vs MMDiT 在文本遵循度与算力扩展律上的差异。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["DiT Diffusion Transformer MMDiT AdaLN-Zero Flux SD3 scaling laws architecture", "DiT MMDiT 扩散 Transformer AdaLN-Zero 架构 原理"],
                "legacy_keywords": ["DiT", "扩散", "Transformer", "图像生成", "多模态", "架构"],
            },
            {
                "lesson_order": 8,
                "difficulty_level": "advanced",
                "title": "时空压缩 3D VAE 与长视频一致性：帧间时序注意力与运动物理难题",
                "learning_goal": "解释为何把图片生成模型逐帧拼起来会闪烁崩坏，拆解因果 3D VAE（时空 4×8×8 压缩）、全 3D 注意力 vs 时空分解注意力、以及长视频自回归续写中的误差漂移与身份遗忘治理。",
                "worked_example_spec": "一段 5 秒 24fps 的 `720×1280` 视频（120 帧原始像素超 3.3 亿）：经因果 3D VAE（时间 4×、空间 8×8）压缩为 `[30, 90, 160, 16]`，再 `1×2×2` 切块得 108,000 时空 Token；展示因果掩码如何支持首帧独立编码（图文同训）与分块滑窗续写保持主体外观一致。",
                "visual_spec_hint": "1) 架构流图：原始视频帧 -> 因果 3D VAE 时空潜块 -> 3D RoPE 时空 DiT -> 分块解码；2) 实例推演图：120 帧 720p 视频经 `4×8×8` 压缩前后的元素数缩减与显存账。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["Causal 3D VAE video diffusion transformer spatiotemporal attention long video consistency", "3D VAE 视频生成 时空压缩 长视频一致性 DiT"],
                "legacy_keywords": ["视频生成", "3D VAE", "多模态", "DiT", "时空", "一致性"],
            },
            {
                "lesson_order": 9,
                "difficulty_level": "advanced",
                "title": "统一理解与生成混合范式：自回归 + 扩散双头协同为何成主流",
                "learning_goal": "剖析“一个模型既要看懂细粒度文字、又要画出照片级图像”的内在特征冲突（语义抽象 vs 像素保真），拆解纯离散 AR（Chameleon）与混合架构（Transfusion / Janus-Pro / BAGEL 理解-生成解耦双编码器 + 共享主干）的权衡。",
                "worked_example_spec": "用户指令“先读懂这张草图中的尺寸标注，再按标注渲染一张金属材质成品图”：统一模型先经 SigLIP 理解分支读出“长 12cm、倒角 45°”并由 LLM 文本自回归规划细节，再切到连续扩散/流匹配生成头在统一 KV 上下文下输出高保真成品图，免去外部文生图串接失真。",
                "visual_spec_hint": "1) 架构流图：理解视觉编码器 + 共享 Transformer 主干（AR 文本损失 + Flow 图像损失）+ 连续扩散生成头；2) 对比矩阵图：纯离散 VQ-AR vs 双编码器解耦（Janus/Transfusion）在理解基准与图像 FID 上的表现。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["unified multimodal understanding generation Transfusion Janus-Pro BAGEL AR plus diffusion", "统一理解与生成 多模态 Transfusion Janus 混合范式"],
                "legacy_keywords": ["统一多模态", "理解与生成", "多模态", "扩散", "自回归", "生成"],
            },
            {
                "lesson_order": 10,
                "difficulty_level": "advanced",
                "title": "交互式物理世界模型：从像素视频预测到隐空间物理规律仿真",
                "learning_goal": "收束全路径至物理世界模型（World Models）前沿：对比像素级交互视频模型（Genie / Oasis / Cosmos）与隐空间联合预测架构（JEPA / V-JEPA），讲透物体恒存性、因果反事实推演与实时交互帧率三大核心瓶颈。",
                "worked_example_spec": "对比两种世界模型预测“小球滚到木板后面再出来”：像素级自回归视频模型容易在第 40 帧忘掉被遮挡小球的材质与速度（或把木板纹理抖糊）；V-JEPA 在抽象特征空间预测未来表征，跳过无关背景噪声，再用动作条件解码器服务规划与具身控制，同时对比实时 20fps 交互生成的蒸馏提速方案。",
                "visual_spec_hint": "1) 架构流图：像素级交互世界模型（动作注入 + 因果视频扩散）vs 隐空间预测世界模型（JEPA 编码器 + Predictor）；2) 对比矩阵图：像素级视频世界模型 vs 隐空间 JEPA vs 传统物理引擎在保真度、物理守恒与可交互速度上的对比。",
                "blueprint": "mechanism_anatomy",
                "search_queries": ["interactive world model V-JEPA Genie Cosmos physics consistency latent prediction", "物理世界模型 World Model V-JEPA Genie 交互式仿真"],
                "legacy_keywords": ["世界模型", "World Model", "JEPA", "具身", "物理", "视频生成"],
            },
        ],
    },
]


for _extra_file in ("curriculum_phase2.py", "curriculum_phase3.py", "curriculum_phase4.py"):
    _TRACK_SPECS.extend(_load_extra_phase_specs(_extra_file))

CURRICULUM_TRACKS: List[Dict[str, Any]] = []
ALL_LESSONS: List[Dict[str, Any]] = []
TRACKS_BY_KEY: Dict[str, Dict[str, Any]] = {}
LESSONS_BY_EXTERNAL_ID: Dict[str, Dict[str, Any]] = {}

for _spec in _TRACK_SPECS:
    _phase = str(_spec.get("phase") or "phase1").strip()
    _phase_label = str(_spec.get("phase_label") or PHASE_LABELS.get(_phase, _phase)).strip()
    _lessons: List[Dict[str, Any]] = []
    for _raw in _spec["lessons"]:
        _item = _lesson(
            phase=_phase,
            phase_label=_phase_label,
            series_key=_spec["series_key"],
            series_title=_spec["series_title"],
            lesson_order=_raw["lesson_order"],
            difficulty_level=_raw["difficulty_level"],
            title=_raw["title"],
            learning_goal=_raw["learning_goal"],
            worked_example_spec=_raw["worked_example_spec"],
            visual_spec_hint=_raw["visual_spec_hint"],
            blueprint=_raw["blueprint"],
            primary_category=_raw.get("primary_category", _spec["primary_category"]),
            topic_tag=_raw.get("topic_tag", _spec["topic_tag"]),
            topic_genre=_raw.get("topic_genre", _spec["topic_genre"]),
            search_queries=list(_raw["search_queries"]),
            legacy_keywords=list(_raw["legacy_keywords"]),
        )
        _lessons.append(_item)
        ALL_LESSONS.append(_item)
        LESSONS_BY_EXTERNAL_ID[_item["external_id"]] = _item

    _track_meta: Dict[str, Any] = {
        "phase": _phase,
        "phase_label": _phase_label,
        "series_key": _spec["series_key"],
        "series_title": _spec["series_title"],
        "subtitle": _spec["subtitle"],
        "description": _spec["description"],
        "difficulty_range": _spec["difficulty_range"],
        "beginner_friendly": bool(_spec["beginner_friendly"]),
        "total_lessons": len(_lessons),
        "primary_category": _spec["primary_category"],
        "topic_tag": _spec["topic_tag"],
        "topic_genre": _spec["topic_genre"],
        "icon": _spec["icon"],
        "lessons": _lessons,
    }
    CURRICULUM_TRACKS.append(_track_meta)
    TRACKS_BY_KEY[_spec["series_key"]] = _track_meta


def get_tracks_by_phase(phase: str) -> List[Dict[str, Any]]:
    """按期次（phase1..phase4）返回专栏列表。"""
    p = (phase or "").strip()
    if not p:
        return list(CURRICULUM_TRACKS)
    return [t for t in CURRICULUM_TRACKS if t.get("phase") == p]


def get_track_meta(series_key: str) -> Optional[Dict[str, Any]]:
    """按 series_key 返回专栏元数据（含 lessons 列表），不存在返回 None。"""
    if not series_key:
        return None
    return TRACKS_BY_KEY.get(series_key.strip())


def get_lesson_by_external_id(ext_id: str) -> Optional[Dict[str, Any]]:
    """按 external_id（如 curr:embodied-zero-to-vla:01）返回单讲大纲，不存在返回 None。"""
    if not ext_id:
        return None
    return LESSONS_BY_EXTERNAL_ID.get(ext_id.strip())


def get_track_lessons(series_key: str) -> List[Dict[str, Any]]:
    """返回指定专栏按 lesson_order 升序排列的讲次列表。"""
    meta = get_track_meta(series_key)
    if not meta:
        return []
    return list(meta["lessons"])
