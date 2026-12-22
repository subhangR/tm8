-- =============================================================================
-- 466  SAVED LOGINS: a person's website logins, which their agents can sign in
--      with and are never shown. Task 01a29dfe-0496.
--
-- WHY NOT A SPACE CREDENTIAL. A `credential` is an entity, and its card (label,
-- provider, owner) is visible to the whole space even when it is private (239).
-- For a vendor key that is the point. For a website login it would tell every
-- member which bank or clinic a colleague has an account with. So these rows
-- are on no card, in no event and in no list but their owner's, and touch
-- nothing an agent launch reads. The seal is the credentials' own (node key).
--
-- WHO MAY DO WHAT, enforced here and not only in the server:
--   * save, list, change, delete: a PERSON in a browser session. Not an agent;
--     not a `cli` token, which can sit in a file agents on this host can read;
--     and not a tool run, which holds its runner's token but runs its author's
--     code. Whoever can point a password at a site can take the password.
--   * use: an AGENT session or chat turn, on the login's own site only, for the
--     owner, or for a member when the owner shared it with the space. WHO ASKED
--     decides: a session acts as its launcher whoever writes to it, and through
--     a WhatsApp or Slack group strangers can (§2, `saved_login_asker`).
--   * nobody reads a password back. A site is changed only by saving the login
--     again, password included.
--
-- LIMITS ON USE. 20 an hour per login. And none after 3 failed sign-ins in a
-- row until the login is saved again: sites lock accounts that keep failing.
--
-- NOT A BOUNDARY AGAINST A HOSTILE PROCESS. Agents still run as the server's OS
-- user (464), so one that turns hostile with a shell can reach the node key, as
-- it can for every credential stored today. Closing that takes a separate OS
-- user or container for agents.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. Tables. RLS on, no policy, no grant: tm8_app reaches them only through §3.
-- -----------------------------------------------------------------------------
create table public.saved_logins (
  id                  uuid primary key,
  space_id            uuid not null references public.spaces(id) on delete cascade,
  owner_account_id    uuid not null references public.accounts(id) on delete cascade,
  -- `loginSite` (contract): an https origin without a leading www. The seal binds it.
  site                text not null check (site ~ '^https://[a-z0-9._-]+(:[0-9]{1,5})?$' and char_length(site) <= 270),
  label               text not null check (label = btrim(label) and char_length(label) between 1 and 80),
  username            text not null check (username = btrim(username) and char_length(username) between 1 and 320),
  visibility          text not null default 'private' check (visibility in ('private', 'space')),
  key_id              text not null check (key_id = 'local:v1'),
  password_ciphertext bytea not null check (octet_length(password_ciphertext) between 17 and 8192),
  password_nonce      bytea not null check (octet_length(password_nonce) = 12),
  -- The site's two-step (authenticator) key, sealed apart from the password.
  code_ciphertext     bytea check (octet_length(code_ciphertext) between 17 and 1024),
  code_nonce          bytea check (octet_length(code_nonce) = 12),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  -- When the password was last saved: failed sign-ins before it no longer count.
  password_saved_at   timestamptz not null default now(),
  last_used_at        timestamptz,
  constraint saved_logins_code_whole check ((code_ciphertext is null) = (code_nonce is null))
);
create unique index saved_logins_one_per_account_on_site
  on public.saved_logins(space_id, owner_account_id, site, lower(username));
create index saved_logins_site_idx on public.saved_logins(space_id, site);
alter table public.saved_logins enable row level security;

create table public.saved_login_uses (
  id              uuid primary key default internal.new_id(),
  login_id        uuid not null references public.saved_logins(id) on delete cascade,
  -- Whose agent used it, and where.
  account_id      uuid not null references public.accounts(id) on delete cascade,
  work_session_id uuid references public.work_sessions(entity_id) on delete set null,
  chat_id         uuid references public.chats(entity_id) on delete set null,
  outcome         text not null default 'filled'
                  check (outcome in ('filled', 'signed_in', 'not_signed_in', 'needs_code', 'refused')),
  used_at         timestamptz not null default now()
);
create index saved_login_uses_login_idx on public.saved_login_uses(login_id, used_at desc);
alter table public.saved_login_uses enable row level security;

-- When someone last answered a link a session's agent sent. That is them asking, as
-- much as a message is: what a guest said in the group meanwhile does not undo it.
create table public.saved_login_answers (
  work_session_id uuid primary key references public.work_sessions(entity_id) on delete cascade,
  member_id       uuid not null references public.members(entity_id) on delete cascade,
  answered_at     timestamptz not null default now()
);
alter table public.saved_login_answers enable row level security;

comment on table public.saved_logins is
  '466: website logins a person saved for their agents. The password and the two-step key are sealed under the node key, '
  'bound to the row, its owner, its space and its site. Reached only through the saved-login definers.';

-- -----------------------------------------------------------------------------
-- 2. Who is asking.
-- -----------------------------------------------------------------------------
create function internal.saved_login_person(p_space uuid) returns uuid
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid;
begin
  perform internal.require_space_member(p_space);
  if coalesce(internal.claim_text('tm8.auth_kind'), '') <> 'browser'
     or coalesce(internal.claim_text('tm8.via_link'), '') <> ''
     or coalesce(internal.claim_text('tm8.work_session_id'), '') <> '' then
    raise exception 'saved logins are managed by a person signed in to tm8 in a browser' using errcode = '42501',
      detail = jsonb_build_object('reason', 'browser_session_required')::text;
  end if;
  v_account := internal.current_account_id();
  if v_account is null then
    raise exception 'no active account for this identity' using errcode = '42501';
  end if;
  return v_account;
end
$$;

-- Who an agent is working for right now.
--
-- An agent acts as the person who launched it whoever writes to it, and anyone may
-- write in a WhatsApp or Slack group. So a login is given out by who asked LAST:
--   launcher  the agent's own person: every login they may use
--   member    someone else in the space: only logins shared with the space
--   outsider  someone who is not a member: none. Also the answer when it cannot be
--             told, and for a session outside the space the caller is signed in to.
--
-- A request reaches a session as a message on it, as one kept elsewhere and
-- delivered to it (on its task, or addressed to it in a group), as an answer to a
-- link its agent sent, or by starting it.
-- When an agent sent it or started it, the question moves to that agent, at that
-- moment, until it comes to a person. Only what the server recorded is followed.
-- `launched_by` is not: whoever launches a session says what it is (343).

-- The session or chat whose agent made this entity. 399 takes it from the caller's
-- own token; the plain edge is written only where it matches that token (019, 327).
create function internal.saved_login_sender(p_entity uuid) returns uuid
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select coalesce(
    (select (o.value ->> 'viaSessionId')::uuid
       from public.edges e
      cross join lateral jsonb_array_elements(case jsonb_typeof(e.props -> 'origins') when 'array' then e.props -> 'origins' else '[]' end) o
      where e.src_id = p_entity and e.type = 'authored_from' and e.props ? 'bridgeId' and o.value ->> 'viaSessionId' is not null limit 1),
    (select e.dst_id from public.edges e
      where e.src_id = p_entity and e.type = 'authored_from' and not e.props ? 'bridgeId' limit 1))
$$;

-- What one message asks of p_to: as a member, or passed on by an agent's session or
-- chat. Neither: a guest in a group, or unknown. `counts` is false if it asks nothing.
create function internal.saved_login_message(m public.messages, p_to uuid, out member_id uuid, out passed_by uuid, out counts boolean)
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_kind text := (select e.kind from public.entities e where e.id = m.author_id);
begin
  counts := true;
  if v_kind = 'member' then
    -- tm8 posts its own notices in a member's name.
    if exists (select 1 from public.pending_session_nudges n where n.message_id = m.entity_id)
       or exists (select 1 from public.pending_task_nudges n where n.message_id = m.entity_id) then
      counts := false;
    -- And what a schedule asks of a dispatcher, in the space owner's if an agent set it up: unknown.
    elsif m.message_batch_id is null or m.message_batch_id not like 'loop-dispatch-request:%' then
      member_id := m.author_id;
    end if;
  elsif v_kind = 'team_member' then
    -- Its own notes ask nothing. One that does not say which session sent it (a
    -- handoff, an agent's answer to an attention request) is unknown.
    passed_by := internal.saved_login_sender(m.entity_id);
    counts := passed_by is distinct from p_to;
  end if;
end
$$;

-- The last request to reach a session or chat by a moment.
create function internal.saved_login_request(p_to uuid, p_by timestamptz) returns table(asked_at timestamptz, member_id uuid, passed_by uuid)
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select asked.* from public.entities it cross join lateral (
    (select m.created_at, a.member_id, a.passed_by
       from public.messages m cross join lateral internal.saved_login_message(m, it.id) a
      where m.anchor_id = it.id and m.created_at <= p_by and a.counts
      order by m.created_at desc, m.entity_id desc limit 1)
    union all
    (select greatest(m.created_at, it.created_at) as at, a.member_id, a.passed_by
       from public.session_message_deliveries d join public.messages m on m.entity_id = d.message_id
      cross join lateral internal.saved_login_message(m, it.id) a
      where d.target_work_session_id = it.id and m.anchor_id <> it.id and m.created_at <= p_by and a.counts
      order by at desc limit 1)
    union all
    -- Addressed to it in a group. Deliveries are purged after 30 days and a group's log can be; this stays.
    (select greatest(coalesce(m.created_at, o.added_at), it.created_at) as at, (o.sender ->> 'memberId')::uuid, null::uuid
       from public.session_bridge_origins o left join public.messages m on m.entity_id = o.message_id
      where o.holder_id = it.id and not o.inherited and o.loop_id is null and coalesce(m.created_at, o.added_at) <= p_by
      order by at desc limit 1)
    union all
    (select a.answered_at, a.member_id, null::uuid from public.saved_login_answers a where a.work_session_id = it.id and a.answered_at <= p_by)
    union all
    -- Its start. A schedule's is the person who set it (343); one an agent set up has none.
    (select it.created_at, case when fired.entity_id is not null then fired.armed_by_member_id when starter.kind = 'member' then starter.id end,
            case when fired.entity_id is null and starter.kind = 'team_member' then internal.saved_login_sender(it.id) end
       from public.entities starter
       left join lateral (select l.entity_id, l.armed_by_member_id from public.edges e join public.loops l on l.entity_id = e.dst_id
                           where e.src_id = it.id and e.type = 'triggered_by' and e.props ->> 'provenance' = 'true' limit 1) fired on true
      where starter.id = it.created_by)
  ) asked(asked_at, member_id, passed_by)
  where it.id = p_to
  -- At the same moment, the one that gives less.
  order by asked.asked_at desc, asked.member_id is not null, asked.passed_by is not null limit 1
$$;

create function internal.saved_login_asker(p_work_session uuid) returns text
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_space uuid; v_to uuid := p_work_session; v_by timestamptz := 'infinity'; asked record;
begin
  -- A chat turn's token names the member who asked. A guest's turn names nobody and gets no browser.
  if p_work_session is null then return 'launcher'; end if;
  select e.space_id into v_space from public.entities e
   where e.id = p_work_session and e.kind = 'work_session' and internal.is_space_member(e.space_id);
  if v_space is null then return 'outsider'; end if;
  -- Two agents can write back and forth for long between two words from a person.
  for hop in 1..200 loop
    select * into asked from internal.saved_login_request(v_to, v_by);
    if asked.passed_by is null then
      return case when asked.member_id is null then 'outsider'
                  when asked.member_id = internal.current_member_id(v_space) then 'launcher' else 'member' end;
    end if;
    v_to := asked.passed_by; v_by := asked.asked_at;
  end loop;
  return 'outsider';
end
$$;

-- The WhatsApp group its person can be sent a link in, and their last message there to
-- quote: the group they wrote in last, else one the session answers.
create function internal.saved_login_group(p_work_session uuid) returns jsonb
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select jsonb_build_object('bridgeId', b.entity_id, 'replyTo', asked.message_id)
    from public.bridges b
    left join lateral (
      select m.entity_id as message_id, m.created_at
        from public.session_bridge_origins o join public.messages m on m.entity_id = o.message_id
       where o.holder_id = p_work_session and o.bridge_id = b.entity_id and m.author_id = internal.current_member_id(b.space_id)
       order by m.created_at desc limit 1) asked on true
   where b.provider = 'whatsapp' and b.ended_at is null and b.paused_at is null and internal.is_space_member(b.space_id)
     and (b.target_id = p_work_session
          or exists (select 1 from public.session_bridge_origins o where o.holder_id = p_work_session and o.bridge_id = b.entity_id))
   order by asked.created_at desc nulls last, b.target_id = p_work_session desc, b.entity_id limit 1
$$;

-- p_work_session: the session the server resolved from the token; null for a chat turn.
create function internal.saved_login_agent(p_space uuid, p_work_session uuid) returns uuid
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_kind text := coalesce(internal.claim_text('tm8.auth_kind'), ''); v_account uuid;
begin
  perform internal.require_space_member(p_space);
  if v_kind not in ('agent', 'agent_runtime') or coalesce(internal.claim_text('tm8.via_link'), '') <> ''
     or (v_kind = 'agent' and not exists (
       select 1 from public.work_sessions ws join public.entities e on e.id = ws.entity_id
        where ws.entity_id = p_work_session and ws.session_kind = 'agent' and e.space_id = p_space)) then
    raise exception 'a saved login is used by an agent, in its own space' using errcode = '42501',
      detail = jsonb_build_object('reason', 'agent_session_required')::text;
  end if;
  if internal.saved_login_asker(p_work_session) = 'outsider' then
    raise exception 'this agent was last asked by someone outside the space, or it cannot be told by whom' using errcode = '42501',
      detail = jsonb_build_object('reason', 'asked_by_outsider')::text;
  end if;
  v_account := internal.current_account_id();
  if v_account is null then
    raise exception 'no active account for this identity' using errcode = '42501';
  end if;
  return v_account;
end
$$;

-- The owner's, or shared by an owner who is still here.
create function internal.saved_login_usable(l public.saved_logins, p_account uuid) returns boolean
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select p_account is not null
     and (l.owner_account_id = p_account or l.visibility = 'space')
     and exists (select 1 from public.accounts a
                   join public.members m on m.identity_id = a.identity_id and m.space_id = l.space_id and m.status = 'active'
                  where a.id = l.owner_account_id and a.status = 'active')
$$;

create function internal.saved_login_json(l public.saved_logins, p_account uuid) returns jsonb
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'id', l.id, 'label', l.label, 'site', l.site, 'username', l.username, 'visibility', l.visibility,
    'hasCodeKey', l.code_ciphertext is not null,
    'mine', l.owner_account_id = p_account,
    'canDelete', l.owner_account_id = p_account or internal.is_space_admin(l.space_id),
    'ownerName', (select m.display_name from public.accounts a join public.members m on m.identity_id = a.identity_id
                   where a.id = l.owner_account_id and m.space_id = l.space_id limit 1),
    'createdAt', l.created_at, 'updatedAt', l.updated_at, 'lastUsedAt', l.last_used_at,
    'uses', coalesce((
      select jsonb_agg(jsonb_build_object('at', u.used_at, 'outcome', u.outcome, 'by', u.name,
                                          'workSessionId', u.work_session_id, 'chatId', u.chat_id) order by u.used_at desc)
        from (select su.used_at, su.outcome, su.work_session_id, su.chat_id,
                     (select m.display_name from public.accounts a join public.members m on m.identity_id = a.identity_id
                       where a.id = su.account_id and m.space_id = l.space_id limit 1) as name
                from public.saved_login_uses su
               where su.login_id = l.id and (l.owner_account_id = p_account or su.account_id = p_account)
               order by su.used_at desc limit 5) u), '[]'::jsonb))
$$;

-- -----------------------------------------------------------------------------
-- 3. The doors a person uses.
-- -----------------------------------------------------------------------------
create function public.list_saved_logins(p_space uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_person(p_space);
begin
  return coalesce((
    select jsonb_agg(internal.saved_login_json(l, v_account)
                     order by (l.owner_account_id = v_account) desc, lower(l.label), l.id)
      from public.saved_logins l
     where l.space_id = p_space and internal.saved_login_usable(l, v_account)), '[]'::jsonb);
end
$$;

-- What the server needs before it can seal: the owner, and the row this would replace.
create function public.prepare_saved_login(p_space uuid, p_site text, p_username text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_person(p_space);
begin
  return jsonb_build_object('spaceId', p_space, 'ownerAccountId', v_account, 'loginId', (
    select l.id from public.saved_logins l
     where l.space_id = p_space and l.owner_account_id = v_account and l.site = p_site
       and lower(l.username) = lower(btrim(p_username))));
end
$$;

-- Adds a login, or saves a new password over the caller's own one for the same
-- site and username. A null label, visibility or two-step key leaves what is there.
create function public.save_saved_login(
  p_login uuid, p_space uuid, p_site text, p_username text, p_label text, p_visibility text, p_key_id text,
  p_password_ciphertext bytea, p_password_nonce bytea, p_code_ciphertext bytea default null, p_code_nonce bytea default null
) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_person(p_space); l public.saved_logins;
begin
  update public.saved_logins set
    username = btrim(p_username), label = coalesce(nullif(btrim(p_label), ''), label),
    visibility = coalesce(p_visibility, visibility), key_id = p_key_id,
    password_ciphertext = p_password_ciphertext, password_nonce = p_password_nonce,
    code_ciphertext = coalesce(p_code_ciphertext, code_ciphertext), code_nonce = coalesce(p_code_nonce, code_nonce),
    updated_at = now(), password_saved_at = now()
   where id = p_login and space_id = p_space and owner_account_id = v_account
     and site = p_site and lower(username) = lower(btrim(p_username))
  returning * into l;
  if l.id is null then
    perform pg_advisory_xact_lock(hashtextextended('saved-logins:' || p_space || ':' || v_account, 0));
    if (select count(*) from public.saved_logins where space_id = p_space and owner_account_id = v_account) >= 200 then
      raise exception 'you have 200 saved logins here; delete one first' using errcode = '53400',
        detail = jsonb_build_object('reason', 'too_many_logins')::text;
    end if;
    insert into public.saved_logins(id, space_id, owner_account_id, site, username, label, visibility, key_id,
      password_ciphertext, password_nonce, code_ciphertext, code_nonce)
    values (p_login, p_space, v_account, p_site, btrim(p_username),
      coalesce(nullif(btrim(p_label), ''), left(replace(p_site, 'https://', ''), 80)), coalesce(p_visibility, 'private'), p_key_id,
      p_password_ciphertext, p_password_nonce, p_code_ciphertext, p_code_nonce)
    returning * into l;
  end if;
  return internal.saved_login_json(l, v_account);
end
$$;

-- The owner renames it, shares or unshares it, or forgets its two-step key.
create function public.update_saved_login(
  p_login uuid, p_label text default null, p_visibility text default null, p_forget_code_key boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare l public.saved_logins; v_account uuid;
begin
  select * into l from public.saved_logins where id = p_login for update;
  if l.id is null or not internal.is_space_member(l.space_id) then
    raise exception 'saved login not found' using errcode = 'P0002';
  end if;
  v_account := internal.saved_login_person(l.space_id);
  -- Someone else's private login is not there at all, as far as the caller is told.
  if l.owner_account_id <> v_account then
    if not internal.saved_login_usable(l, v_account) then
      raise exception 'saved login not found' using errcode = 'P0002';
    end if;
    raise exception 'only its owner can change a saved login' using errcode = '42501';
  end if;
  update public.saved_logins set
    label = coalesce(nullif(btrim(p_label), ''), label), visibility = coalesce(p_visibility, visibility),
    code_ciphertext = case when p_forget_code_key then null else code_ciphertext end,
    code_nonce = case when p_forget_code_key then null else code_nonce end,
    updated_at = now()
   where id = l.id returning * into l;
  return internal.saved_login_json(l, v_account);
end
$$;

-- Its owner, or a space admin for one that is shared with the space. The row and
-- its sealed bytes are gone; the password still works at the site.
create function public.delete_saved_login(p_login uuid) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare l public.saved_logins; v_account uuid;
begin
  select * into l from public.saved_logins where id = p_login for update;
  if l.id is null or not internal.is_space_member(l.space_id) then
    raise exception 'saved login not found' using errcode = 'P0002';
  end if;
  v_account := internal.saved_login_person(l.space_id);
  if l.owner_account_id <> v_account and not (l.visibility = 'space' and internal.is_space_admin(l.space_id)) then
    if l.visibility <> 'space' then
      raise exception 'saved login not found' using errcode = 'P0002';
    end if;
    raise exception 'only its owner or a space admin can delete a saved login' using errcode = '42501';
  end if;
  delete from public.saved_logins where id = l.id;
  return jsonb_build_object('id', l.id, 'deleted', true);
end
$$;

-- A link a session's agent sent them was answered. The server checks whose link it was.
create function public.answer_saved_login_link(p_space uuid, p_work_session uuid) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.saved_login_person(p_space);
  insert into public.saved_login_answers(work_session_id, member_id)
  select ws.entity_id, internal.current_member_id(p_space)
    from public.work_sessions ws join public.entities e on e.id = ws.entity_id
   where ws.entity_id = p_work_session and ws.session_kind = 'agent' and e.space_id = p_space
  on conflict (work_session_id) do update set member_id = excluded.member_id, answered_at = now();
end
$$;

-- -----------------------------------------------------------------------------
-- 4. The doors an agent's browser uses, through the server.
-- -----------------------------------------------------------------------------
create function public.find_saved_logins(p_space uuid, p_site text, p_work_session uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_agent(p_space, p_work_session); v_asker text := internal.saved_login_asker(p_work_session);
begin
  return jsonb_build_object('askedBy', v_asker, 'logins', coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'label', l.label, 'username', l.username, 'mine', l.owner_account_id = v_account)
                     order by (l.owner_account_id = v_account) desc, l.last_used_at desc nulls last, l.id)
      from public.saved_logins l
     where l.space_id = p_space and l.site = p_site and internal.saved_login_usable(l, v_account)
       and (v_asker = 'launcher' or l.visibility = 'space')), '[]'::jsonb));
end
$$;

-- Hands the sealed password to the server for one sign-in, and records that it did.
create function public.use_saved_login(
  p_space uuid, p_login uuid, p_site text, p_work_session uuid default null, p_chat uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_agent(p_space, p_work_session); l public.saved_logins; v_use uuid;
begin
  -- The lock makes the two limits below exact under concurrent use.
  select * into l from public.saved_logins where id = p_login and space_id = p_space for update;
  -- One answer for "no such login", "not yours" and "another site": nothing to probe with.
  if l.id is null or l.site is distinct from p_site or not internal.saved_login_usable(l, v_account)
     or (l.visibility <> 'space' and internal.saved_login_asker(p_work_session) <> 'launcher') then
    raise exception 'no saved login for this site' using errcode = 'P0002';
  end if;
  if (select count(*) from public.saved_login_uses u where u.login_id = l.id and u.used_at > now() - interval '1 hour') >= 20 then
    raise exception 'this login was used 20 times in the last hour' using errcode = '53400',
      detail = jsonb_build_object('reason', 'too_many_uses')::text;
  end if;
  if (select count(*) filter (where recent.outcome = 'not_signed_in') from (
        select u.outcome from public.saved_login_uses u
         where u.login_id = l.id and u.used_at > l.password_saved_at
         order by u.used_at desc limit 3) recent) = 3 then
    raise exception 'this login failed 3 times in a row' using errcode = '53400',
      detail = jsonb_build_object('reason', 'login_failing')::text;
  end if;
  delete from public.saved_login_uses where login_id = l.id and used_at < now() - interval '90 days';
  insert into public.saved_login_uses(login_id, account_id, work_session_id, chat_id)
  values (l.id, v_account, p_work_session, p_chat) returning id into v_use;
  update public.saved_logins set last_used_at = now() where id = l.id;
  return jsonb_build_object('useId', v_use, 'loginId', l.id, 'spaceId', l.space_id, 'ownerAccountId', l.owner_account_id,
    'site', l.site, 'label', l.label, 'username', l.username, 'keyId', l.key_id, 'hasCodeKey', l.code_ciphertext is not null,
    'ciphertext', encode(l.password_ciphertext, 'base64'), 'nonce', encode(l.password_nonce, 'base64'));
end
$$;

-- The sealed two-step key, for a sign-in this same account began in the last ten minutes.
create function public.use_saved_login_code_key(p_space uuid, p_use uuid, p_work_session uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_agent(p_space, p_work_session); l public.saved_logins;
begin
  select sl.* into l from public.saved_login_uses u join public.saved_logins sl on sl.id = u.login_id
   where u.id = p_use and u.account_id = v_account and u.work_session_id is not distinct from p_work_session
     and u.outcome in ('filled', 'needs_code') and u.used_at > now() - interval '10 minutes' and sl.space_id = p_space;
  if l.id is null or l.code_ciphertext is null or not internal.saved_login_usable(l, v_account) then
    raise exception 'no two-step key for this sign-in' using errcode = 'P0002';
  end if;
  return jsonb_build_object('loginId', l.id, 'spaceId', l.space_id, 'ownerAccountId', l.owner_account_id, 'site', l.site,
    'keyId', l.key_id, 'ciphertext', encode(l.code_ciphertext, 'base64'), 'nonce', encode(l.code_nonce, 'base64'));
end
$$;

-- What became of it. Only the account that began the use, and only until it is settled.
create function public.finish_saved_login_use(p_space uuid, p_use uuid, p_outcome text, p_work_session uuid default null) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare v_account uuid := internal.saved_login_agent(p_space, p_work_session);
begin
  if p_outcome is null or p_outcome not in ('signed_in', 'not_signed_in', 'needs_code', 'refused') then
    raise exception 'unknown outcome' using errcode = '22023';
  end if;
  update public.saved_login_uses u set outcome = p_outcome
    from public.saved_logins l
   where u.id = p_use and l.id = u.login_id and l.space_id = p_space
     and u.account_id = v_account and u.outcome in ('filled', 'needs_code');
  return found;
end
$$;

-- -----------------------------------------------------------------------------
-- 5. A member who leaves the space takes their logins with them.
-- -----------------------------------------------------------------------------
create function internal.drop_saved_logins_of_member() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  delete from public.saved_logins l using public.accounts a
   where a.identity_id = old.identity_id and l.owner_account_id = a.id and l.space_id = old.space_id;
  return null;
end
$$;
create trigger members_drop_saved_logins after update of status on public.members
  for each row when (old.status = 'active' and new.status is distinct from 'active')
  execute function internal.drop_saved_logins_of_member();

-- -----------------------------------------------------------------------------
-- 6. A WhatsApp chat's agent can open a browser at all.
--
-- The server marks a bridge ready for browsing when its WhatsApp runtime says
-- hello, and looked the bridges up with a plain select as the bridges worker.
-- That claim names no identity, so row security hid every row: no bridge was ever
-- ready and every chat's browser was refused (0 of 2,351 jobs on the first node,
-- 2026-12-07 to 12-22). This is that lookup, behind the worker's own check.
-- -----------------------------------------------------------------------------
create function internal.bridge_ids_on_connections(p_connections uuid[]) returns setof uuid
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  return query select b.entity_id from public.bridges b where b.connection_id = any(p_connections) and b.ended_at is null;
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Grants: the doors to the app role, and nothing to anyone else.
-- -----------------------------------------------------------------------------
revoke all on function
  internal.saved_login_person(uuid), internal.saved_login_sender(uuid), internal.saved_login_message(public.messages, uuid),
  internal.saved_login_request(uuid, timestamptz), internal.saved_login_asker(uuid), internal.saved_login_group(uuid),
  internal.saved_login_agent(uuid, uuid),
  internal.bridge_ids_on_connections(uuid[]), internal.saved_login_usable(public.saved_logins, uuid), internal.saved_login_json(public.saved_logins, uuid),
  internal.drop_saved_logins_of_member(),
  public.list_saved_logins(uuid), public.prepare_saved_login(uuid, text, text),
  public.save_saved_login(uuid, uuid, text, text, text, text, text, bytea, bytea, bytea, bytea),
  public.update_saved_login(uuid, text, text, boolean), public.delete_saved_login(uuid), public.answer_saved_login_link(uuid, uuid),
  public.find_saved_logins(uuid, text, uuid), public.use_saved_login(uuid, uuid, text, uuid, uuid),
  public.use_saved_login_code_key(uuid, uuid, uuid), public.finish_saved_login_use(uuid, uuid, text, uuid)
  from public;
grant execute on function
  internal.saved_login_asker(uuid), internal.saved_login_group(uuid), internal.bridge_ids_on_connections(uuid[]),
  public.list_saved_logins(uuid), public.prepare_saved_login(uuid, text, text),
  public.save_saved_login(uuid, uuid, text, text, text, text, text, bytea, bytea, bytea, bytea),
  public.update_saved_login(uuid, text, text, boolean), public.delete_saved_login(uuid), public.answer_saved_login_link(uuid, uuid),
  public.find_saved_logins(uuid, text, uuid), public.use_saved_login(uuid, uuid, text, uuid, uuid),
  public.use_saved_login_code_key(uuid, uuid, uuid), public.finish_saved_login_use(uuid, uuid, text, uuid)
  to tm8_app;

analyze public.saved_logins, public.saved_login_uses, public.saved_login_answers;
reset role;
