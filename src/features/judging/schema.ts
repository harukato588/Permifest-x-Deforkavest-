import { z } from 'zod';

export const AssignJudgeSchema = z.object({
  submission_id: z.string().uuid('ID karya tidak valid.'),
  judge_id: z.string().uuid('ID juri tidak valid.'),
});

export const RemoveAssignmentSchema = z.object({
  assignment_id: z.string().uuid('ID penugasan tidak valid.'),
});

export const CriterionScoreInputSchema = z.object({
  criterion_id: z.string().uuid('ID kriteria rubrik tidak valid.'),
  score: z.number().min(0, 'Nilai minimal 0.').max(1000, 'Nilai melebihi batas.'),
  comment: z.string().max(1000, 'Komentar kriteria maksimal 1000 karakter.').optional(),
});

export const SubmitJudgeScoresSchema = z.object({
  assignment_id: z.string().uuid('ID penugasan tidak valid.'),
  status: z.enum(['in_progress', 'submitted']),
  general_comment: z.string().max(2000, 'Catatan umum maksimal 2000 karakter.').optional(),
  scores: z.array(CriterionScoreInputSchema).min(1, 'Minimal satu kriteria harus dinilai.'),
});

export const ToggleStageLockSchema = z.object({
  stage_id: z.string().uuid('ID tahapan tidak valid.'),
  lock: z.boolean(),
});

export const ToggleStagePublishSchema = z.object({
  stage_id: z.string().uuid('ID tahapan tidak valid.'),
  publish: z.boolean(),
});

export type AssignJudgeInput = z.infer<typeof AssignJudgeSchema>;
export type RemoveAssignmentInput = z.infer<typeof RemoveAssignmentSchema>;
export type SubmitJudgeScoresInput = z.infer<typeof SubmitJudgeScoresSchema>;
export type ToggleStageLockInput = z.infer<typeof ToggleStageLockSchema>;
export type ToggleStagePublishInput = z.infer<typeof ToggleStagePublishSchema>;
