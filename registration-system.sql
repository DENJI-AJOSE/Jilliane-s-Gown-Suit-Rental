-- Registration numbering, history, correction and void support.
-- Admins must have app_metadata.registration_admin = true in their Supabase Auth user record.

create sequence if not exists public.registration_number_seq as bigint start with 1;

create table if not exists public.registrations (
    id uuid primary key default gen_random_uuid(),
    registration_number bigint not null unique default nextval('public.registration_number_seq'),
    request_id uuid not null unique,
    data jsonb not null check (jsonb_typeof(data) = 'object'),
    status text not null default 'valid' check (status in ('valid', 'void', 'reprinted')),
    created_by uuid not null,
    created_by_email text not null default '',
    created_at timestamptz not null default now(),
    last_modified_by uuid,
    last_modified_by_email text,
    modified_at timestamptz,
    void_reason text,
    voided_by uuid,
    voided_by_email text,
    voided_at timestamptz,
    reprint_count integer not null default 0 check (reprint_count >= 0),
    last_reprinted_at timestamptz,
    version integer not null default 1 check (version > 0),
    document_generated_at timestamptz
);

alter sequence public.registration_number_seq owned by public.registrations.registration_number;

create table if not exists public.registration_versions (
    id uuid primary key default gen_random_uuid(),
    registration_id uuid not null references public.registrations(id),
    version integer not null,
    data jsonb not null,
    captured_by uuid not null,
    captured_by_email text not null default '',
    captured_at timestamptz not null default now(),
    unique (registration_id, version)
);

create table if not exists public.registration_audit (
    id bigint generated always as identity primary key,
    registration_id uuid not null references public.registrations(id),
    event_type text not null check (event_type in ('generated', 'corrected', 'voided', 'reprinted')),
    actor_id uuid not null,
    actor_email text not null default '',
    occurred_at timestamptz not null default now(),
    details jsonb not null default '{}'::jsonb
);

create index if not exists registrations_number_desc_idx on public.registrations (registration_number desc);
create index if not exists registrations_created_desc_idx on public.registrations (created_at desc);
create index if not exists registration_versions_registration_idx on public.registration_versions (registration_id, version desc);
create index if not exists registration_audit_registration_idx on public.registration_audit (registration_id, occurred_at desc);

create or replace function public.is_registration_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
    select coalesce((auth.jwt() -> 'app_metadata' ->> 'registration_admin') = 'true', false)
$$;

revoke all on function public.is_registration_admin() from public, anon;
grant execute on function public.is_registration_admin() to authenticated;

alter table public.registrations enable row level security;
alter table public.registration_versions enable row level security;
alter table public.registration_audit enable row level security;

drop policy if exists "Registration admins can read registrations" on public.registrations;
create policy "Registration admins can read registrations"
on public.registrations for select to authenticated
using (public.is_registration_admin());

drop policy if exists "Registration admins can read registration versions" on public.registration_versions;
create policy "Registration admins can read registration versions"
on public.registration_versions for select to authenticated
using (public.is_registration_admin());

drop policy if exists "Registration admins can read registration audit" on public.registration_audit;
create policy "Registration admins can read registration audit"
on public.registration_audit for select to authenticated
using (public.is_registration_admin());

revoke all on public.registrations, public.registration_versions, public.registration_audit from anon, authenticated;
grant select on public.registrations, public.registration_versions, public.registration_audit to authenticated;
revoke all on sequence public.registration_number_seq from anon, authenticated;

create or replace function public.create_registration(p_data jsonb, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_registration public.registrations%rowtype;
    v_user_id uuid := auth.uid();
    v_email text := coalesce(auth.jwt() ->> 'email', '');
begin
    if not public.is_registration_admin() or v_user_id is null then
        raise exception 'Registration admin access required' using errcode = '42501';
    end if;
    if p_request_id is null then
        raise exception 'A request id is required' using errcode = '22023';
    end if;
    if p_data is null or jsonb_typeof(p_data) <> 'object'
        or nullif(btrim(p_data ->> 'name'), '') is null
        or nullif(btrim(p_data ->> 'item'), '') is null then
        raise exception 'Name and item are required' using errcode = '22023';
    end if;

    insert into public.registrations (request_id, data, created_by, created_by_email)
    values (p_request_id, p_data, v_user_id, v_email)
    on conflict (request_id) do nothing
    returning * into v_registration;

    if v_registration.id is not null then
        insert into public.registration_audit (registration_id, event_type, actor_id, actor_email)
        values (v_registration.id, 'generated', v_user_id, v_email);
    else
        select * into v_registration from public.registrations where request_id = p_request_id;
        if v_registration.data is distinct from p_data then
            raise exception 'This request id was already used for different form data. Submit again to allocate a new number.' using errcode = '22023';
        end if;
    end if;

    return jsonb_build_object(
        'id', v_registration.id,
        'registration_number', v_registration.registration_number,
        'data', v_registration.data,
        'status', v_registration.status,
        'created_at', v_registration.created_at,
        'created_by_email', v_registration.created_by_email,
        'version', v_registration.version
    );
end;
$$;

create or replace function public.mark_registration_generated(p_registration_id uuid, p_expected_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_registration_admin() or auth.uid() is null then
        raise exception 'Registration admin access required' using errcode = '42501';
    end if;
    update public.registrations
       set document_generated_at = now()
     where id = p_registration_id and status <> 'void' and version = p_expected_version;
    if not found then
        raise exception 'Registration changed or was voided. Reload it from Registration History before downloading.' using errcode = 'P0002';
    end if;
end;
$$;

create or replace function public.correct_registration(p_registration_id uuid, p_data jsonb, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_registration public.registrations%rowtype;
    v_result jsonb;
    v_user_id uuid := auth.uid();
    v_email text := coalesce(auth.jwt() ->> 'email', '');
begin
    if not public.is_registration_admin() or v_user_id is null then
        raise exception 'Registration admin access required' using errcode = '42501';
    end if;
    if p_data is null or jsonb_typeof(p_data) <> 'object'
        or nullif(btrim(p_data ->> 'name'), '') is null
        or nullif(btrim(p_data ->> 'item'), '') is null then
        raise exception 'Name and item are required' using errcode = '22023';
    end if;
    if p_request_id is null then
        raise exception 'A correction request id is required' using errcode = '22023';
    end if;

    select * into v_registration from public.registrations where id = p_registration_id for update;
    if not found or v_registration.status = 'void' then
        raise exception 'Registration not found or voided' using errcode = 'P0002';
    end if;

    select details -> 'result' into v_result
      from public.registration_audit
     where registration_id = p_registration_id
       and event_type = 'corrected'
       and details ->> 'request_id' = p_request_id::text
     order by id desc limit 1;
    if v_result is not null then
        return v_result;
    end if;

    insert into public.registration_versions (registration_id, version, data, captured_by, captured_by_email)
    values (v_registration.id, v_registration.version, v_registration.data, v_user_id, v_email);

    update public.registrations
       set data = p_data,
           version = version + 1,
           last_modified_by = v_user_id,
           last_modified_by_email = v_email,
           modified_at = now()
     where id = v_registration.id
    returning * into v_registration;

    v_result := jsonb_build_object(
        'id', v_registration.id,
        'registration_number', v_registration.registration_number,
        'data', v_registration.data,
        'status', v_registration.status,
        'created_at', v_registration.created_at,
        'created_by_email', v_registration.created_by_email,
        'version', v_registration.version
    );
    insert into public.registration_audit (registration_id, event_type, actor_id, actor_email, details)
    values (v_registration.id, 'corrected', v_user_id, v_email,
        jsonb_build_object('version', v_registration.version, 'previous_version', v_registration.version - 1,
            'request_id', p_request_id, 'result', v_result));

    return v_result;
end;
$$;

create or replace function public.void_registration(p_registration_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_registration public.registrations%rowtype;
    v_user_id uuid := auth.uid();
    v_email text := coalesce(auth.jwt() ->> 'email', '');
begin
    if not public.is_registration_admin() or v_user_id is null then
        raise exception 'Registration admin access required' using errcode = '42501';
    end if;
    if nullif(btrim(p_reason), '') is null then
        raise exception 'A reason is required to void a registration' using errcode = '22023';
    end if;

    update public.registrations
       set status = 'void', void_reason = btrim(p_reason), voided_by = v_user_id,
           voided_by_email = v_email, voided_at = now()
     where id = p_registration_id and status <> 'void'
    returning * into v_registration;
    if not found then
        raise exception 'Registration not found or already voided' using errcode = 'P0002';
    end if;

    insert into public.registration_audit (registration_id, event_type, actor_id, actor_email, details)
    values (v_registration.id, 'voided', v_user_id, v_email, jsonb_build_object('reason', v_registration.void_reason));

    return jsonb_build_object('id', v_registration.id, 'registration_number', v_registration.registration_number,
        'status', v_registration.status, 'void_reason', v_registration.void_reason, 'voided_at', v_registration.voided_at);
end;
$$;

create or replace function public.reprint_registration(p_registration_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_registration public.registrations%rowtype;
    v_user_id uuid := auth.uid();
    v_email text := coalesce(auth.jwt() ->> 'email', '');
begin
    if not public.is_registration_admin() or v_user_id is null then
        raise exception 'Registration admin access required' using errcode = '42501';
    end if;

    update public.registrations
       set status = 'reprinted', reprint_count = reprint_count + 1, last_reprinted_at = now()
     where id = p_registration_id and status <> 'void'
    returning * into v_registration;
    if not found then
        raise exception 'Registration not found or voided' using errcode = 'P0002';
    end if;

    insert into public.registration_audit (registration_id, event_type, actor_id, actor_email, details)
    values (v_registration.id, 'reprinted', v_user_id, v_email,
        jsonb_build_object('reprint_count', v_registration.reprint_count));

    return jsonb_build_object(
        'id', v_registration.id,
        'registration_number', v_registration.registration_number,
        'data', v_registration.data,
        'status', v_registration.status,
        'created_at', v_registration.created_at,
        'created_by_email', v_registration.created_by_email,
        'version', v_registration.version,
        'reprint_count', v_registration.reprint_count
    );
end;
$$;

revoke all on function public.create_registration(jsonb, uuid) from public, anon;
revoke all on function public.mark_registration_generated(uuid, integer) from public, anon;
revoke all on function public.correct_registration(uuid, jsonb, uuid) from public, anon;
revoke all on function public.void_registration(uuid, text) from public, anon;
revoke all on function public.reprint_registration(uuid) from public, anon;
grant execute on function public.create_registration(jsonb, uuid) to authenticated;
grant execute on function public.mark_registration_generated(uuid, integer) to authenticated;
grant execute on function public.correct_registration(uuid, jsonb, uuid) to authenticated;
grant execute on function public.void_registration(uuid, text) to authenticated;
grant execute on function public.reprint_registration(uuid) to authenticated;
