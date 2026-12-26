import type { CoreCurriculumTrackId } from '../examEngine';
import type { RawBankQuestion } from './types';
import { EMBODIED_EXAM_BANK } from './embodiedBank';
import { AGENT_EXAM_BANK } from './agentBank';
import { LLM_EXAM_BANK } from './llmBank';
import { RL_EXAM_BANK } from './rlBank';
import { MULTIMODAL_EXAM_BANK } from './multimodalBank';

export type { RawBankQuestion } from './types';
export {
  EMBODIED_EXAM_BANK,
  AGENT_EXAM_BANK,
  LLM_EXAM_BANK,
  RL_EXAM_BANK,
  MULTIMODAL_EXAM_BANK,
};

/**
 * 五大核心 AI 专栏权威题库索引（每专栏 60 题 = 20 公式 + 20 架构 + 20 反模式）。
 */
export const EXAM_BANK_BY_TRACK: Record<CoreCurriculumTrackId, readonly RawBankQuestion[]> = {
  'embodied-zero-to-vla': EMBODIED_EXAM_BANK,
  'agent-engineering': AGENT_EXAM_BANK,
  'llm-arch-inference': LLM_EXAM_BANK,
  'rl-post-training': RL_EXAM_BANK,
  'multimodal-world-models': MULTIMODAL_EXAM_BANK,
};

/**
 * 全站 300 题权威认证总题库（5 大专栏 × 60 题）。
 */
export const ALL_BUILTIN_EXAM_BANK: readonly RawBankQuestion[] = [
  ...EMBODIED_EXAM_BANK,
  ...AGENT_EXAM_BANK,
  ...LLM_EXAM_BANK,
  ...RL_EXAM_BANK,
  ...MULTIMODAL_EXAM_BANK,
];
