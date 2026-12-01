import 'server-only';

import { connection } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission, requireRole, requireUser } from '@/lib/auth/session';

export interface AdminRubricCriterion {
  id: string;
  competition_id: string;
  name: string;
  description: string | null;
  max_score: number;
  weight: number;
  position: number;
}

export interface AdminJudgeOption {
  id: string;
  full_name: string;
  email: string;
  institution: string;
  competition_ids: string[]; // empty = global juri
}

export interface AdminAssignmentSummary {
  id: string;
  submission_id: string;
  judge_id: string;
  judge_name: string;
  judge_email: string;
  status: 'assigned' | 'in_progress' | 'submitted';
  general_comment: string | null;
  assigned_at: string;
  submitted_at: string | null;
  weighted_score: number | null;
  scores_count: number;
}

export interface AdminJudgingSubmission {
  id: string;
  registration_id: string;
  stage_id: string;
  stage_name: string;
  stage_scores_locked_at: string | null;
  competition_id: string;
  competition_name: string;
  competition_slug: string;
  version: number;
  kind: 'file' | 'link';
  storage_path: string | null;
  original_filename: string | null;
  link_url: string | null;
  notes: string | null;
  submitted_at: string;
  participant_name: string;
  participant_email: string;
  participant_institution: string;
  team_name: string | null;
  assignments: AdminAssignmentSummary[];
  average_score: number | null;
}

export interface AdminJudgingCompetition {
  id: string;
  name: string;
  slug: string;
  stages: Array<{
    id: string;
    name: string;
    scores_locked_at: string | null;
    results_published_at: string | null;
  }>;
}

export interface PublishedLeaderboardEntry {
  registration_id: string;
  stage_id: string;
  stage_name: string;
  competition_id: string;
  competition_name: string;
  competition_slug: string;
  participant_name: string;
  institution: string;
  team_name: string | null;
  final_score: number;
  rank: number;
  published_at: string;
}

export interface PublishedLeaderboardData {
  entries: PublishedLeaderboardEntry[];
  competitions: Array<{ id: string; name: string; slug: string }>;
}

export interface AdminJudgingData {
  submissions: AdminJudgingSubmission[];
  judges: AdminJudgeOption[];
  competitions: AdminJudgingCompetition[];
  rubrics: AdminRubricCriterion[];
}

export interface JudgeWorkspaceCriterion {
  id: string;
  name: string;
  description: string | null;
  max_score: number;
  weight: number;
  position: number;
  current_score: number | null;
  current_comment: string;
}

export interface JudgeWorkspaceData {
  assignmentId: string;
  anonymousId: string;
  status: 'assigned' | 'in_progress' | 'submitted';
  generalComment: string;
  submittedAt: string | null;
  competitionId: string;
  competitionName: string;
  stageId: string;
  stageName: string;
  isLocked: boolean;
  version: number;
  kind: 'file' | 'link';
  hasFile: boolean;
  originalFilename: string | null;
  linkUrl: string | null;
  participantNotes: string | null;
  criteria: JudgeWorkspaceCriterion[];
}

function asObj(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== 'object') return null;
  return (Array.isArray(val) ? val[0] : val) as Record<string, unknown> | null;
}

function extractNotes(additionalFiles: unknown): string | null {
  if (!Array.isArray(additionalFiles)) return null;
  const noteEntry = additionalFiles.find(
    (e) => e && typeof e === 'object' && (e as Record<string, unknown>).type === 'notes'
  ) as Record<string, unknown> | undefined;
  return typeof noteEntry?.content === 'string' ? noteEntry.content : null;
}

function computeWeightedScore(
  scoreRows: Array<{ criterion_id: string; score: number }>,
  criteria: AdminRubricCriterion[]
): number | null {
  if (!scoreRows.length || !criteria.length) return null;
  const critMap = new Map(criteria.map((c) => [c.id, c]));
  let total = 0;
  let matched = 0;
  for (const s of scoreRows) {
    const c = critMap.get(s.criterion_id);
    if (!c || c.max_score <= 0) continue;
    total += (Number(s.score) / Number(c.max_score)) * Number(c.weight);
    matched++;
  }
  if (matched === 0) return null;
  return Math.round(total * 100) / 100;
}

export async function getAdminJudgingData(): Promise<AdminJudgingData> {
  await connection();
  await requirePermission('assignments.manage');
  const admin = createAdminClient();

  const [subsRes, assignRes, roleRes, compRes, rubricRes] = await Promise.all([
    admin
      .from('submissions')
      .select(`
        id,
        registration_id,
        stage_id,
        version,
        kind,
        storage_path,
        original_filename,
        link_url,
        additional_files,
        submitted_at,
        stages!inner (
          id, name, competition_id, scores_locked_at
        ),
        registrations!inner (
          id,
          user_id,
          users!inner (
            id, full_name, email, institution
          ),
          competitions!inner (
            id, name, slug
          ),
          teams (
            name
          )
        )
      `)
      .eq('is_latest', true)
      .order('submitted_at', { ascending: false }),
    admin
      .from('judge_assignments')
      .select(`
        id,
        submission_id,
        judge_id,
        status,
        general_comment,
        assigned_at,
        submitted_at,
        judge:users!judge_assignments_judge_id_fkey (
          id, full_name, email
        ),
        scores (
          id, criterion_id, score, comment
        )
      `)
      .order('assigned_at', { ascending: false }),
    admin
      .from('user_roles')
      .select(`
        user_id,
        competition_id,
        roles!user_roles_role_id_fkey ( key ),
        users!user_roles_user_id_fkey ( id, full_name, email, institution, deleted_at )
      `),
    admin
      .from('competitions')
      .select('id, name, slug, kind, stages(id, name, position, scores_locked_at, results_published_at)')
      .eq('kind', 'academic')
      .order('name'),
    admin
      .from('rubric_criteria')
      .select('id, competition_id, name, description, max_score, weight, position')
      .order('position', { ascending: true }),
  ]);

  if (subsRes.error) {
    throw new Error(`Gagal memuat daftar karya: ${subsRes.error.message}`);
  }
  if (assignRes.error) {
    throw new Error(`Gagal memuat penugasan juri: ${assignRes.error.message}`);
  }

  const rubrics: AdminRubricCriterion[] = (rubricRes.data ?? []).map((r) => ({
    id: String(r.id),
    competition_id: String(r.competition_id),
    name: String(r.name),
    description: (r.description as string) || null,
    max_score: Number(r.max_score ?? 100),
    weight: Number(r.weight ?? 0),
    position: Number(r.position ?? 1),
  }));

  const rubricsByComp = new Map<string, AdminRubricCriterion[]>();
  for (const r of rubrics) {
    const list = rubricsByComp.get(r.competition_id) ?? [];
    list.push(r);
    rubricsByComp.set(r.competition_id, list);
  }

  // Group judges from user_roles (any user with role 'juri')
  const judgeMap = new Map<string, AdminJudgeOption>();
  for (const row of roleRes.data ?? []) {
    const roleObj = asObj(row.roles);
    const roleKey = String(roleObj?.key ?? '');
    if (roleKey !== 'juri') continue;

    const userObj = asObj(row.users);
    if (!userObj || userObj.deleted_at) continue;

    const uid = String(userObj.id ?? '');
    const existing = judgeMap.get(uid);
    const compId = row.competition_id ? String(row.competition_id) : null;

    if (existing) {
      if (compId && !existing.competition_ids.includes(compId)) {
        existing.competition_ids.push(compId);
      }
    } else {
      judgeMap.set(uid, {
        id: uid,
        full_name: String(userObj.full_name || userObj.email || 'Dewan Juri'),
        email: String(userObj.email || ''),
        institution: String(userObj.institution || ''),
        competition_ids: compId ? [compId] : [],
      });
    }
  }

  // Group assignments by submission_id
  const assignMap = new Map<string, Array<Record<string, unknown>>>();
  for (const a of assignRes.data ?? []) {
    const sid = String(a.submission_id);
    const list = assignMap.get(sid) ?? [];
    list.push(a as unknown as Record<string, unknown>);
    assignMap.set(sid, list);
  }

  const submissions: AdminJudgingSubmission[] = (subsRes.data ?? []).map((row) => {
    const r = row as unknown as Record<string, unknown>;
    const st = asObj(r.stages);
    const reg = asObj(r.registrations);
    const usr = asObj(reg?.users);
    const comp = asObj(reg?.competitions);
    const team = asObj(reg?.teams);
    const compId = String(comp?.id ?? '');
    const compRubrics = rubricsByComp.get(compId) ?? [];

    const rawAssigns = assignMap.get(String(r.id)) ?? [];
    const assignments: AdminAssignmentSummary[] = rawAssigns.map((a) => {
      const judgeObj = asObj(a.judge);
      const rawScores = Array.isArray(a.scores)
        ? (a.scores as Array<{ criterion_id: string; score: number }>)
        : [];
      const weighted = computeWeightedScore(rawScores, compRubrics);
      return {
        id: String(a.id),
        submission_id: String(a.submission_id),
        judge_id: String(a.judge_id),
        judge_name: String(judgeObj?.full_name || judgeObj?.email || 'Dewan Juri'),
        judge_email: String(judgeObj?.email || ''),
        status: (a.status as AdminAssignmentSummary['status']) || 'assigned',
        general_comment: (a.general_comment as string) || null,
        assigned_at: String(a.assigned_at || ''),
        submitted_at: (a.submitted_at as string) || null,
        weighted_score: weighted,
        scores_count: rawScores.length,
      };
    });

    const validScores = assignments
      .map((a) => a.weighted_score)
      .filter((v): v is number => v !== null);
    const averageScore =
      validScores.length > 0
        ? Math.round((validScores.reduce((acc, v) => acc + v, 0) / validScores.length) * 100) / 100
        : null;

    return {
      id: String(r.id),
      registration_id: String(r.registration_id),
      stage_id: String(r.stage_id),
      stage_name: String(st?.name ?? 'Tahapan'),
      stage_scores_locked_at: (st?.scores_locked_at as string) || null,
      competition_id: compId,
      competition_name: String(comp?.name ?? 'Kompetisi'),
      competition_slug: String(comp?.slug ?? ''),
      version: Number(r.version ?? 1),
      kind: (r.kind as 'file' | 'link') || 'file',
      storage_path: (r.storage_path as string) || null,
      original_filename: (r.original_filename as string) || null,
      link_url: (r.link_url as string) || null,
      notes: extractNotes(r.additional_files),
      submitted_at: String(r.submitted_at ?? ''),
      participant_name: String(usr?.full_name ?? 'Peserta'),
      participant_email: String(usr?.email ?? ''),
      participant_institution: String(usr?.institution ?? ''),
      team_name: (team?.name as string) || null,
      assignments,
      average_score: averageScore,
    };
  });

  const competitions: AdminJudgingCompetition[] = (compRes.data ?? []).map((c) => {
    const rawStages = Array.isArray(c.stages) ? (c.stages as Array<Record<string, unknown>>) : [];
    return {
      id: String(c.id),
      name: String(c.name),
      slug: String(c.slug),
      stages: rawStages
        .sort((a, b) => Number(a.position ?? 1) - Number(b.position ?? 1))
        .map((st) => ({
          id: String(st.id),
          name: String(st.name),
          scores_locked_at: (st.scores_locked_at as string) || null,
          results_published_at: (st.results_published_at as string) || null,
        })),
    };
  });

  return {
    submissions,
    judges: Array.from(judgeMap.values()),
    competitions,
    rubrics,
  };
}

export async function getJudgeWorkspace(assignmentId: string): Promise<JudgeWorkspaceData | null> {
  await connection();
  const user = await requireRole(['juri']);
  const admin = createAdminClient();

  const { data: assignment, error } = await admin
    .from('judge_assignments')
    .select(`
      id,
      judge_id,
      status,
      general_comment,
      submitted_at,
      submission:submissions!judge_assignments_submission_id_fkey (
        id,
        version,
        kind,
        storage_path,
        original_filename,
        link_url,
        additional_files,
        stage:stages!submissions_stage_id_fkey (
          id, name, scores_locked_at
        ),
        registration:registrations!submissions_registration_id_fkey (
          competition:competitions!registrations_competition_id_fkey (
            id, name
          )
        )
      ),
      scores (
        criterion_id,
        score,
        comment
      )
    `)
    .eq('id', assignmentId)
    .eq('judge_id', user.id)
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal memuat detail penugasan: ${error.message}`);
  }
  if (!assignment) return null;

  const subObj = asObj(assignment.submission);
  const stageObj = asObj(subObj?.stage);
  const regObj = asObj(subObj?.registration);
  const compObj = asObj(regObj?.competition);

  if (!subObj || !compObj) return null;

  const competitionId = String(compObj.id);
  const { data: criteriaRows, error: critError } = await admin
    .from('rubric_criteria')
    .select('id, name, description, max_score, weight, position')
    .eq('competition_id', competitionId)
    .order('position', { ascending: true });

  if (critError) {
    throw new Error(`Gagal memuat rubrik penilaian: ${critError.message}`);
  }

  const existingScores = new Map<string, { score: number; comment: string }>();
  if (Array.isArray(assignment.scores)) {
    for (const s of assignment.scores as Array<{ criterion_id: string; score: number; comment: string | null }>) {
      existingScores.set(s.criterion_id, {
        score: Number(s.score),
        comment: s.comment || '',
      });
    }
  }

  const criteria: JudgeWorkspaceCriterion[] = (criteriaRows ?? []).map((c) => {
    const saved = existingScores.get(String(c.id));
    return {
      id: String(c.id),
      name: String(c.name),
      description: (c.description as string) || null,
      max_score: Number(c.max_score ?? 100),
      weight: Number(c.weight ?? 0),
      position: Number(c.position ?? 1),
      current_score: saved ? saved.score : null,
      current_comment: saved ? saved.comment : '',
    };
  });

  return {
    assignmentId: String(assignment.id),
    anonymousId: `Karya ${String(assignment.id).slice(0, 8).toUpperCase()}`,
    status: (assignment.status as JudgeWorkspaceData['status']) || 'assigned',
    generalComment: String(assignment.general_comment || ''),
    submittedAt: (assignment.submitted_at as string) || null,
    competitionId,
    competitionName: String(compObj.name),
    stageId: String(stageObj?.id || ''),
    stageName: String(stageObj?.name || 'Tahapan'),
    isLocked: Boolean(stageObj?.scores_locked_at),
    version: Number(subObj.version ?? 1),
    kind: (subObj.kind as 'file' | 'link') || 'file',
    hasFile: Boolean(subObj.storage_path),
    originalFilename: (subObj.original_filename as string) || null,
    linkUrl: (subObj.link_url as string) || null,
    participantNotes: extractNotes(subObj.additional_files),
    criteria,
  };
}

export async function getPublishedLeaderboardData(): Promise<PublishedLeaderboardData> {
  await connection();
  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const [compsRes, stagesRes] = await Promise.all([
    admin
      .from('competitions')
      .select('id, name, slug')
      .eq('kind', 'academic')
      .eq('is_published', true)
      .order('name'),
    admin
      .from('stages')
      .select('id, competition_id, name, results_published_at')
      .not('results_published_at', 'is', null)
      .lte('results_published_at', nowIso),
  ]);

  const competitions = (compsRes.data ?? []).map((c) => ({
    id: String(c.id),
    name: String(c.name),
    slug: String(c.slug),
  }));

  const publishedStages = stagesRes.data ?? [];
  if (publishedStages.length === 0) {
    return { entries: [], competitions };
  }

  const stageMap = new Map(
    publishedStages.map((s) => [
      String(s.id),
      {
        name: String(s.name),
        competition_id: String(s.competition_id),
        published_at: String(s.results_published_at),
      },
    ])
  );

  const stageIds = Array.from(stageMap.keys());
  const { data: scoreRows, error: scoreErr } = await admin
    .from('v_final_scores')
    .select('registration_id, stage_id, competition_id, stage_name, final_score')
    .in('stage_id', stageIds)
    .order('final_score', { ascending: false });

  if (scoreErr || !scoreRows || scoreRows.length === 0) {
    return { entries: [], competitions };
  }

  const regIds = [...new Set(scoreRows.map((r) => String(r.registration_id)))];
  const { data: regRows } = await admin
    .from('registrations')
    .select(`
      id,
      user:users!registrations_user_id_fkey ( full_name, institution ),
      team:teams!registrations_team_id_fkey ( name ),
      competition:competitions!registrations_competition_id_fkey ( id, name, slug )
    `)
    .in('id', regIds);

  const regMap = new Map<string, Record<string, unknown>>();
  for (const r of regRows ?? []) {
    regMap.set(String(r.id), r as unknown as Record<string, unknown>);
  }

  // Group and rank per (competition_id, stage_id)
  const grouped = new Map<string, PublishedLeaderboardEntry[]>();
  for (const row of scoreRows) {
    const regId = String(row.registration_id);
    const stageId = String(row.stage_id);
    const stageInfo = stageMap.get(stageId);
    if (!stageInfo) continue;

    const reg = regMap.get(regId);
    const usr = asObj(reg?.user);
    const team = asObj(reg?.team);
    const comp = asObj(reg?.competition);

    const groupKey = `${row.competition_id}:${stageId}`;
    const list = grouped.get(groupKey) ?? [];
    list.push({
      registration_id: regId,
      stage_id: stageId,
      stage_name: String(row.stage_name || stageInfo.name),
      competition_id: String(row.competition_id),
      competition_name: String(comp?.name || 'Kompetisi'),
      competition_slug: String(comp?.slug || ''),
      participant_name: String(team?.name || usr?.full_name || 'Peserta'),
      institution: String(usr?.institution || '-'),
      team_name: (team?.name as string) || null,
      final_score: Number(row.final_score ?? 0),
      rank: 0,
      published_at: stageInfo.published_at,
    });
    grouped.set(groupKey, list);
  }

  const entries: PublishedLeaderboardEntry[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => b.final_score - a.final_score);
    list.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entries.push(entry);
    });
  }

  return { entries, competitions };
}

export async function getMyPublishedResults() {
  await connection();
  const user = await requireUser();
  const admin = createAdminClient();

  const [leaderboard, regsRes, annRes] = await Promise.all([
    getPublishedLeaderboardData(),
    admin.from('registrations').select('id').eq('user_id', user.id),
    admin
      .from('announcements')
      .select('id, title, body, published_at, created_at')
      .not('published_at', 'is', null)
      .order('published_at', { ascending: false })
      .limit(5),
  ]);

  const myRegIds = new Set((regsRes.data ?? []).map((r) => String(r.id)));
  const myResults = leaderboard.entries.filter((e) => myRegIds.has(e.registration_id));

  return {
    myResults,
    announcements: (annRes.data ?? []).map((a) => ({
      id: String(a.id),
      title: String(a.title),
      body: String(a.body),
      published_at: String(a.published_at || a.created_at),
    })),
  };
}
