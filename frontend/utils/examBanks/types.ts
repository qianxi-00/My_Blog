import type { CoreCurriculumTrackId, ExamQuestionDimension } from '../examEngine';

export interface RawBankQuestion {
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
