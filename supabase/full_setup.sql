-- ============================================================
-- SOURCE: supabase/migrations/20261120000001_initial_schema.sql
-- ============================================================
-- ============================================================================
-- Migration 001: Initial Schema (20 Tables, Enums, Constraints, Indexes)
-- Permifest x Deforkafest Platform
-- Matches docs/SCHEMA.md
-- ============================================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enums
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('peserta', 'juri', 'panitia', 'super_admin');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE public.competition_kind AS ENUM ('academic', 'esport');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE public.participation AS ENUM ('individual', 'team');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_status AS ENUM ('awaiting_proof', 'pending_review', 'verified', 'rejected');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE public.assignment_status AS ENUM ('assigned', 'in_progress', 'submitted');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE public.team_role AS ENUM ('captain', 'member', 'reserve');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE public.submission_kind AS ENUM ('file', 'link');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Pengguna dan Akses
-- ----------------------------------------------------------------------------

-- Users (extends auth.users)
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255),
  institution VARCHAR(255),
  phone VARCHAR(20),
  education_level VARCHAR(50), -- 'sma_smk', 'mahasiswa', 'umum'
  avatar_url TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Roles table
CREATE TABLE IF NOT EXISTS public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key public.app_role NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Event dan Lomba
-- ----------------------------------------------------------------------------

-- Events
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  settings JSONB NOT NULL DEFAULT '{
    "leaderboard_mode": "after_release",
    "allow_multiple_competitions": true,
    "panitia_scope": "per_competition",
    "email_announcements": false,
    "role_conflict_policy": "block_assignment"
  }'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Themes
CREATE TABLE IF NOT EXISTS public.themes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  subtheme TEXT,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Competitions
CREATE TABLE IF NOT EXISTS public.competitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  theme_id UUID REFERENCES public.themes(id) ON DELETE SET NULL,
  slug VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  kind public.competition_kind NOT NULL,
  participation public.participation NOT NULL,
  description TEXT,
  fee_idr DECIMAL(12, 2) NOT NULL DEFAULT 0,
  quota INT,
  team_min INT NOT NULL DEFAULT 1,
  team_max INT NOT NULL DEFAULT 1,
  reserve_max INT NOT NULL DEFAULT 0,
  requires_identity BOOLEAN NOT NULL DEFAULT FALSE,
  registration_opens_at TIMESTAMPTZ,
  registration_closes_at TIMESTAMPTZ,
  form_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  submission_config JSONB NOT NULL DEFAULT '{"accepts": ["pdf", "docx"], "max_mb": 15}'::jsonb,
  scoring_config JSONB NOT NULL DEFAULT '{"judges_per_submission": 2, "blind": false, "aggregation": "mean"}'::jsonb,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  payment_qr_path TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_registration_window CHECK (
    registration_opens_at IS NULL OR
    registration_closes_at IS NULL OR
    registration_opens_at < registration_closes_at
  )
);

-- User Roles (scoped by competition, NULL = global)
CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  competition_id UUID REFERENCES public.competitions(id) ON DELETE CASCADE,
  granted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, role_id, competition_id)
);

-- Identity Verifications
CREATE TABLE IF NOT EXISTS public.identity_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  document_type VARCHAR(50) NOT NULL, -- 'ktm', 'kartu_pelajar', etc.
  storage_path TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending', 'verified', 'rejected'
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Stages (penyisihan, final)
CREATE TABLE IF NOT EXISTS public.stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  key VARCHAR(50) NOT NULL, -- 'penyisihan', 'final'
  name VARCHAR(255) NOT NULL,
  position INT NOT NULL DEFAULT 1,
  starts_at TIMESTAMPTZ,
  submission_deadline TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  scores_locked_at TIMESTAMPTZ,
  scores_locked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  results_published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(competition_id, position)
);

-- ----------------------------------------------------------------------------
-- 3. Pendaftaran dan Pembayaran
-- ----------------------------------------------------------------------------

-- Teams
CREATE TABLE IF NOT EXISTS public.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  captain_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  invite_code VARCHAR(32) NOT NULL UNIQUE,
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(competition_id, name)
);

-- Team Members
CREATE TABLE IF NOT EXISTS public.team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role public.team_role NOT NULL DEFAULT 'member',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(team_id, user_id)
);

-- Registrations
CREATE TABLE IF NOT EXISTS public.registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  form_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'draft', -- 'draft', 'registered', 'cancelled', 'disqualified'
  current_stage_id UUID REFERENCES public.stages(id) ON DELETE SET NULL,
  advanced BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, competition_id)
);

-- Payments
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL REFERENCES public.registrations(id) ON DELETE CASCADE UNIQUE,
  amount_idr DECIMAL(12, 2) NOT NULL DEFAULT 0,
  status public.payment_status NOT NULL DEFAULT 'awaiting_proof',
  proof_path TEXT,
  proof_uploaded_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  reject_reason TEXT,
  attempt INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. Karya dan Penilaian
-- ----------------------------------------------------------------------------

-- Submissions
CREATE TABLE IF NOT EXISTS public.submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL REFERENCES public.registrations(id) ON DELETE CASCADE,
  stage_id UUID NOT NULL REFERENCES public.stages(id) ON DELETE CASCADE,
  version INT NOT NULL DEFAULT 1,
  is_latest BOOLEAN NOT NULL DEFAULT TRUE,
  kind public.submission_kind NOT NULL DEFAULT 'file',
  storage_path TEXT,
  original_filename VARCHAR(255),
  mime VARCHAR(100),
  size_bytes BIGINT,
  link_url TEXT,
  additional_files JSONB NOT NULL DEFAULT '[]'::jsonb,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(registration_id, stage_id, version)
);

-- Rubric Criteria
CREATE TABLE IF NOT EXISTS public.rubric_criteria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES public.stages(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  max_score NUMERIC(5, 2) NOT NULL DEFAULT 100,
  weight NUMERIC(5, 2) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Judge Assignments
CREATE TABLE IF NOT EXISTS public.judge_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  judge_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status public.assignment_status NOT NULL DEFAULT 'assigned',
  general_comment TEXT,
  assigned_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(submission_id, judge_id)
);

-- Scores
CREATE TABLE IF NOT EXISTS public.scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES public.judge_assignments(id) ON DELETE CASCADE,
  criterion_id UUID NOT NULL REFERENCES public.rubric_criteria(id) ON DELETE CASCADE,
  score NUMERIC(5, 2) NOT NULL,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(assignment_id, criterion_id),
  CONSTRAINT chk_score_non_negative CHECK (score >= 0)
);

-- Score Changes (Audit trail - Append-only)
CREATE TABLE IF NOT EXISTS public.score_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  score_id UUID NOT NULL REFERENCES public.scores(id) ON DELETE CASCADE,
  old_score NUMERIC(5, 2) NOT NULL,
  new_score NUMERIC(5, 2) NOT NULL,
  old_comment TEXT,
  new_comment TEXT,
  reason TEXT NOT NULL,
  changed_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_reason_length CHECK (char_length(trim(reason)) >= 10)
);

-- Match Results (PES & ML e-sports)
CREATE TABLE IF NOT EXISTS public.match_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES public.stages(id) ON DELETE SET NULL,
  registration_id UUID REFERENCES public.registrations(id) ON DELETE SET NULL,
  placement INT NOT NULL,
  note TEXT,
  entered_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(competition_id, stage_id, placement)
);

-- ----------------------------------------------------------------------------
-- 5. Publikasi dan Audit
-- ----------------------------------------------------------------------------

-- Announcements
CREATE TABLE IF NOT EXISTS public.announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  competition_id UUID REFERENCES public.competitions(id) ON DELETE SET NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  author_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audit Logs (Append-only)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  actor_role VARCHAR(50),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(50),
  entity_id UUID,
  competition_id UUID REFERENCES public.competitions(id) ON DELETE SET NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Revoke update and delete on append-only tables
REVOKE UPDATE, DELETE ON public.audit_logs FROM PUBLIC, authenticated, anon;
REVOKE UPDATE, DELETE ON public.score_changes FROM PUBLIC, authenticated, anon;

-- ----------------------------------------------------------------------------
-- 6. Indexes
-- ----------------------------------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_latest
  ON public.submissions(registration_id, stage_id) WHERE is_latest = TRUE;

CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON public.user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_comp ON public.user_roles(competition_id);

CREATE INDEX IF NOT EXISTS idx_competitions_event ON public.competitions(event_id);
CREATE INDEX IF NOT EXISTS idx_competitions_slug ON public.competitions(slug);
CREATE INDEX IF NOT EXISTS idx_stages_competition ON public.stages(competition_id);

CREATE INDEX IF NOT EXISTS idx_teams_competition ON public.teams(competition_id);
CREATE INDEX IF NOT EXISTS idx_team_members_team ON public.team_members(team_id);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON public.team_members(user_id);

CREATE INDEX IF NOT EXISTS idx_registrations_user ON public.registrations(user_id);
CREATE INDEX IF NOT EXISTS idx_registrations_comp_status ON public.registrations(competition_id, status);

CREATE INDEX IF NOT EXISTS idx_payments_registration ON public.payments(registration_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments(status);

CREATE INDEX IF NOT EXISTS idx_submissions_reg_stage ON public.submissions(registration_id, stage_id);

CREATE INDEX IF NOT EXISTS idx_rubric_comp_stage ON public.rubric_criteria(competition_id, stage_id);

CREATE INDEX IF NOT EXISTS idx_judge_assignments_judge_status ON public.judge_assignments(judge_id, status);
CREATE INDEX IF NOT EXISTS idx_judge_assignments_sub ON public.judge_assignments(submission_id);

CREATE INDEX IF NOT EXISTS idx_scores_assignment ON public.scores(assignment_id);
CREATE INDEX IF NOT EXISTS idx_scores_criterion ON public.scores(criterion_id);

CREATE INDEX IF NOT EXISTS idx_match_results_comp ON public.match_results(competition_id);

CREATE INDEX IF NOT EXISTS idx_announcements_published ON public.announcements(published_at) WHERE published_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_announcements_comp ON public.announcements(competition_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs(actor_id);


-- ============================================================
-- SOURCE: supabase/migrations/20261120000002_functions_and_triggers.sql
-- ============================================================
-- ============================================================================
-- Migration 002: Functions, Triggers, and Views
-- Permifest x Deforkafest Platform
-- Matches docs/SCHEMA.md Section 3
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper Function: Check User Role with Scope
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.has_role(_role public.app_role, _competition uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = (SELECT auth.uid())
      AND r.key = _role
      AND (
        ur.competition_id IS NULL OR
        _competition IS NULL OR
        ur.competition_id = _competition
      )
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. Trigger: Auto Create User & Assign 'peserta' Role on Signup
-- Registrasi publik SELALU menghasilkan peserta; abaikan metadata klien
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.users(id, full_name, email)
  VALUES (
    new.id,
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    new.email
  )
  ON CONFLICT (id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      email = EXCLUDED.email;

  -- Default role: peserta
  INSERT INTO public.user_roles(user_id, role_id)
  SELECT new.id, r.id
  FROM public.roles r
  WHERE r.key = 'peserta'
  ON CONFLICT (user_id, role_id, competition_id) DO NOTHING;

  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 3. Trigger: Guard Locked Scores
-- Blokir perubahan nilai setelah tahap dikunci, kecuali mode darurat aktif
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.guard_locked_scores()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.judge_assignments ja
    JOIN public.submissions s ON s.id = ja.submission_id
    JOIN public.stages st ON st.id = s.stage_id
    WHERE ja.id = COALESCE(new.assignment_id, old.assignment_id)
      AND st.scores_locked_at IS NOT NULL
  )
  AND COALESCE(current_setting('app.break_glass', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'scores_locked: Nilai pada tahap ini telah dikunci dan tidak dapat diubah lagi';
  END IF;

  RETURN COALESCE(new, old);
END;
$$;

DROP TRIGGER IF EXISTS scores_guard ON public.scores;
CREATE TRIGGER scores_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.scores
  FOR EACH ROW EXECUTE FUNCTION public.guard_locked_scores();

-- ----------------------------------------------------------------------------
-- 4. Function: Admin Emergency Score Override
-- Koreksi darurat oleh super admin: alasan wajib (min 10 karakter), catat ke score_changes & audit_logs
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_override_score(
  _score uuid,
  _new numeric,
  _comment text,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.scores;
  c_id uuid;
BEGIN
  -- Pastikan hanya super_admin
  IF NOT public.has_role('super_admin') THEN
    RAISE EXCEPTION 'forbidden: Hanya super admin yang diizinkan melakukan koreksi darurat';
  END IF;

  -- Alasan wajib minimal 10 karakter
  IF length(trim(COALESCE(_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'reason_required: Alasan perubahan nilai wajib diisi minimal 10 karakter';
  END IF;

  -- Kunci baris skor untuk update
  SELECT sc.*, ja.submission_id INTO s
  FROM public.scores sc
  JOIN public.judge_assignments ja ON ja.id = sc.assignment_id
  WHERE sc.id = _score
  FOR UPDATE;

  IF s.id IS NULL THEN
    RAISE EXCEPTION 'not_found: Data nilai tidak ditemukan';
  END IF;

  -- Ambil competition_id terkait untuk audit
  SELECT r.competition_id INTO c_id
  FROM public.submissions sub
  JOIN public.registrations r ON r.id = sub.registration_id
  WHERE sub.id = s.submission_id;

  -- Catat riwayat perubahan ke score_changes
  INSERT INTO public.score_changes(score_id, old_score, new_score, old_comment, new_comment, reason, changed_by)
  VALUES (s.id, s.score, _new, s.comment, _comment, _reason, (SELECT auth.uid()));

  -- Nyalakan break glass sementara dalam transaksi ini
  PERFORM set_config('app.break_glass', 'on', true);

  -- Perbarui nilai
  UPDATE public.scores
  SET score = _new,
      comment = _comment,
      updated_at = NOW()
  WHERE id = _score;

  -- Catat ke audit_logs
  INSERT INTO public.audit_logs(actor_id, actor_role, action, entity_type, entity_id, competition_id, payload)
  VALUES (
    (SELECT auth.uid()),
    'super_admin',
    'scores.override',
    'score',
    _score,
    c_id,
    jsonb_build_object('reason', _reason, 'old_score', s.score, 'new_score', _new, 'old_comment', s.comment, 'new_comment', _comment)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Helper Functions: Registration Window & Quota Check
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.registration_window_open(_competition_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.competitions c
    WHERE c.id = _competition_id
      AND c.is_published = TRUE
      AND (c.registration_opens_at IS NULL OR c.registration_opens_at <= NOW())
      AND (c.registration_closes_at IS NULL OR c.registration_closes_at >= NOW())
  );
$$;

CREATE OR REPLACE FUNCTION public.competition_has_quota(_competition_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    c.quota IS NULL OR
    (SELECT count(*) FROM public.registrations r WHERE r.competition_id = _competition_id AND r.status <> 'cancelled') < c.quota
  )
  FROM public.competitions c
  WHERE c.id = _competition_id;
$$;

-- ----------------------------------------------------------------------------
-- 6. View: Final Scores (v_final_scores)
-- Hanya menampilkan agregasi skor jika tahap telah dikunci (scores_locked_at IS NOT NULL)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_final_scores AS
SELECT
  s.registration_id,
  s.stage_id,
  r.competition_id,
  st.name AS stage_name,
  st.scores_locked_at,
  COUNT(DISTINCT ja.id) AS judges_count,
  ROUND(
    AVG(
      subquery.total_weighted_score
    )::numeric, 2
  ) AS final_score
FROM public.submissions s
JOIN public.stages st ON st.id = s.stage_id
JOIN public.registrations r ON r.id = s.registration_id
JOIN public.judge_assignments ja ON ja.submission_id = s.id AND ja.status = 'submitted'
JOIN (
  SELECT
    sc.assignment_id,
    SUM((sc.score / NULLIF(rc.max_score, 0)) * rc.weight) AS total_weighted_score
  FROM public.scores sc
  JOIN public.rubric_criteria rc ON rc.id = sc.criterion_id
  GROUP BY sc.assignment_id
) subquery ON subquery.assignment_id = ja.id
WHERE s.is_latest = TRUE
  AND st.scores_locked_at IS NOT NULL
GROUP BY s.registration_id, s.stage_id, r.competition_id, st.name, st.scores_locked_at;


-- ============================================================
-- SOURCE: supabase/migrations/20261120000003_row_level_security.sql
-- ============================================================
-- ============================================================================
-- Migration 003: Row Level Security (RLS) on all 20 tables
-- Permifest x Deforkafest Platform
-- Matches docs/SCHEMA.md Section 4
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Enable RLS on ALL tables
-- ----------------------------------------------------------------------------

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.themes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rubric_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.judge_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.score_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 2. USERS
-- ----------------------------------------------------------------------------

CREATE POLICY "users_read_own" ON public.users
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

CREATE POLICY "users_update_own" ON public.users
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY "users_panitia_read" ON public.users
  FOR SELECT TO authenticated
  USING (
    public.has_role('panitia') AND
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.user_id = public.users.id
        AND public.has_role('panitia', r.competition_id)
    )
  );

CREATE POLICY "users_super_admin_all" ON public.users
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 3. ROLES & USER_ROLES
-- ----------------------------------------------------------------------------

CREATE POLICY "roles_read_all" ON public.roles
  FOR SELECT TO authenticated, anon
  USING (true);

CREATE POLICY "roles_super_admin_all" ON public.roles
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

CREATE POLICY "user_roles_read_own" ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "user_roles_panitia_read" ON public.user_roles
  FOR SELECT TO authenticated
  USING (public.has_role('panitia'));

CREATE POLICY "user_roles_super_admin_all" ON public.user_roles
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 4. IDENTITY VERIFICATIONS
-- ----------------------------------------------------------------------------

CREATE POLICY "identity_read_own" ON public.identity_verifications
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "identity_insert_own" ON public.identity_verifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "identity_panitia_read" ON public.identity_verifications
  FOR SELECT TO authenticated
  USING (public.has_role('panitia'));

CREATE POLICY "identity_panitia_update" ON public.identity_verifications
  FOR UPDATE TO authenticated
  USING (public.has_role('panitia'))
  WITH CHECK (public.has_role('panitia'));

CREATE POLICY "identity_super_admin_all" ON public.identity_verifications
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 5. EVENTS, THEMES, COMPETITIONS, STAGES
-- ----------------------------------------------------------------------------

-- Events
CREATE POLICY "events_read_all" ON public.events
  FOR SELECT TO authenticated, anon
  USING (true);

CREATE POLICY "events_super_admin_all" ON public.events
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Themes
CREATE POLICY "themes_read_all" ON public.themes
  FOR SELECT TO authenticated, anon
  USING (true);

CREATE POLICY "themes_super_admin_all" ON public.themes
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Competitions
CREATE POLICY "competitions_read_published" ON public.competitions
  FOR SELECT TO authenticated, anon
  USING (is_published = TRUE);

CREATE POLICY "competitions_panitia_read" ON public.competitions
  FOR SELECT TO authenticated
  USING (public.has_role('panitia', id));

CREATE POLICY "competitions_panitia_update" ON public.competitions
  FOR UPDATE TO authenticated
  USING (public.has_role('panitia', id))
  WITH CHECK (public.has_role('panitia', id));

CREATE POLICY "competitions_super_admin_all" ON public.competitions
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Stages
CREATE POLICY "stages_read_all" ON public.stages
  FOR SELECT TO authenticated, anon
  USING (
    EXISTS (
      SELECT 1 FROM public.competitions c
      WHERE c.id = competition_id AND (c.is_published = TRUE OR public.has_role('panitia', c.id) OR public.has_role('super_admin'))
    )
  );

CREATE POLICY "stages_panitia_update" ON public.stages
  FOR UPDATE TO authenticated
  USING (public.has_role('panitia', competition_id))
  WITH CHECK (public.has_role('panitia', competition_id));

CREATE POLICY "stages_super_admin_all" ON public.stages
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 6. TEAMS & TEAM MEMBERS
-- ----------------------------------------------------------------------------

CREATE POLICY "teams_read_own" ON public.teams
  FOR SELECT TO authenticated
  USING (
    captain_id = (SELECT auth.uid()) OR
    EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = id AND tm.user_id = (SELECT auth.uid())) OR
    public.has_role('panitia', competition_id) OR
    public.has_role('super_admin')
  );

CREATE POLICY "teams_insert_captain" ON public.teams
  FOR INSERT TO authenticated
  WITH CHECK (captain_id = (SELECT auth.uid()));

CREATE POLICY "teams_update_captain" ON public.teams
  FOR UPDATE TO authenticated
  USING (captain_id = (SELECT auth.uid()) AND locked_at IS NULL)
  WITH CHECK (captain_id = (SELECT auth.uid()));

CREATE POLICY "teams_super_admin_all" ON public.teams
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Team Members
CREATE POLICY "team_members_read_own" ON public.team_members
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid()) OR
    EXISTS (SELECT 1 FROM public.teams t WHERE t.id = team_id AND (
      t.captain_id = (SELECT auth.uid()) OR
      EXISTS (SELECT 1 FROM public.team_members tm2 WHERE tm2.team_id = t.id AND tm2.user_id = (SELECT auth.uid())) OR
      public.has_role('panitia', t.competition_id) OR
      public.has_role('super_admin')
    ))
  );

CREATE POLICY "team_members_captain_insert" ON public.team_members
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = team_id AND t.captain_id = (SELECT auth.uid()) AND t.locked_at IS NULL
    )
  );

CREATE POLICY "team_members_captain_delete" ON public.team_members
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = team_id AND t.captain_id = (SELECT auth.uid()) AND t.locked_at IS NULL
    )
  );

CREATE POLICY "team_members_super_admin_all" ON public.team_members
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 7. REGISTRATIONS & PAYMENTS
-- ----------------------------------------------------------------------------

-- Registrations
CREATE POLICY "registrations_read_own" ON public.registrations
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid()) OR
    EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = public.registrations.team_id AND tm.user_id = (SELECT auth.uid())
    ) OR
    public.has_role('panitia', competition_id) OR
    public.has_role('super_admin')
  );

CREATE POLICY "registrations_insert_own" ON public.registrations
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid()) AND
    public.registration_window_open(competition_id)
  );

CREATE POLICY "registrations_update_own" ON public.registrations
  FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid()) AND
    status = 'draft' AND
    public.registration_window_open(competition_id)
  )
  WITH CHECK (
    user_id = (SELECT auth.uid()) AND
    public.registration_window_open(competition_id)
  );

CREATE POLICY "registrations_panitia_update" ON public.registrations
  FOR UPDATE TO authenticated
  USING (public.has_role('panitia', competition_id))
  WITH CHECK (public.has_role('panitia', competition_id));

CREATE POLICY "registrations_super_admin_all" ON public.registrations
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Payments
CREATE POLICY "payments_owner_read" ON public.payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND (
        r.user_id = (SELECT auth.uid()) OR
        EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = r.team_id AND tm.user_id = (SELECT auth.uid()))
      )
    ) OR
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND public.has_role('panitia', r.competition_id)
    ) OR
    public.has_role('super_admin')
  );

CREATE POLICY "payments_owner_insert" ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND r.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "payments_owner_update" ON public.payments
  FOR UPDATE TO authenticated
  USING (
    status IN ('awaiting_proof', 'rejected') AND
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND r.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND r.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "payments_panitia_update" ON public.payments
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND public.has_role('panitia', r.competition_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND public.has_role('panitia', r.competition_id)
    )
  );

CREATE POLICY "payments_super_admin_all" ON public.payments
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 8. SUBMISSIONS
-- ----------------------------------------------------------------------------

CREATE POLICY "submissions_read_access" ON public.submissions
  FOR SELECT TO authenticated
  USING (
    -- Peserta pemilik
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND (
        r.user_id = (SELECT auth.uid()) OR
        EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = r.team_id AND tm.user_id = (SELECT auth.uid()))
      )
    ) OR
    -- Juri yang ditugaskan
    EXISTS (
      SELECT 1 FROM public.judge_assignments ja
      WHERE ja.submission_id = public.submissions.id AND ja.judge_id = (SELECT auth.uid())
    ) OR
    -- Panitia lomba terkait
    EXISTS (
      SELECT 1 FROM public.registrations r
      WHERE r.id = registration_id AND public.has_role('panitia', r.competition_id)
    ) OR
    -- Super admin
    public.has_role('super_admin')
  );

CREATE POLICY "submissions_insert_owner" ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.registrations r
      JOIN public.stages st ON st.id = stage_id
      WHERE r.id = registration_id
        AND r.user_id = (SELECT auth.uid())
        AND (st.submission_deadline IS NULL OR st.submission_deadline >= NOW())
    )
  );

CREATE POLICY "submissions_super_admin_all" ON public.submissions
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 9. RUBRIC CRITERIA
-- ----------------------------------------------------------------------------

CREATE POLICY "rubric_read_access" ON public.rubric_criteria
  FOR SELECT TO authenticated
  USING (
    public.has_role('juri', competition_id) OR
    public.has_role('panitia', competition_id) OR
    public.has_role('super_admin')
  );

CREATE POLICY "rubric_panitia_all" ON public.rubric_criteria
  FOR ALL TO authenticated
  USING (public.has_role('panitia', competition_id))
  WITH CHECK (public.has_role('panitia', competition_id));

CREATE POLICY "rubric_super_admin_all" ON public.rubric_criteria
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 10. JUDGE ASSIGNMENTS & SCORES
-- Peserta TIDAK PERNAH memiliki akses baca/tulis ke scores
-- ----------------------------------------------------------------------------

-- Judge Assignments
CREATE POLICY "judge_assignments_juri_read" ON public.judge_assignments
  FOR SELECT TO authenticated
  USING (judge_id = (SELECT auth.uid()));

CREATE POLICY "judge_assignments_juri_update" ON public.judge_assignments
  FOR UPDATE TO authenticated
  USING (judge_id = (SELECT auth.uid()))
  WITH CHECK (judge_id = (SELECT auth.uid()));

CREATE POLICY "judge_assignments_panitia_all" ON public.judge_assignments
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.submissions sub
      JOIN public.registrations r ON r.id = sub.registration_id
      WHERE sub.id = submission_id AND public.has_role('panitia', r.competition_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.submissions sub
      JOIN public.registrations r ON r.id = sub.registration_id
      WHERE sub.id = submission_id AND public.has_role('panitia', r.competition_id)
    )
  );

CREATE POLICY "judge_assignments_super_admin_all" ON public.judge_assignments
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Scores
CREATE POLICY "scores_juri_read" ON public.scores
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.judge_assignments ja
      WHERE ja.id = assignment_id AND ja.judge_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "scores_juri_insert" ON public.scores
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.judge_assignments ja
      JOIN public.submissions s ON s.id = ja.submission_id
      JOIN public.stages st ON st.id = s.stage_id
      WHERE ja.id = assignment_id
        AND ja.judge_id = (SELECT auth.uid())
        AND st.scores_locked_at IS NULL
    )
  );

CREATE POLICY "scores_juri_update" ON public.scores
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.judge_assignments ja
      JOIN public.submissions s ON s.id = ja.submission_id
      JOIN public.stages st ON st.id = s.stage_id
      WHERE ja.id = assignment_id
        AND ja.judge_id = (SELECT auth.uid())
        AND st.scores_locked_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.judge_assignments ja
      JOIN public.submissions s ON s.id = ja.submission_id
      JOIN public.stages st ON st.id = s.stage_id
      WHERE ja.id = assignment_id
        AND ja.judge_id = (SELECT auth.uid())
        AND st.scores_locked_at IS NULL
    )
  );

CREATE POLICY "scores_panitia_read" ON public.scores
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.judge_assignments ja
      JOIN public.submissions s ON s.id = ja.submission_id
      JOIN public.registrations r ON r.id = s.registration_id
      WHERE ja.id = assignment_id AND public.has_role('panitia', r.competition_id)
    )
  );

CREATE POLICY "scores_super_admin_all" ON public.scores
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- Score Changes (Read only for panitia and super_admin; insert via security definer function)
CREATE POLICY "score_changes_panitia_read" ON public.score_changes
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.scores sc
      JOIN public.judge_assignments ja ON ja.id = sc.assignment_id
      JOIN public.submissions s ON s.id = ja.submission_id
      JOIN public.registrations r ON r.id = s.registration_id
      WHERE sc.id = score_id AND public.has_role('panitia', r.competition_id)
    ) OR public.has_role('super_admin')
  );

-- ----------------------------------------------------------------------------
-- 11. MATCH RESULTS (Esports)
-- ----------------------------------------------------------------------------

CREATE POLICY "match_results_public_read" ON public.match_results
  FOR SELECT TO authenticated, anon
  USING (
    EXISTS (
      SELECT 1 FROM public.stages st
      WHERE st.id = stage_id AND st.results_published_at IS NOT NULL AND st.results_published_at <= NOW()
    ) OR public.has_role('panitia', competition_id) OR public.has_role('super_admin')
  );

CREATE POLICY "match_results_panitia_all" ON public.match_results
  FOR ALL TO authenticated
  USING (public.has_role('panitia', competition_id))
  WITH CHECK (public.has_role('panitia', competition_id));

CREATE POLICY "match_results_super_admin_all" ON public.match_results
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 12. ANNOUNCEMENTS
-- ----------------------------------------------------------------------------

CREATE POLICY "announcements_read_published" ON public.announcements
  FOR SELECT TO authenticated, anon
  USING (
    (published_at IS NOT NULL AND published_at <= NOW()) OR
    (competition_id IS NOT NULL AND public.has_role('panitia', competition_id)) OR
    public.has_role('super_admin')
  );

CREATE POLICY "announcements_panitia_all" ON public.announcements
  FOR ALL TO authenticated
  USING (competition_id IS NOT NULL AND public.has_role('panitia', competition_id))
  WITH CHECK (competition_id IS NOT NULL AND public.has_role('panitia', competition_id));

CREATE POLICY "announcements_super_admin_all" ON public.announcements
  FOR ALL TO authenticated
  USING (public.has_role('super_admin'))
  WITH CHECK (public.has_role('super_admin'));

-- ----------------------------------------------------------------------------
-- 13. AUDIT LOGS
-- ----------------------------------------------------------------------------

CREATE POLICY "audit_logs_panitia_read" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    competition_id IS NOT NULL AND public.has_role('panitia', competition_id)
  );

CREATE POLICY "audit_logs_super_admin_read" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_role('super_admin'));

CREATE POLICY "audit_logs_insert" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (actor_id = (SELECT auth.uid()) OR public.has_role('super_admin'));


-- ============================================================
-- SOURCE: supabase/migrations/20261120000004_storage_buckets.sql
-- ============================================================
-- ============================================================================
-- Migration 004: Storage Buckets & Policies
-- Permifest x Deforkafest Platform
-- Matches docs/SCHEMA.md Section 5
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Create Buckets
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('payment-proofs', 'payment-proofs', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('submissions', 'submissions', false, 26214400, ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword', 'application/zip']),
  ('identity-docs', 'identity-docs', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('public-assets', 'public-assets', true, 10485760, NULL)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- 2. Storage Policies for 'payment-proofs'
-- Path convention: {user_id}/{registration_id}/{uuid}.{ext}
-- ----------------------------------------------------------------------------

CREATE POLICY "payment_proofs_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'payment-proofs' AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text OR
      EXISTS (
        SELECT 1 FROM public.registrations r
        WHERE r.id::text = (storage.foldername(name))[2]
          AND public.has_role('panitia', r.competition_id)
      ) OR
      public.has_role('super_admin')
    )
  );

CREATE POLICY "payment_proofs_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'payment-proofs' AND
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- ----------------------------------------------------------------------------
-- 3. Storage Policies for 'submissions'
-- Path convention: {competition_id}/{registration_id}/{stage_id}/{uuid}.{ext}
-- ----------------------------------------------------------------------------

CREATE POLICY "submissions_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'submissions' AND (
      -- Peserta pemilik (registrasi milik user)
      EXISTS (
        SELECT 1 FROM public.registrations r
        WHERE r.id::text = (storage.foldername(name))[2]
          AND (
            r.user_id = (SELECT auth.uid()) OR
            EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = r.team_id AND tm.user_id = (SELECT auth.uid()))
          )
      ) OR
      -- Juri yang ditugaskan ke submission dengan path ini
      EXISTS (
        SELECT 1 FROM public.submissions sub
        JOIN public.judge_assignments ja ON ja.submission_id = sub.id
        WHERE sub.storage_path = name AND ja.judge_id = (SELECT auth.uid())
      ) OR
      -- Panitia lomba terkait
      public.has_role('panitia', ((storage.foldername(name))[1])::uuid) OR
      -- Super admin
      public.has_role('super_admin')
    )
  );

CREATE POLICY "submissions_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'submissions' AND
    EXISTS (
      SELECT 1 FROM public.registrations r
      JOIN public.stages st ON st.id::text = (storage.foldername(name))[3]
      WHERE r.id::text = (storage.foldername(name))[2]
        AND r.user_id = (SELECT auth.uid())
        AND (st.submission_deadline IS NULL OR st.submission_deadline >= NOW())
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Storage Policies for 'identity-docs'
-- Path convention: {user_id}/{uuid}.{ext}
-- ----------------------------------------------------------------------------

CREATE POLICY "identity_docs_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'identity-docs' AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text OR
      public.has_role('panitia') OR
      public.has_role('super_admin')
    )
  );

CREATE POLICY "identity_docs_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'identity-docs' AND
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- ----------------------------------------------------------------------------
-- 5. Storage Policies for 'public-assets'
-- ----------------------------------------------------------------------------

CREATE POLICY "public_assets_read" ON storage.objects
  FOR SELECT TO public, authenticated, anon
  USING (bucket_id = 'public-assets');

CREATE POLICY "public_assets_admin_all" ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'public-assets' AND public.has_role('super_admin'))
  WITH CHECK (bucket_id = 'public-assets' AND public.has_role('super_admin'));


-- ============================================================
-- SOURCE: supabase/migrations/20261120000005_grant_permissions.sql
-- ============================================================
-- ============================================================================
-- Migration 005: Grant Base Privileges to Supabase Roles
-- Permifest x Deforkafest Platform
-- Memberikan hak akses tabel dasar ke role Supabase agar RLS dapat bekerja
-- ============================================================================

GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;


-- ============================================================
-- SOURCE: supabase/migrations/20261120000006_auth_profile_metadata.sql
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.users(id, full_name, email, institution, phone)
  VALUES (
    new.id,
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    new.email,
    NULLIF(new.raw_user_meta_data->>'institution', ''),
    NULLIF(new.raw_user_meta_data->>'phone', '')
  )
  ON CONFLICT (id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      email = EXCLUDED.email,
      institution = COALESCE(EXCLUDED.institution, public.users.institution),
      phone = COALESCE(EXCLUDED.phone, public.users.phone);

  INSERT INTO public.user_roles(user_id, role_id)
  SELECT new.id, r.id
  FROM public.roles r
  WHERE r.key = 'peserta'
  ON CONFLICT (user_id, role_id, competition_id) DO NOTHING;

  RETURN new;
END;
$$;


-- ============================================================
-- SOURCE: supabase/migrations/20261124000001_fix_team_members_rls_recursion.sql
-- ============================================================
-- Migration: 20261124000001_fix_team_members_rls_recursion.sql
-- Description: Fix infinite recursion detected in policy for relation "team_members"
-- Uses a SECURITY DEFINER helper to check team membership without recursive RLS evaluation.

-- 1. Helper function to check team membership safely
CREATE OR REPLACE FUNCTION public.is_team_member(_team_id uuid, _user_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_members
    WHERE team_id = _team_id AND user_id = _user_id
  );
$$;

-- 2. Drop and recreate teams_read_own policy
DROP POLICY IF EXISTS "teams_read_own" ON public.teams;
CREATE POLICY "teams_read_own" ON public.teams
  FOR SELECT TO authenticated
  USING (
    captain_id = (SELECT auth.uid()) OR
    public.is_team_member(id, (SELECT auth.uid())) OR
    public.has_role('panitia', competition_id) OR
    public.has_role('super_admin')
  );

-- 3. Drop and recreate team_members_read_own policy
DROP POLICY IF EXISTS "team_members_read_own" ON public.team_members;
CREATE POLICY "team_members_read_own" ON public.team_members
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid()) OR
    public.is_team_member(team_id, (SELECT auth.uid())) OR
    EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = team_id AND (
        t.captain_id = (SELECT auth.uid()) OR
        public.has_role('panitia', t.competition_id) OR
        public.has_role('super_admin')
      )
    )
  );

-- 4. Fix registrations_read_own policy to use the helper function as well
DROP POLICY IF EXISTS "registrations_read_own" ON public.registrations;
CREATE POLICY "registrations_read_own" ON public.registrations
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid()) OR
    (team_id IS NOT NULL AND public.is_team_member(team_id, (SELECT auth.uid()))) OR
    public.has_role('panitia', competition_id) OR
    public.has_role('super_admin')
  );


-- ============================================================
-- SOURCE: supabase/migrations/20261124000002_participant_identity_scope.sql
-- ============================================================
CREATE UNIQUE INDEX identity_verifications_one_ktm_per_user
  ON public.identity_verifications (user_id)
  WHERE document_type = 'ktm';

DROP POLICY IF EXISTS "identity_insert_own" ON public.identity_verifications;
DROP POLICY IF EXISTS "identity_panitia_read" ON public.identity_verifications;
DROP POLICY IF EXISTS "identity_panitia_update" ON public.identity_verifications;

CREATE POLICY "identity_panitia_read_scoped" ON public.identity_verifications
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.registrations r
      WHERE r.user_id = identity_verifications.user_id
        AND public.has_role('panitia', r.competition_id)
    )
  );

DROP POLICY IF EXISTS "identity_docs_read" ON storage.objects;
CREATE POLICY "identity_docs_read_scoped" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'identity-docs' AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text OR
      public.has_role('super_admin') OR
      EXISTS (
        SELECT 1
        FROM public.registrations r
        WHERE r.user_id::text = (storage.foldername(name))[1]
          AND public.has_role('panitia', r.competition_id)
      )
    )
  );

DROP POLICY IF EXISTS "identity_docs_insert" ON storage.objects;
CREATE POLICY "identity_docs_insert_student" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'identity-docs' AND
    (storage.foldername(name))[1] = (SELECT auth.uid())::text AND
    public.has_role('peserta') AND
    EXISTS (
      SELECT 1
      FROM public.users u
      WHERE u.id = (SELECT auth.uid())
        AND u.education_level = 'mahasiswa'
    )
  );


-- ============================================================
-- SOURCE: supabase/seed.sql
-- ============================================================
-- ============================================================================
-- Seed Data: Permifest x Deforkafest Platform
-- Matches docs/SCHEMA.md Section 7 & docs/DECISIONS.md (Placeholder configs)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Default Roles
-- ----------------------------------------------------------------------------

INSERT INTO public.roles (key, label, description)
VALUES
  ('peserta', 'Peserta', 'Peserta lomba - pelajar SMA/SMK hingga mahasiswa'),
  ('juri', 'Juri', 'Juri penilai karya lomba akademik'),
  ('panitia', 'Panitia', 'Panitia pengelola operasional lomba'),
  ('super_admin', 'Super Admin', 'Administrator platform dengan akses penuh')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description;

-- ----------------------------------------------------------------------------
-- 2. Event & Theme
-- ----------------------------------------------------------------------------

INSERT INTO public.events (id, slug, name, starts_at, ends_at, settings)
VALUES (
  '11111111-1111-1111-1111-111111111111',
  'permifest-deforkafest-2026',
  'Permifest x Deforkafest',
  '2026-11-01 00:00:00+00',
  '2026-12-31 23:59:59+00',
  '{
    "leaderboard_mode": "after_release",
    "allow_multiple_competitions": true,
    "panitia_scope": "per_competition",
    "email_announcements": false,
    "role_conflict_policy": "block_assignment"
  }'::jsonb
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  settings = EXCLUDED.settings;

INSERT INTO public.themes (id, event_id, name, subtheme, description)
VALUES (
  '22222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'Cybersecurity',
  'Securing the Digital Frontier: Innovation & Resilience',
  'Tema sentral kompetisi teknologi Permifest x Deforkafest 2026'
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  subtheme = EXCLUDED.subtheme;

-- ----------------------------------------------------------------------------
-- 3. Five Competitions (with Placeholder Markers in config)
-- ----------------------------------------------------------------------------

-- 1. Esai (Akademik, Individu / Tim maks 2)
INSERT INTO public.competitions (
  id, event_id, theme_id, slug, name, kind, participation,
  description, fee_idr, quota, team_min, team_max, reserve_max,
  requires_identity, registration_opens_at, registration_closes_at,
  form_fields, submission_config, scoring_config, is_published
)
VALUES (
  'c1111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  'esai',
  'Kompetisi Esai Nasional',
  'academic',
  'team',
  'Kompetisi esai bertema inovasi dan ketahanan keamanan siber.',
  25000.00, -- [PLACEHOLDER]
  100,
  1, 2, 0,
  TRUE,
  '2026-11-01 00:00:00+00',
  '2026-12-03 23:59:59+07',
  '[
    {"key": "asal_instansi", "label": "Asal Sekolah / Kampus", "type": "text", "required": true},
    {"key": "judul_esai", "label": "Rencana Judul Esai", "type": "text", "required": true}
  ]'::jsonb,
  '{"accepts": ["pdf", "docx"], "max_mb": 15, "is_placeholder": true}'::jsonb,
  '{"judges_per_submission": 2, "blind": false, "aggregation": "mean", "is_placeholder": true}'::jsonb,
  TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  fee_idr = EXCLUDED.fee_idr;

-- 2. UI/UX Design (Akademik, Individu)
INSERT INTO public.competitions (
  id, event_id, theme_id, slug, name, kind, participation,
  description, fee_idr, quota, team_min, team_max, reserve_max,
  requires_identity, registration_opens_at, registration_closes_at,
  form_fields, submission_config, scoring_config, is_published
)
VALUES (
  'c2222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  'uiux',
  'UI/UX Design Competition',
  'academic',
  'individual',
  'Perancangan antarmuka dan pengalaman pengguna untuk aplikasi cybersecurity modern.',
  25000.00, -- [PLACEHOLDER]
  75,
  1, 1, 0,
  TRUE,
  '2026-11-01 00:00:00+00',
  '2026-12-03 23:59:59+07',
  '[
    {"key": "portfolio_url", "label": "Tautan Portfolio (Opsional)", "type": "url", "required": false}
  ]'::jsonb,
  '{"accepts": ["link"], "link_type": "figma", "is_placeholder": true}'::jsonb,
  '{"judges_per_submission": 2, "blind": false, "aggregation": "mean", "is_placeholder": true}'::jsonb,
  TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  fee_idr = EXCLUDED.fee_idr;

-- 3. IT System Architecture (Akademik, Individu)
INSERT INTO public.competitions (
  id, event_id, theme_id, slug, name, kind, participation,
  description, fee_idr, quota, team_min, team_max, reserve_max,
  requires_identity, registration_opens_at, registration_closes_at,
  form_fields, submission_config, scoring_config, is_published
)
VALUES (
  'c3333333-3333-3333-3333-333333333333',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  'it-system-architecture',
  'IT System Architecture',
  'academic',
  'individual',
  'Perancangan arsitektur sistem IT enterprise yang tangguh, terukur, dan aman.',
  50000.00, -- [PLACEHOLDER]
  50,
  1, 1, 0,
  TRUE,
  '2026-11-01 00:00:00+00',
  '2026-12-03 23:59:59+07',
  '[
    {"key": "arsitektur_fokus", "label": "Fokus Domain Arsitektur", "type": "text", "required": true}
  ]'::jsonb,
  '{"accepts": ["pdf", "docx"], "max_mb": 25, "allow_separate_diagram": true, "is_placeholder": true}'::jsonb,
  '{"judges_per_submission": 2, "blind": false, "aggregation": "mean", "is_placeholder": true}'::jsonb,
  TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  fee_idr = EXCLUDED.fee_idr;

-- 4. PES / eFootball (Esport, Individu)
INSERT INTO public.competitions (
  id, event_id, theme_id, slug, name, kind, participation,
  description, fee_idr, quota, team_min, team_max, reserve_max,
  requires_identity, registration_opens_at, registration_closes_at,
  form_fields, submission_config, scoring_config, is_published
)
VALUES (
  'c4444444-4444-4444-4444-444444444444',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  'pes',
  'eFootball (PES)',
  'esport',
  'individual',
  'Turnamen eFootball / PES antar pelajar dan mahasiswa se-Indonesia.',
  35000.00, -- [PLACEHOLDER]
  64,
  1, 1, 0,
  FALSE,
  '2026-11-01 00:00:00+00',
  '2026-12-03 23:59:59+07',
  '[
    {"key": "nickname", "label": "Nickname Game", "type": "text", "required": true}
  ]'::jsonb,
  '{}'::jsonb,
  '{}'::jsonb,
  TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  fee_idr = EXCLUDED.fee_idr;

-- 5. Mobile Legends (Esport, Tim)
INSERT INTO public.competitions (
  id, event_id, theme_id, slug, name, kind, participation,
  description, fee_idr, quota, team_min, team_max, reserve_max,
  requires_identity, registration_opens_at, registration_closes_at,
  form_fields, submission_config, scoring_config, is_published
)
VALUES (
  'c5555555-5555-5555-5555-555555555555',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  'mobile-legends',
  'Mobile Legends: Bang Bang',
  'esport',
  'team',
  'Turnamen MLBB 5v5 dengan 1 pemain cadangan.',
  100000.00, -- [PLACEHOLDER]
  32,
  5, 5, 1,
  FALSE,
  '2026-11-01 00:00:00+00',
  '2026-12-03 23:59:59+07',
  '[
    {"key": "nama_tim", "label": "Nama Tim / Squad", "type": "text", "required": true}
  ]'::jsonb,
  '{}'::jsonb,
  '{}'::jsonb,
  TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  fee_idr = EXCLUDED.fee_idr;

-- ----------------------------------------------------------------------------
-- 4. Stages for Competitions (Penyisihan & Final)
-- ----------------------------------------------------------------------------

INSERT INTO public.stages (competition_id, key, name, position, starts_at, submission_deadline, ends_at)
VALUES
  -- Esai
  ('c1111111-1111-1111-1111-111111111111', 'penyisihan', 'Babak Penyisihan', 1, '2026-11-01 00:00:00+00', '2026-12-16 23:59:59+00', '2026-12-20 23:59:59+00'),
  ('c1111111-1111-1111-1111-111111111111', 'final', 'Babak Final & Presentasi', 2, '2026-12-21 00:00:00+00', '2026-12-25 23:59:59+00', '2026-12-28 23:59:59+00'),
  -- UI/UX
  ('c2222222-2222-2222-2222-222222222222', 'penyisihan', 'Babak Penyisihan', 1, '2026-11-01 00:00:00+00', '2026-12-16 23:59:59+00', '2026-12-20 23:59:59+00'),
  ('c2222222-2222-2222-2222-222222222222', 'final', 'Babak Final & Pitching', 2, '2026-12-21 00:00:00+00', '2026-12-25 23:59:59+00', '2026-12-28 23:59:59+00'),
  -- ITSA
  ('c3333333-3333-3333-3333-333333333333', 'penyisihan', 'Babak Penyisihan', 1, '2026-11-01 00:00:00+00', '2026-12-16 23:59:59+00', '2026-12-20 23:59:59+00'),
  ('c3333333-3333-3333-3333-333333333333', 'final', 'Babak Final & Defense', 2, '2026-12-21 00:00:00+00', '2026-12-25 23:59:59+00', '2026-12-28 23:59:59+00'),
  -- PES
  ('c4444444-4444-4444-4444-444444444444', 'penyisihan', 'Group Stage', 1, '2026-12-20 00:00:00+00', NULL, '2026-12-22 23:59:59+00'),
  ('c4444444-4444-4444-4444-444444444444', 'final', 'Playoff & Grand Final', 2, '2026-12-23 00:00:00+00', NULL, '2026-12-24 23:59:59+00'),
  -- MLBB
  ('c5555555-5555-5555-5555-555555555555', 'penyisihan', 'Kualifikasi Online', 1, '2026-12-20 00:00:00+00', NULL, '2026-12-22 23:59:59+00'),
  ('c5555555-5555-5555-5555-555555555555', 'final', 'Main Event Playoff', 2, '2026-12-23 00:00:00+00', NULL, '2026-12-24 23:59:59+00')
ON CONFLICT (competition_id, position) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. Sample Rubric Criteria for Academic Competitions (Total weight = 100)
-- ----------------------------------------------------------------------------

-- Rubrik Esai
INSERT INTO public.rubric_criteria (competition_id, name, description, max_score, weight, position)
VALUES
  ('c1111111-1111-1111-1111-111111111111', 'Relevansi & Orisinalitas Ide', 'Kesesuaian dengan tema keamanan siber dan kebaruan gagasan', 100, 30.00, 1),
  ('c1111111-1111-1111-1111-111111111111', 'Ketajaman Analisis & Argumen', 'Kedalaman analisis permasalahan dan solusi teknis yang diajukan', 100, 40.00, 2),
  ('c1111111-1111-1111-1111-111111111111', 'Sistematika & Tata Bahasa', 'Struktur penulisan ilmiah, sitasi, dan kaidah bahasa Indonesia yang baik', 100, 30.00, 3)
ON CONFLICT DO NOTHING;

-- Rubrik UI/UX
INSERT INTO public.rubric_criteria (competition_id, name, description, max_score, weight, position)
VALUES
  ('c2222222-2222-2222-2222-222222222222', 'User Research & Problem Solving', 'Pemahaman terhadap kebutuhan sivitas akademika dan solusi digital sistem kampus cerdas (Smart Campus)', 100, 30.00, 1),
  ('c2222222-2222-2222-2222-222222222222', 'Visual Design & Usability', 'Keindahan visual, konsistensi design system, dan kemudahan navigasi', 100, 40.00, 2),
  ('c2222222-2222-2222-2222-222222222222', 'Inovasi Prototipe Interaktif', 'Kualitas interaksi mikro dan kelengkapan flow interaktif di Figma', 100, 30.00, 3)
ON CONFLICT DO NOTHING;

-- Rubrik IT System Architecture
INSERT INTO public.rubric_criteria (competition_id, name, description, max_score, weight, position)
VALUES
  ('c3333333-3333-3333-3333-333333333333', 'Ketahanan & Keamanan Arsitektur (Zero Trust)', 'Desain mitigasi ancaman, threat modeling, dan isolasi jaringan sistem', 100, 40.00, 1),
  ('c3333333-3333-3333-3333-333333333333', 'Skalabilitas, High Availability & Efisiensi', 'Ketepatan pola arsitektur, failover, dan efisiensi sumber daya cloud/hybrid', 100, 35.00, 2),
  ('c3333333-3333-3333-3333-333333333333', 'Kejelasan Diagram (C4/UML) & Dokumentasi', 'Kualitas visual diagram arsitektur, alur data, dan kelengkapan spesifikasi', 100, 25.00, 3)
ON CONFLICT DO NOTHING;
