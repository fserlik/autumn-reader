begin;

-- R2 staging cleanup is separately tracked from canonical books/*.  No
-- function in this migration issues an R2 request or deletes a canonical row.
create table private.r2_staging_gc_claims (
  staging_key text primary key check (staging_key ~* '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  intent_id uuid,
  claim_token uuid not null,
  status text not null check (status in ('claimed','deleted','failed')),
  claimed_at timestamptz not null default now(),
  claim_until timestamptz,
  last_attempt_at timestamptz not null default now(),
  attempts integer not null default 1 check (attempts>0),
  deleted_at timestamptz,
  last_error_code text
);
alter table private.r2_staging_gc_claims enable row level security;
revoke all on private.r2_staging_gc_claims from public,anon,authenticated;
grant select,insert,update on private.r2_staging_gc_claims to service_role;

-- A completion lease closes the interval between reading an intent and the
-- final SQL RPC, during which book-storage validates and writes to R2.
create table private.book_upload_completion_leases (
  intent_id uuid primary key references private.upload_intents(id) on delete cascade,
  lease_token uuid not null,
  lease_until timestamptz not null,
  created_at timestamptz not null default now()
);
alter table private.book_upload_completion_leases enable row level security;
revoke all on private.book_upload_completion_leases from public,anon,authenticated,service_role;

create or replace function public.begin_book_upload_completion(p_user uuid,p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_intent private.upload_intents; v_lease private.book_upload_completion_leases; v_token uuid;
begin
  if p_user is null or p_id is null then raise exception 'forbidden'; end if;
  perform 1 from public.profiles where id=p_user for update;
  if not found then raise exception 'forbidden'; end if;
  select * into v_intent from private.upload_intents where id=p_id and user_id=p_user for update;
  if not found or (v_intent.expires_at<now() and v_intent.completed_at is null) then raise exception 'forbidden'; end if;
  if v_intent.completed_at is not null then
    return jsonb_build_object('already_completed',true,'book_id',v_intent.book_id);
  end if;
  select * into v_lease from private.book_upload_completion_leases where intent_id=p_id for update;
  if found and v_lease.lease_until>now() then
    raise exception 'completion_in_progress' using errcode='55P03';
  end if;
  v_token:=gen_random_uuid();
  insert into private.book_upload_completion_leases(intent_id,lease_token,lease_until,created_at)
    values(p_id,v_token,now()+interval '15 minutes',now())
    on conflict(intent_id) do update set lease_token=excluded.lease_token,
      lease_until=excluded.lease_until,created_at=excluded.created_at;
  return jsonb_build_object('already_completed',false,'lease_token',v_token);
end $$;
revoke all on function public.begin_book_upload_completion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.begin_book_upload_completion(uuid,uuid) to service_role;

create or replace function public.finish_book_upload_completion(p_id uuid,p_lease_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_deleted integer;
begin
  delete from private.book_upload_completion_leases where intent_id=p_id and lease_token=p_lease_token;
  get diagnostics v_deleted=row_count;
  return v_deleted=1;
end $$;
revoke all on function public.finish_book_upload_completion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.finish_book_upload_completion(uuid,uuid) to service_role;

create or replace function public.preview_r2_canonical_inventory(p_keys jsonb,p_limit integer default 500)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  if p_keys is null or jsonb_typeof(p_keys)<>'array' then raise exception 'invalid_gc_preview'; end if;
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid_gc_preview'; end if;
  if jsonb_array_length(p_keys)>p_limit then raise exception 'invalid_gc_preview'; end if;
  with requested as (
    select x.object_key,x.file_size,x.last_modified::timestamptz as last_modified
    from jsonb_to_recordset(p_keys) as x(object_key text,file_size bigint,last_modified text)
  ), assessed as (
    select r.object_key,r.file_size,r.last_modified,f.book_id,c.eligible_after,
      (select count(*) from public.user_books u where u.book_id=f.book_id and u.deleted_at is null)::integer as active_references,
      (select count(*) from private.upload_intents i where i.file_hash=f.file_hash and i.format=f.format
        and i.completed_at is null and i.expires_at>now())::integer as pending_uploads,
      (c.status='candidate' and c.eligible_after<=now()) as database_candidate
    from requested r left join private.book_files f on f.r2_key=r.object_key
    left join private.r2_orphan_candidates c on c.book_id=f.book_id
  )
  select jsonb_build_object('inspected',count(*),'items',coalesce(jsonb_agg(jsonb_build_object(
    'key',object_key,'size',file_size,'lastModified',last_modified,'bookId',book_id,
    'activeReferences',coalesce(active_references,0),'pendingUploads',coalesce(pending_uploads,0),
    'databaseCandidate',coalesce(database_candidate,false),
    'reason',case when object_key !~* '^books/[0-9a-f]{64}\.(epub|pdf)$' then 'invalid_canonical_key'
      when book_id is null then 'no_book_file_record'
      when active_references>0 then 'active_book_reference'
      when pending_uploads>0 then 'pending_upload'
      when database_candidate then 'canonical_deletion_disabled_candidate'
      else 'canonical_deletion_disabled_or_not_eligible' end
  ) order by object_key),'[]'::jsonb)) into v_result from assessed;
  return v_result;
end $$;
revoke all on function public.preview_r2_canonical_inventory(jsonb,integer) from public,anon,authenticated;
grant execute on function public.preview_r2_canonical_inventory(jsonb,integer) to service_role;

create or replace function public.preview_r2_staging_gc(
  p_objects jsonb,p_grace_seconds integer default 604800,p_limit integer default 500
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  if p_objects is null or jsonb_typeof(p_objects)<>'array' then raise exception 'invalid_gc_preview'; end if;
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid_gc_preview'; end if;
  if p_grace_seconds is null or p_grace_seconds not between 86400 and 2592000 then raise exception 'invalid_gc_preview'; end if;
  if jsonb_array_length(p_objects)>p_limit then raise exception 'invalid_gc_preview'; end if;
  with requested as (
    select x.object_key,x.file_size,x.last_modified::timestamptz as last_modified
    from jsonb_to_recordset(p_objects) as x(object_key text,file_size bigint,last_modified text)
  ), assessed as (
    select r.object_key,r.file_size,r.last_modified,i.id as intent_id,i.expires_at,i.completed_at,
      case
        when r.object_key !~* '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'protected'
        when r.file_size is null or r.file_size<=0 then 'protected'
        when r.last_modified>now() or r.last_modified>now()-make_interval(secs=>p_grace_seconds) then 'protected'
        when i.id is null then 'candidate'
        when i.completed_at is not null and i.completed_at<=now()-make_interval(secs=>p_grace_seconds) then 'candidate'
        when i.completed_at is not null then 'protected'
        when i.expires_at<=now()-make_interval(secs=>p_grace_seconds) then 'candidate'
        else 'protected'
      end as status,
      case
        when r.object_key !~* '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'invalid_staging_key'
        when r.file_size is null or r.file_size<=0 then 'invalid_size'
        when r.last_modified>now() then 'invalid_or_future_timestamp'
        when r.last_modified>now()-make_interval(secs=>p_grace_seconds) then 'object_within_grace_period'
        when i.id is null then 'staging_key_has_no_intent_after_grace'
        when i.completed_at is not null and i.completed_at<=now()-make_interval(secs=>p_grace_seconds) then 'completed_intent_staging_object_after_grace'
        when i.completed_at is not null then 'completed_intent_within_grace_period'
        when i.expires_at>now() then 'active_intent'
        when i.expires_at>now()-make_interval(secs=>p_grace_seconds) then 'expired_intent_within_grace_period'
        else 'expired_intent_staging_object_after_grace'
      end as reason
    from requested r left join private.upload_intents i on i.staging_key=r.object_key
  )
  select jsonb_build_object(
    'dryRun',true,'physicalDeletes',0,'inspected',count(*),
    'candidateCount',count(*) filter(where status='candidate'),
    'protectedCount',count(*) filter(where status='protected'),
    'candidateBytes',coalesce(sum(file_size) filter(where status='candidate'),0),
    'items',coalesce(jsonb_agg(jsonb_build_object('key',object_key,'size',file_size,
      'lastModified',last_modified,'intentId',intent_id,'status',status,'reason',reason)
      order by object_key),'[]'::jsonb)
  ) into v_result from assessed;
  return v_result;
end $$;
revoke all on function public.preview_r2_staging_gc(jsonb,integer,integer) from public,anon,authenticated;
grant execute on function public.preview_r2_staging_gc(jsonb,integer,integer) to service_role;

-- This claim RPC prepares a future staging-only physical cleanup path. It
-- atomically retires expired unfinished intents before any R2 DELETE can run.
-- It is not called by the current collector, which remains dry-run only.
create or replace function public.claim_r2_staging_gc(
  p_objects jsonb,p_grace_seconds integer default 604800,p_limit integer default 500
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_preview jsonb; v_item jsonb; v_key text; v_user uuid; v_intent private.upload_intents;
  v_claim private.r2_staging_gc_claims; v_token uuid; v_modified timestamptz;
  v_claims jsonb:='[]'::jsonb; v_count integer:=0;
begin
  if p_objects is null or jsonb_typeof(p_objects)<>'array' then raise exception 'invalid_gc_claim'; end if;
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid_gc_claim'; end if;
  if p_grace_seconds is null or p_grace_seconds not between 86400 and 2592000 then raise exception 'invalid_gc_claim'; end if;
  if jsonb_array_length(p_objects)>p_limit then raise exception 'invalid_gc_claim'; end if;
  v_preview:=public.preview_r2_staging_gc(p_objects,p_grace_seconds,p_limit);
  for v_item in select value from jsonb_array_elements(v_preview->'items') q(value)
    where value->>'status'='candidate' order by value->>'key'
  loop
    exit when v_count>=p_limit;
    v_key:=v_item->>'key';
    if v_key !~* '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then continue; end if;
    v_user:=split_part(v_key,'/',2)::uuid;
    v_modified:=(v_item->>'lastModified')::timestamptz;

    -- Match prepare/complete lock order (profile, then intent). A prepare
    -- that wins first extends expires_at and makes this recheck fail. A claim
    -- that wins first retires the immutable staging key before prepare can reuse it.
    perform 1 from public.profiles where id=v_user for update;
    if not found then continue; end if;
    select * into v_intent from private.upload_intents where staging_key=v_key for update;
    if found then
      if v_intent.user_id<>v_user or v_intent.id::text<>split_part(v_key,'/',3) then continue; end if;
      if exists(select 1 from private.book_upload_completion_leases l
        where l.intent_id=v_intent.id and l.lease_until>now()) then continue; end if;
      if v_intent.completed_at is not null then
        if v_intent.completed_at>now()-make_interval(secs=>p_grace_seconds) then continue; end if;
      elsif v_intent.expires_at>now()-make_interval(secs=>p_grace_seconds) then
        continue;
      end if;
    elsif v_modified>now()-make_interval(secs=>p_grace_seconds) then
      continue;
    end if;

    select * into v_claim from private.r2_staging_gc_claims where staging_key=v_key for update;
    if found and v_claim.status='deleted' then continue; end if;
    if found and v_claim.status='claimed' and v_claim.claim_until>now() then continue; end if;
    v_token:=gen_random_uuid();
    insert into private.r2_staging_gc_claims(staging_key,intent_id,claim_token,status,claimed_at,claim_until,last_attempt_at,attempts,last_error_code)
      values(v_key,v_intent.id,v_token,'claimed',now(),now()+interval '10 minutes',now(),1,null)
      on conflict(staging_key) do update set intent_id=excluded.intent_id,claim_token=excluded.claim_token,
        status='claimed',claimed_at=now(),claim_until=now()+interval '10 minutes',last_attempt_at=now(),
        attempts=private.r2_staging_gc_claims.attempts+1,last_error_code=null
      returning * into v_claim;
    if v_intent.id is not null and v_intent.completed_at is null then
      delete from private.upload_intents where id=v_intent.id and completed_at is null
        and expires_at<=now()-make_interval(secs=>p_grace_seconds);
      if not found then
        update private.r2_staging_gc_claims set status='failed',claim_until=null,last_error_code='intent_state_changed'
          where staging_key=v_key and claim_token=v_token;
        continue;
      end if;
    end if;
    v_count:=v_count+1;
    v_claims:=v_claims||jsonb_build_array(jsonb_build_object('key',v_key,'claimToken',v_token));
  end loop;
  return jsonb_build_object('claimedCount',v_count,'claims',v_claims,'physicalDeletes',0);
end $$;
revoke all on function public.claim_r2_staging_gc(jsonb,integer,integer) from public,anon,authenticated;
grant execute on function public.claim_r2_staging_gc(jsonb,integer,integer) to service_role;

create or replace function public.finish_r2_staging_gc(p_key text,p_claim_token uuid,p_outcome text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_updated integer;
begin
  if p_key !~* '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_outcome not in ('deleted','failed') then raise exception 'invalid_gc_result'; end if;
  update private.r2_staging_gc_claims set status=p_outcome,claim_until=null,
    deleted_at=case when p_outcome='deleted' then now() else null end,
    last_error_code=case when p_outcome='failed' then
      case when p_error_code ~ '^[a-z0-9_:-]{1,64}$' then p_error_code else 'r2_error' end
      else null end,
    last_attempt_at=now()
  where staging_key=p_key and claim_token=p_claim_token and status='claimed';
  get diagnostics v_updated=row_count;
  return v_updated=1;
end $$;
revoke all on function public.finish_r2_staging_gc(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.finish_r2_staging_gc(text,uuid,text,text) to service_role;

commit;

-- Rollback (only before enabling any future R2 deletion worker):
-- drop function public.finish_r2_staging_gc(text,uuid,text,text);
-- drop function public.claim_r2_staging_gc(jsonb,integer,integer);
-- drop function public.preview_r2_staging_gc(jsonb,integer,integer);
-- drop function public.preview_r2_canonical_inventory(jsonb,integer);
-- drop function public.finish_book_upload_completion(uuid,uuid);
-- drop function public.begin_book_upload_completion(uuid,uuid);
-- drop table private.book_upload_completion_leases;
-- drop table private.r2_staging_gc_claims;
