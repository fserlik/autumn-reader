begin;

-- Decimal units are used consistently in quota enforcement and user-facing
-- storage summaries: 500 MB = 500,000,000 bytes; 10 GB = 10,000,000,000.
-- Entitlements resolve to the tier, so this updates existing and new users
-- without touching grants, subscriptions, books, or reservations.
update private.access_tiers
set cloud_bytes = case code
      when 'free' then 500000000
      when 'premium' then 10000000000
    end,
    cloud_tts_monthly_characters = 0,
    updated_at = now()
where code in ('free', 'premium');

-- Keep the compatibility catalog coherent for older billing and account RPCs.
update private.plan_catalog
set cloud_bytes = case code
      when 'free' then 500000000
      when 'plus' then 10000000000
      when 'pro' then 10000000000
      when 'premium' then 10000000000
    end,
    premium_tts_tier = 'none'
where code in ('free', 'plus', 'pro', 'premium');

-- Retain historical generation, provider snapshot, and alert rows for
-- audit/recovery. Remove only their obsolete service-config foreign keys so
-- Polly can be disabled without erasing historical records.
alter table private.provider_usage_snapshots
  drop constraint if exists provider_usage_snapshots_service_fkey;
alter table private.service_consumption_alerts
  drop constraint if exists service_consumption_alerts_service_fkey;
delete from private.service_quota_config where service = 'amazon_polly_neural';

drop function if exists public.provider_usage_summary();
drop function if exists public.service_usage_for_user(uuid);

drop function if exists public.ai_speech_usage_for_user(uuid,bigint);
drop function if exists public.fail_ai_speech(uuid,uuid,text,boolean);
drop function if exists public.complete_ai_speech(uuid,uuid,text,integer);
drop function if exists public.mark_ai_speech_generating(uuid,uuid);
drop function if exists public.reserve_ai_speech(uuid,uuid,text,text,text,text,text,numeric,integer,integer,bigint,bigint,integer);
drop function if exists private.ai_speech_usage_snapshot(uuid,bigint);
drop function if exists private.ai_speech_character_cycle(uuid);

-- Historical generation rows and R2 audio are deliberately retained. Their
-- cleanup requires a separate, verified retention decision because R2 also
-- stores book objects and user content.

commit;
