begin;

-- Supabase-hosted scheduler and asynchronous HTTP client. The secret itself is
-- stored separately in Vault, never in this migration or the repository.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
begin
  if not exists (
    select 1 from cron.job where jobname = 'paddle-reconcile-staging-hourly'
  ) then
    perform cron.schedule(
      'paddle-reconcile-staging-hourly',
      '15 * * * *',
      $job$
        select net.http_post(
          url := 'https://pcysaqvlrsbfytgrxgrb.supabase.co/functions/v1/paddle-reconcile',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || secret.decrypted_secret
          ),
          body := '{}'::jsonb
        )
        from vault.decrypted_secrets as secret
        where secret.name = 'paddle-reconcile-secret'
          and secret.decrypted_secret <> '';
      $job$
    );
  end if;
end
$$;

commit;
