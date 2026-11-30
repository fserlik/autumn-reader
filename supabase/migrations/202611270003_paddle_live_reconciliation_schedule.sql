begin;

-- Production-only counterpart to the Staging cron migration. The bearer
-- secret is provisioned separately in Supabase Vault; never store it here.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
begin
  if not exists (
    select 1 from cron.job where jobname = 'paddle-reconcile-live-hourly'
  ) then
    perform cron.schedule(
      'paddle-reconcile-live-hourly',
      '15 * * * *',
      $job$
        select net.http_post(
          url := 'https://xzgyvydmoejtshfxjybi.supabase.co/functions/v1/paddle-reconcile',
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
