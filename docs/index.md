---
# VitePress home 布局：Hero 区 + Features 卡片（DevLog v6 Research OS）
layout: home

hero:
  name: DevLog v6 Research OS
  text: 千禧的个人 AI 研究操作系统
  tagline: 16 宫格可折叠生态 · 20 大交互研究模块 · Anti-Slop v3 循证产文 · <35ms 单次扫描 SAG2 · 4 层物理只读沙箱
  actions:
    - theme: brand
      text: 🚀 进入博客
      link: https://blog.qianxi7988.me
    - theme: alt
      text: 20 大研究模块
      link: /features
    - theme: alt
      text: AI 架构拆解
      link: /ai-architecture
    - theme: alt
      text: GitHub
      link: https://github.com/qianxi-00/My_Blog

features:
  - icon: 🧭
    title: 16 宫格首页与 20 大研究模块
    details: 严格 4×4 满格可折叠生态方阵 + 24 组 g-chord 快捷键，贯穿星图、观测台、实验室、对决矩阵、雷达、路线图、论文库与第二大脑。
    link: /features
    linkText: 浏览全模块矩阵
  - icon: 🧪
    title: 12 大仿真与 JS/Pyodide 双沙箱
    details: /lab 在浏览器端零负载运行算法与显存仿真；内置 Web Worker JS 秒开与按需拉取的 Pyodide WebAssembly Python 运行时。
    link: https://blog.qianxi7988.me/lab
    linkText: 打开算法实验室
  - icon: 🔬
    title: 论文拆解、词典与 LLM 显微镜
    details: /deconstruct 0ms 本地反 Slop 体检与四棱镜审稿，/glossary 概念透镜，/inspector 实时可视化 Token、注意力权重与 RoPE。
    link: https://blog.qianxi7988.me/inspector
    linkText: 进入机制显微镜
  - icon: ⚡
    title: <35ms 单次扫描 SAG2 FTS5
    details: 基于 arXiv:2610.22588v2 无向量多跳超图检索与原生 jev-1.13-free，跨进程锁实时增量同步，Cmd+K 毫秒级直出概念卡与倒排片段。
    link: /ai-architecture
    linkText: 看 AI 架构
  - icon: 🛡️
    title: 4 层物理只读沙箱 & 6/6 安全头
    details: 独立容器 qianxi-agent-sandbox（--read-only + :ro 卷 + ?mode=ro + PreToolUse 白名单），边缘层配齐含 CSP 在内的 6/6 安全响应头。
    link: /deploy
    linkText: 看安全与部署
  - icon: 📚
    title: 9 部数字专著与 6 大通关路线图
    details: /collections 将 4 部原创硬核专著与 5 条教学专栏（56 讲）编册成书架；/roadmaps 支持一键导出 .ics 学习课表。
    link: https://blog.qianxi7988.me/collections
    linkText: 逛专著书架
  - icon: 📝
    title: Anti-Slop v3 与工程精读周刊
    details: 独立低优容器运行 LangGraph 循证写稿管线：Gate 0 价值复核、词频熔断、真图表硬闸与 4 层参考消毒，配合 /briefings 周刊归档。
    link: https://blog.qianxi7988.me/briefings
    linkText: 读精读周刊
  - icon: 🛠️
    title: 400+ 自动化门禁与演进史
    details: 29 个后端 pytest + 33 个前端 vitest + 只读契约自检 + 上帝文件行预算门禁，记录从 XSS 根因到 v6 Research OS 的完整历程。
    link: /history
    linkText: 读演进故事
---
