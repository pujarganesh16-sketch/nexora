-- Run once in Supabase SQL Editor AFTER the Edge Function is deployed and
-- the two Vault secrets listed below have been created through the Dashboard.
-- Required Vault secret names:
--   nexora_document_worker_project_url  = https://knglmezxlekrthwutzcr.supabase.co
--   nexora_document_worker_secret       = default sb_secret_... API key
-- Never place the secret key in this file, a migration, source control, or chat.

DO $$
DECLARE
  v_project_url text;
  v_secret_key text;
  v_job_id bigint;
BEGIN
  SELECT s.decrypted_secret
    INTO v_project_url
  FROM vault.decrypted_secrets s
  WHERE s.name = 'nexora_document_worker_project_url';

  SELECT s.decrypted_secret
    INTO v_secret_key
  FROM vault.decrypted_secrets s
  WHERE s.name = 'nexora_document_worker_secret';

  IF nullif(btrim(v_project_url), '') IS NULL THEN
    RAISE EXCEPTION 'Missing Vault secret: nexora_document_worker_project_url';
  END IF;
  IF nullif(btrim(v_secret_key), '') IS NULL THEN
    RAISE EXCEPTION 'Missing Vault secret: nexora_document_worker_secret';
  END IF;
  IF v_project_url !~ '^https://[a-z0-9-]+\.supabase\.co/?$' THEN
    RAISE EXCEPTION 'The Vault project URL is not a valid Supabase project URL.';
  END IF;
  IF left(v_secret_key, 10) <> 'sb_secret_' THEN
    RAISE EXCEPTION 'The Vault worker credential must be the default sb_secret_ API key.';
  END IF;

  FOR v_job_id IN
    SELECT j.jobid
    FROM cron.job j
    WHERE j.jobname = 'nexora-document-cleanup-worker'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'nexora-document-cleanup-worker',
    '* * * * *',
    $job$
      SELECT net.http_post(
        url := (
          SELECT rtrim(s.decrypted_secret, '/') || '/functions/v1/document-cleanup-worker'
          FROM vault.decrypted_secrets s
          WHERE s.name = 'nexora_document_worker_project_url'
        ),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (
            SELECT s.decrypted_secret
            FROM vault.decrypted_secrets s
            WHERE s.name = 'nexora_document_worker_secret'
          )
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 120000
      );
    $job$
  );
END;
$$;

-- Verify the one scheduled job without exposing Vault values.
SELECT jobid, jobname, schedule, active
FROM cron.job
WHERE jobname = 'nexora-document-cleanup-worker';
