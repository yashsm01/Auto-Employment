-- Choose which CV the app uses. The link is empty for existing profiles, so they keep using
-- their newest base CV until they choose one.
alter table profiles add column if not exists current_resume_id uuid references resumes (id) on delete set null;
alter table profiles add column if not exists current_resume_set_at timestamptz;

-- "Your CV" for a profile: the chosen CV, otherwise the newest base CV. Every lookup uses this.
create or replace function current_base_resume_id(p_profile uuid) returns uuid
language sql stable as $$
    select coalesce(
        (select p.current_resume_id from profiles p where p.id = p_profile),
        (select r.id from resumes r
         where r.profile_id = p_profile and r.kind = 'base'
         order by r.created_at desc, r.id desc
         limit 1)
    );
$$;
