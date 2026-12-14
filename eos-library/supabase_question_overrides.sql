-- Shared per-question answer overrides synced across all users.
CREATE TABLE IF NOT EXISTS public.question_overrides (
  exam_id text NOT NULL CHECK (char_length(exam_id) BETWEEN 1 AND 200),
  question_index integer NOT NULL CHECK (question_index > 0),
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 20),
  updated_by text NOT NULL DEFAULT '' CHECK (char_length(updated_by) <= 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT question_overrides_pkey PRIMARY KEY (exam_id, question_index)
);

ALTER TABLE public.question_overrides ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.question_overrides TO anon, authenticated;

DROP POLICY IF EXISTS "question_overrides_select_all" ON public.question_overrides;
CREATE POLICY "question_overrides_select_all"
  ON public.question_overrides FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "question_overrides_insert_all" ON public.question_overrides;
CREATE POLICY "question_overrides_insert_all"
  ON public.question_overrides FOR INSERT
  TO anon, authenticated
  WITH CHECK (char_length(exam_id) BETWEEN 1 AND 200 AND question_index > 0);

DROP POLICY IF EXISTS "question_overrides_update_all" ON public.question_overrides;
CREATE POLICY "question_overrides_update_all"
  ON public.question_overrides FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (char_length(exam_id) BETWEEN 1 AND 200 AND question_index > 0);
