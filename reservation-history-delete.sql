-- Add the protected permanent-delete action for completed reservation history.
-- This removes a reservation and its linked versions/audit entries, but does not
-- reset or decrement registration_number_seq, so deleted numbers are never reused.

create or replace function public.delete_registration(p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_registration_admin() or auth.uid() is null then
        raise exception 'Registration admin access required' using errcode = '42501';
    end if;
    if p_registration_id is null then
        raise exception 'A reservation id is required' using errcode = '22023';
    end if;

    perform 1
      from public.registrations
     where id = p_registration_id
     for update;
    if not found then
        raise exception 'Reservation not found' using errcode = 'P0002';
    end if;

    delete from public.registration_audit where registration_id = p_registration_id;
    delete from public.registration_versions where registration_id = p_registration_id;
    delete from public.registrations where id = p_registration_id;
end;
$$;

revoke all on function public.delete_registration(uuid) from public, anon;
grant execute on function public.delete_registration(uuid) to authenticated;
