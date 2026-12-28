-- =============================================================================
-- 494 — Bridges: approving a campaign post by a quoted WhatsApp reply.
--
-- Task 01a2b1b5-912b (parent 01a2b1a7-c17c, design doc 01a2b1b0-fc0f, option A).
-- Service: packages/server/src/bridges/post-approvals/. Off unless
-- TM8_BRIDGE_POST_APPROVALS=1. Two new tables and new doors; no existing table,
-- column or constraint changes. Two existing doors are replaced, same signatures:
-- bridge_runtime_inbound_change (§5, one check added) and internal.bridge_post_notice
-- (§6, one lock added).
--
-- WHAT THIS FILE DOES
--   §1  public.bridge_post_approval_policies: who besides the key owner may
--       approve posts made with one Buffer key, (tool, credential) -> policy.
--       No row means owner_only; that default lives HERE only (fail closed).
--       Written only by bridge_post_approval_policy_set: a human session whose
--       member is the binding's bound_by NOW. No grants to tm8_app.
--   §2  public.bridge_post_approvals: one card per post version. Never holds a
--       token: the approval is a row state the posting tool consumes once.
--   §3  Who may approve: internal.post_approval_refusal() checks the CURRENT
--       binding and the CURRENT policy each time it is asked (answer and
--       consume), so a new key, a new owner or a narrower policy voids an
--       approval that has not been used yet.
--   §4  The doors.
--         bridge_post_approval_open        a running tool run opens a card
--         bridge_post_approval_media       a picture or film notice before it
--         bridge_post_approval_set_notice  the card / confirmation message ids
--         bridge_post_approval_answer      a quoted reply, inside the inbound tx
--         bridge_post_approval_edited      an edit of a message that approved
--         bridge_post_approval_get         a run of the same tool reads it
--         bridge_post_approval_consume     single use, by a run of the same tool
--         bridge_post_approval_policy_set  the key owner, by hand
--         bridge_post_approval_policy_get  the key owner and the tool's runs
--
-- WHO COUNTS (every one is a reason code the chat is told):
--   forwarded, bot, own_number (fromMe or the connection's own self_ids),
--   not_linked (no code/invite link), asserted_link (an admin's claim only),
--   no_phone_number (WhatsApp gave no phone number for the sender),
--   not_member, key_changed, not_allowed / wrong_chat (policy), runtime_outdated, and the card states:
--   superseded, expired, already_approved, stopped, change_requested, used.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- §1. The policy.
-- -----------------------------------------------------------------------------
create table public.bridge_post_approval_policies (
  tool_id        uuid not null references public.tools(entity_id) on delete cascade,
  credential_id  uuid not null references public.space_credentials(id) on delete cascade,
  policy         text not null check (policy in ('owner_only', 'named', 'any_linked_human')),
  member_ids     uuid[] not null default '{}',
  -- The one chat cards may go to (the "Post approvals" group). Cards elsewhere are refused.
  bridge_id      uuid not null references public.bridges(entity_id) on delete cascade,
  set_by         uuid not null references public.entities(id),
  set_at         timestamptz not null default now(),
  primary key (tool_id, credential_id),
  check (policy = 'named' or cardinality(member_ids) = 0),
  check (cardinality(member_ids) <= 50)
);
alter table public.bridge_post_approval_policies enable row level security;
revoke all on public.bridge_post_approval_policies from public;
comment on table public.bridge_post_approval_policies is
  '494: who besides the Buffer key owner may approve campaign posts by WhatsApp. No row = owner_only. '
  'Written only by bridge_post_approval_policy_set (a human session of the binding''s bound_by).';

-- -----------------------------------------------------------------------------
-- §2. The cards.
-- -----------------------------------------------------------------------------
create table public.bridge_post_approvals (
  id                       uuid primary key,
  space_id                 uuid not null references public.spaces(id) on delete cascade,
  bridge_id                uuid not null references public.bridges(entity_id) on delete cascade,
  tool_id                  uuid not null references public.tools(entity_id) on delete cascade,
  opened_by_run_id         uuid not null references public.entities(id) on delete cascade,
  -- The binding as it was when the card was made; it must still be so.
  credential_id            uuid not null references public.space_credentials(id) on delete cascade,
  owner_member_id          uuid not null references public.entities(id) on delete cascade,
  post_key                 text not null check (char_length(post_key) between 1 and 200),
  code                     text not null check (code ~ '^P[0-9]{1,4}-[0-9A-F]{4}$'),
  -- What the card shows, the post fingerprint and the Buffer draft; the digest hashes all three.
  card                     jsonb not null check (jsonb_typeof(card) = 'object'),
  fingerprint              text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  draft_id                 text not null check (char_length(draft_id) between 1 and 128),
  digest                   text not null check (digest ~ '^[0-9a-f]{64}$'),
  publish_at               timestamptz not null,
  expires_at               timestamptz not null,
  notice_message_id        uuid references public.messages(entity_id) on delete set null,
  confirmation_message_id  uuid references public.messages(entity_id) on delete set null,
  status                   text not null default 'open'
                             check (status in ('open', 'approved', 'change_requested', 'stopped', 'superseded', 'voided', 'used')),
  void_reason              text,
  approved_by_member_id    uuid references public.entities(id) on delete set null,
  approved_by_link_id      uuid references public.bridge_identity_links(id) on delete set null,
  approved_by_external_id  text,
  answer_external_id       text,
  approved_at              timestamptz,
  change_request           text check (change_request is null or char_length(change_request) <= 2000),
  decided_by_member_id     uuid references public.entities(id) on delete set null,
  decided_at               timestamptz,
  -- A stop or change after the tool scheduled it: the tool takes it back from Buffer.
  late_request             text check (late_request in ('stop', 'change')),
  late_request_at          timestamptz,
  used_at                  timestamptz,
  used_by_run_id           uuid references public.entities(id) on delete set null,
  created_at               timestamptz not null default now(),
  check (status <> 'approved' or (approved_by_member_id is not null and approved_by_link_id is not null and approved_at is not null)),
  check (status <> 'used' or used_at is not null)
);
create index bridge_post_approvals_post_idx on public.bridge_post_approvals(tool_id, post_key) where status in ('open', 'approved');
create index bridge_post_approvals_notice_idx on public.bridge_post_approvals(notice_message_id) where notice_message_id is not null;
create index bridge_post_approvals_confirm_idx on public.bridge_post_approvals(confirmation_message_id) where confirmation_message_id is not null;
create index bridge_post_approvals_answer_idx on public.bridge_post_approvals(bridge_id, answer_external_id) where answer_external_id is not null;
alter table public.bridge_post_approvals enable row level security;
revoke all on public.bridge_post_approvals from public;
comment on table public.bridge_post_approvals is
  '494: a campaign post card sent over a bridge; approved by a quoted reply of a code-linked human '
  'allowed by the key owner''s policy, used once by a run of the same tool.';

create or replace function internal.post_approval_json(a public.bridge_post_approvals) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', a.id, 'bridgeId', a.bridge_id, 'toolId', a.tool_id, 'postKey', a.post_key, 'code', a.code,
    'fingerprint', a.fingerprint, 'draftId', a.draft_id, 'digest', a.digest,
    'publishAt', a.publish_at, 'expiresAt', a.expires_at, 'ownerMemberId', a.owner_member_id,
    'noticeMessageId', a.notice_message_id, 'confirmationMessageId', a.confirmation_message_id,
    'status', case when a.status in ('open', 'approved') and a.expires_at <= now() then 'expired' else a.status end,
    'voidReason', a.void_reason,
    'approvedByMemberId', a.approved_by_member_id, 'approvedByLinkId', a.approved_by_link_id,
    'approvedAt', a.approved_at, 'changeRequest', a.change_request,
    'decidedByMemberId', a.decided_by_member_id, 'decidedAt', a.decided_at,
    'lateRequest', a.late_request, 'lateRequestAt', a.late_request_at,
    'usedAt', a.used_at, 'usedByRunId', a.used_by_run_id, 'createdAt', a.created_at))
    -- The card as stored, its null fields kept: the tool compares it field for field.
    || jsonb_build_object('card', a.card);
$$;
revoke all on function internal.post_approval_json(public.bridge_post_approvals) from public;

-- The caller's tool run: the agent token a running tool was given binds
-- work_session_id to its own tool session (packages/server/src/tools/runtime.ts).
-- A person, a chat agent or an exited run is refused.
create or replace function internal.post_approval_caller_run() returns public.work_sessions
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare w public.work_sessions;
begin
  select ws.* into w from public.auth_sessions s
    join public.work_sessions ws on ws.entity_id = s.work_session_id
    join public.entities e on e.id = ws.entity_id and e.deleted_at is null
   where s.id = nullif(internal.claim_text('tm8.auth_session_id'), '')::uuid
     and s.kind = 'agent' and s.revoked_at is null and s.expires_at > now()
     and internal.claim_text('tm8.auth_kind') = 'agent'
     and ws.session_kind = 'tool' and ws.tool_state = 'running';
  if w.entity_id is null then
    raise exception 'only a running tool run may use post approvals' using errcode = '42501',
      detail = jsonb_build_object('reason', 'tool_run_only')::text;
  end if;
  return w;
end
$$;
revoke all on function internal.post_approval_caller_run() from public;

-- The run's Buffer key and who bound it: (credential, bound_by), or nulls when
-- the key was passed in for this run only (nobody stands behind it).
create or replace function internal.post_approval_run_binding(w public.work_sessions, out credential_id uuid, out owner_member_id uuid)
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare used text := w.tool_inputs #>> '{buffer_key,secret}';
begin
  if used is null or used !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return; end if;
  select b.credential_id, b.bound_by into credential_id, owner_member_id
    from public.tool_secret_bindings b
    join public.members m on m.entity_id = b.bound_by and m.status = 'active'
    join public.entities me on me.id = m.entity_id and me.deleted_at is null
   where b.tool_id = w.tool_id and b.input_name = 'buffer_key' and b.credential_id = used::uuid;
end
$$;
revoke all on function internal.post_approval_run_binding(public.work_sessions) from public;

-- -----------------------------------------------------------------------------
-- §3. Who may decide, read again at every answer and every consume.
-- Null: p_member may approve this card now. Else the reason code.
-- -----------------------------------------------------------------------------
create or replace function internal.post_approval_refusal(a public.bridge_post_approvals, p_member uuid)
returns text language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  bind public.tool_secret_bindings;
  pol public.bridge_post_approval_policies;
begin
  select * into bind from public.tool_secret_bindings where tool_id = a.tool_id and input_name = 'buffer_key';
  if bind.tool_id is null or bind.credential_id <> a.credential_id or bind.bound_by <> a.owner_member_id
     or not exists (select 1 from public.members m join public.entities e on e.id = m.entity_id and e.deleted_at is null
                     where m.entity_id = a.owner_member_id and m.space_id = a.space_id and m.status = 'active') then
    return 'key_changed';
  end if;
  if not exists (select 1 from public.members m join public.entities e on e.id = m.entity_id and e.deleted_at is null
                  where m.entity_id = p_member and m.space_id = a.space_id and m.status = 'active') then
    return 'not_member';
  end if;
  if p_member = a.owner_member_id then
    select * into pol from public.bridge_post_approval_policies where tool_id = a.tool_id and credential_id = a.credential_id
       and set_by = bind.bound_by;
    return case when pol.tool_id is not null and pol.bridge_id <> a.bridge_id then 'wrong_chat' end;
  end if;
  select * into pol from public.bridge_post_approval_policies where tool_id = a.tool_id and credential_id = a.credential_id
     and set_by = bind.bound_by;   -- a rule the current key owner did not set is no rule
  if pol.tool_id is not null and pol.bridge_id <> a.bridge_id then return 'wrong_chat'; end if;
  -- No row is owner_only: the one place that default is written.
  if pol.tool_id is null or pol.policy = 'owner_only' then return 'not_allowed'; end if;
  if pol.policy = 'named' and not (p_member = any(pol.member_ids)) then return 'not_allowed'; end if;
  return null;   -- named and listed, or any_linked_human (the link was checked by the caller)
end
$$;
revoke all on function internal.post_approval_refusal(public.bridge_post_approvals, uuid) from public;

-- -----------------------------------------------------------------------------
-- §4. The doors.
-- -----------------------------------------------------------------------------

-- p: {id, bridgeId, postKey, code, card, fingerprint, draftId, digest, publishAt}
-- The service validated the shape, computed the digest and the code; this door
-- holds what only the database knows: the caller is a running run of the tool,
-- its key is bound by a live member (the owner), the bridge is a live WhatsApp
-- group of the same space, and the time still allows an approval.
create or replace function public.bridge_post_approval_open(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  w public.work_sessions;
  run_e public.entities;
  bind record;
  b public.bridges;
  a public.bridge_post_approvals;
  publish timestamptz := (p ->> 'publishAt')::timestamptz;
  until timestamptz;
begin
  w := internal.post_approval_caller_run();
  select * into run_e from public.entities where id = w.entity_id;
  select * into bind from internal.post_approval_run_binding(w);
  if bind.credential_id is null then
    raise exception 'this run has no saved Buffer key with a person behind it' using errcode = '22023',
      detail = jsonb_build_object('reason', 'key_not_saved')::text;
  end if;
  select br.* into b from public.bridges br join public.entities e on e.id = br.entity_id and e.deleted_at is null
   where br.entity_id = (p ->> 'bridgeId')::uuid and br.ended_at is null;
  if b.entity_id is null or b.space_id <> run_e.space_id then
    raise exception 'bridge not found' using errcode = 'P0002';
  end if;
  if b.provider <> 'whatsapp' or b.paused_at is not null or b.policy ->> 'direction' = 'in' then
    raise exception 'this bridge cannot carry post approvals' using errcode = '22023',
      detail = jsonb_build_object('reason', 'bridge_cannot_post')::text;
  end if;
  if not exists (select 1 from public.bridge_post_approval_policies pol
                  where pol.tool_id = w.tool_id and pol.credential_id = bind.credential_id
                    and pol.set_by = bind.owner_member_id and pol.bridge_id = b.entity_id) then
    raise exception 'cards go only to the approval chat the key owner named' using errcode = '22023',
      detail = jsonb_build_object('reason', 'not_the_approval_chat')::text;
  end if;
  -- Every file the card lists is shown, in order, and nothing else (M3).
  if coalesce((select jsonb_agg(lower(f.checksum_sha256) order by x.ord)
                 from jsonb_array_elements_text(coalesce(p -> 'fileIds', '[]'::jsonb)) with ordinality x(id, ord)
                 join public.files f on f.entity_id = x.id::uuid
                 join public.entities fe on fe.id = f.entity_id and fe.deleted_at is null and fe.space_id = b.space_id),
              '[]'::jsonb) <> coalesce(p #> '{card,files}', '[]'::jsonb)
     or jsonb_array_length(coalesce(p -> 'fileIds', '[]'::jsonb)) <> jsonb_array_length(coalesce(p #> '{card,files}', '[]'::jsonb)) then
    raise exception 'the files shown must be exactly the files on the card, in order' using errcode = '22023',
      detail = jsonb_build_object('reason', 'files_not_shown')::text;
  end if;
  until := least(now() + interval '24 hours', publish - interval '15 minutes');
  if until <= now() + interval '1 minute' then
    raise exception 'too late to approve: the post goes out in less than 16 minutes' using errcode = '22023',
      detail = jsonb_build_object('reason', 'too_late')::text;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('post-approval:' || w.tool_id || ':' || (p ->> 'postKey'), 0));
  -- Only the latest card of a post can be approved.
  update public.bridge_post_approvals set status = 'superseded', void_reason = 'new_card'
   where tool_id = w.tool_id and post_key = p ->> 'postKey' and status in ('open', 'approved', 'change_requested');
  insert into public.bridge_post_approvals(id, space_id, bridge_id, tool_id, opened_by_run_id, credential_id, owner_member_id,
    post_key, code, card, fingerprint, draft_id, digest, publish_at, expires_at)
  values ((p ->> 'id')::uuid, b.space_id, b.entity_id, w.tool_id, w.entity_id, bind.credential_id, bind.owner_member_id,
    p ->> 'postKey', p ->> 'code', p -> 'card', p ->> 'fingerprint', p ->> 'draftId', p ->> 'digest', publish, until)
  returning * into a;
  return internal.post_approval_json(a);
end
$$;
revoke all on function public.bridge_post_approval_open(jsonb) from public;
grant execute on function public.bridge_post_approval_open(jsonb) to tm8_app;

-- A picture or film of the card, posted before it as a notice with one file.
-- The file must be a finalized file of the card's space whose sha256 the card
-- lists (so what is shown is what the fingerprint covers).
create or replace function public.bridge_post_approval_media(p_id uuid, p_file uuid, p_caption text)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  a public.bridge_post_approvals;
  b public.bridges;
  f public.files;
  anchor uuid;
  anchor_e public.entities;
  msg uuid;
  att jsonb;
  key text := 'post-approval:' || p_id || ':media:' || p_file;
  n public.bridge_notices;
  body text := left(btrim(coalesce(p_caption, '')), 900);
begin
  perform internal.require_bridges_worker();
  select * into a from public.bridge_post_approvals where id = p_id;
  if a.id is null then raise exception 'post approval not found' using errcode = 'P0002'; end if;
  select f0.* into f from public.files f0 join public.entities e on e.id = f0.entity_id and e.deleted_at is null
   where f0.entity_id = p_file and e.space_id = a.space_id and f0.checksum_sha256 is not null;
  if f.entity_id is null or not (a.card -> 'files' ? lower(f.checksum_sha256)) then
    raise exception 'that file is not one the card lists' using errcode = '22023',
      detail = jsonb_build_object('reason', 'file_not_on_card')::text;
  end if;
  perform 1 from public.bridges where entity_id = a.bridge_id for key share;   -- as internal.bridge_post_notice (§6)
  perform pg_advisory_xact_lock(hashtextextended('bridge-notice:' || key, 0));
  select * into n from public.bridge_notices where idempotency_key = key;
  if n.message_id is not null then return jsonb_build_object('messageId', n.message_id, 'replayed', true); end if;
  select * into b from public.bridges where entity_id = a.bridge_id;
  anchor := internal.bridge_log_anchor(b);
  select * into anchor_e from public.entities where id = anchor;
  att := jsonb_build_array(jsonb_build_object('fileEntityId', f.entity_id, 'name', f.name, 'mime', f.mime_type));
  if body = '' then body := a.code; end if;
  msg := internal.new_id();
  insert into public.entities(id, space_id, kind, parent_id, position, created_by, visibility)
  values (msg, b.space_id, 'message', null, null, b.entity_id, anchor_e.visibility);
  insert into public.messages(entity_id, anchor_id, author_id, body, attachments, message_batch_id)
  values (msg, anchor, b.entity_id, body, att, 'bridge-notice:' || key);
  insert into public.bridge_notices(idempotency_key, bridge_id, message_id) values (key, b.entity_id, msg);
  return jsonb_build_object('messageId', msg, 'delivery', internal.bridge_outbox_enqueue(b.entity_id, msg, 'send',
    jsonb_build_object('text', internal.bridge_signed(b, b.entity_id, null, 'notice', body), 'files', att),
    jsonb_build_object('poster', 'notice')));
end
$$;
revoke all on function public.bridge_post_approval_media(uuid, uuid, text) from public;
grant execute on function public.bridge_post_approval_media(uuid, uuid, text) to tm8_app;

create or replace function public.bridge_post_approval_set_notice(p_id uuid, p_kind text, p_message uuid) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  if p_kind = 'card' then
    update public.bridge_post_approvals set notice_message_id = p_message where id = p_id and notice_message_id is null;
  elsif p_kind = 'confirmation' then
    update public.bridge_post_approvals set confirmation_message_id = p_message where id = p_id;
  else
    raise exception 'card or confirmation' using errcode = '22023';
  end if;
end
$$;
revoke all on function public.bridge_post_approval_set_notice(uuid, text, uuid) from public;
grant execute on function public.bridge_post_approval_set_notice(uuid, text, uuid) to tm8_app;

-- A reply quoting a card (or its confirmation), inside the inbound transaction,
-- before the message is stored. p_verb: approve | stop | change. Reads the
-- FRAME as first received (never a stored copy, which an edit may change).
-- Null: the message quotes no card of THIS bridge (a card forwarded to another
-- chat is not found there). Otherwise {outcome, reason?, approval, memberId?, name?}:
--   outcome approved | stopped | change_requested | late_request | refused
create or replace function public.bridge_post_approval_answer(p_bridge uuid, p_frame jsonb, p_verb text, p_text text)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  b public.bridges;
  conn public.bridge_connections;
  a public.bridge_post_approvals;
  quoted uuid;
  reply_ext text := p_frame #>> '{replyTo,externalMessageId}';
  sender text := p_frame #>> '{sender,externalId}';
  alt text := p_frame #>> '{sender,altId}';
  ids text[];
  pn text;
  link public.bridge_identity_links;
  member uuid;
  who text;
  refusal text;
  allowed boolean;
  st text;
begin
  perform internal.require_bridges_worker_or_runtime();
  if p_verb not in ('approve', 'stop', 'change') then
    raise exception 'approve, stop or change' using errcode = '22023';
  end if;
  if reply_ext is null then return null; end if;
  -- The bridge row first, as bridge_runtime_inbound (413) locks it: one lock order for both.
  select * into b from public.bridges where entity_id = p_bridge for update;
  select o.message_id into quoted from public.message_origins o
   where o.bridge_id = p_bridge and o.external_message_id = reply_ext and o.direction = 'out' limit 1;
  if quoted is null then return null; end if;
  select * into a from public.bridge_post_approvals
   where bridge_id = p_bridge and (notice_message_id = quoted or confirmation_message_id = quoted)
   for update;
  if a.id is null then return null; end if;
  select * into conn from public.bridge_connections where id = b.connection_id;

  -- Who sent it. Each refusal names its reason; nothing changes.
  -- A runtime that does not say whether a message was forwarded is too old to trust (it always says so now).
  if jsonb_typeof(p_frame -> 'edit') = 'object' then refusal := 'edited';
  elsif jsonb_typeof(p_frame -> 'forwarded') is distinct from 'boolean' then refusal := 'runtime_outdated';
  elsif (p_frame ->> 'forwarded')::boolean then refusal := 'forwarded';
  elsif coalesce((p_frame #>> '{sender,bot}')::boolean, false) then refusal := 'bot';
  elsif coalesce((p_frame #>> '{sender,fromMe}')::boolean, false) or sender is null then refusal := 'own_number';
  end if;
  if refusal is null then
    ids := array_remove(array[sender, alt], null) || coalesce((select bp.alt_external_ids from public.bridge_participants bp
                                                    where bp.bridge_id = p_bridge and bp.external_id = sender), '{}');
    if conn.self_ids && ids then refusal := 'own_number'; end if;
  end if;
  if refusal is null then
    -- A code or invite link only (space_id null): an admin's assertion never counts, even beside one.
    select * into link from public.bridge_identity_links l
     where l.provider = 'whatsapp' and l.external_id = any(ids) and l.revoked_at is null
       and l.space_id is null and l.method in ('code', 'invite')
     order by l.verified_at limit 1;
    if link.id is null then
      refusal := case when exists (select 1 from public.bridge_identity_links l where l.provider = 'whatsapp'
                                     and l.external_id = any(ids) and l.revoked_at is null and l.space_id is not null)
                      then 'asserted_link' else 'not_linked' end;
    end if;
  end if;
  if refusal is null then
    -- Pinned to a phone number: the link is on it, or on the LID WhatsApp paired with it in this frame.
    -- The phone number comes from THIS frame (WhatsApp's own pairing), and the link is on it or on the frame's LID.
    select x into pn from unnest(array_remove(array[sender, alt], null)) x where x like '%@s.whatsapp.net' limit 1;
    if pn is null or not (link.external_id = pn or (link.external_id like '%@lid' and link.external_id in (sender, alt))) then
      refusal := 'no_phone_number';
    end if;
  end if;
  if refusal is null then
    select m.entity_id, coalesce(nullif(m.display_name, ''), up.display_name, 'a member') into member, who
      from public.members m join public.entities e on e.id = m.entity_id and e.deleted_at is null
      left join public.user_profiles up on up.identity_id = m.identity_id
     where m.space_id = b.space_id and m.identity_id = link.identity_id and m.status = 'active'
     limit 1;
    if member is null then refusal := 'not_member'; end if;
  end if;
  if refusal is null then
    -- Stop and change follow the same rule: anyone who may approve now (the key owner always may).
    refusal := internal.post_approval_refusal(a, member);
  end if;
  if refusal is not null then
    return jsonb_build_object('outcome', 'refused', 'reason', refusal, 'approval', internal.post_approval_json(a));
  end if;

  st := case when a.status in ('open', 'approved') and a.expires_at <= now() then 'expired' else a.status end;
  if p_verb = 'approve' then
    if st <> 'open' then
      return jsonb_build_object('outcome', 'refused',
        'reason', case st when 'approved' then 'already_approved' else st end, 'approval', internal.post_approval_json(a));
    end if;
    update public.bridge_post_approvals
       set status = 'approved', approved_by_member_id = member, approved_by_link_id = link.id,
           approved_by_external_id = pn, answer_external_id = p_frame ->> 'externalMessageId', approved_at = now()
     where id = a.id returning * into a;
    return jsonb_build_object('outcome', 'approved', 'approval', internal.post_approval_json(a), 'memberId', member, 'name', who);
  end if;
  if st in ('open', 'approved') then
    update public.bridge_post_approvals
       set status = case p_verb when 'stop' then 'stopped' else 'change_requested' end,
           change_request = case when p_verb = 'change' then left(p_text, 2000) end,
           decided_by_member_id = member, decided_at = now()
     where id = a.id returning * into a;
    return jsonb_build_object('outcome', case p_verb when 'stop' then 'stopped' else 'change_requested' end,
      'approval', internal.post_approval_json(a), 'memberId', member, 'name', who);
  end if;
  if st = 'used' then
    update public.bridge_post_approvals
       set late_request = p_verb, late_request_at = now(), decided_by_member_id = member, decided_at = now(),
           change_request = case when p_verb = 'change' then left(p_text, 2000) else change_request end
     where id = a.id returning * into a;
    return jsonb_build_object('outcome', 'late_request', 'approval', internal.post_approval_json(a), 'memberId', member, 'name', who);
  end if;
  return jsonb_build_object('outcome', 'refused', 'reason', st, 'approval', internal.post_approval_json(a));
end
$$;
revoke all on function public.bridge_post_approval_answer(uuid, jsonb, text, text) from public;
grant execute on function public.bridge_post_approval_answer(uuid, jsonb, text, text) to tm8_app;

-- The message that approved was edited: the edit may mean "I changed my mind",
-- so an approval not used yet is void. Answers the voided card, or null.
create or replace function public.bridge_post_approval_edited(p_bridge uuid, p_ext text, p_deleted boolean default false) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare a public.bridge_post_approvals;
begin
  perform internal.require_bridges_worker_or_runtime();
  update public.bridge_post_approvals set status = 'voided', void_reason = case when p_deleted then 'answer_deleted' else 'answer_edited' end
   where bridge_id = p_bridge and answer_external_id = p_ext and status = 'approved'
  returning * into a;
  if a.id is null then return null; end if;
  return internal.post_approval_json(a);
end
$$;
revoke all on function public.bridge_post_approval_edited(uuid, text, boolean) from public;
grant execute on function public.bridge_post_approval_edited(uuid, text, boolean) to tm8_app;

-- A run of the same tool reads a card (a later run schedules what an earlier one asked).
create or replace function public.bridge_post_approval_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare w public.work_sessions; a public.bridge_post_approvals;
begin
  w := internal.post_approval_caller_run();
  select * into a from public.bridge_post_approvals where id = p_id and tool_id = w.tool_id;
  if a.id is null then raise exception 'post approval not found' using errcode = 'P0002'; end if;
  return internal.post_approval_json(a);
end
$$;
revoke all on function public.bridge_post_approval_get(uuid) from public;
grant execute on function public.bridge_post_approval_get(uuid) to tm8_app;

-- Single use. One locked statement decides and spends. The caller is a running
-- run of the same tool using the same saved key; the digest (recomputed by the
-- service from what the tool sends NOW) must be the card's; the approver must
-- still be allowed by the CURRENT binding, policy and link. A refusal spends nothing.
create or replace function public.bridge_post_approval_consume(p_id uuid, p_digest text) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  w public.work_sessions;
  bind record;
  a public.bridge_post_approvals;
  refusal text;
begin
  w := internal.post_approval_caller_run();
  select * into a from public.bridge_post_approvals where id = p_id and tool_id = w.tool_id for update;
  if a.id is null then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  select * into bind from internal.post_approval_run_binding(w);
  if bind.credential_id is distinct from a.credential_id or bind.owner_member_id is distinct from a.owner_member_id then
    return jsonb_build_object('ok', false, 'reason', 'key_changed', 'approval', internal.post_approval_json(a));
  end if;
  if a.status <> 'approved' then
    return jsonb_build_object('ok', false, 'reason', case a.status when 'open' then 'not_approved' else a.status end,
      'approval', internal.post_approval_json(a));
  end if;
  if a.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired', 'approval', internal.post_approval_json(a));
  end if;
  if a.digest <> lower(coalesce(p_digest, '')) then
    return jsonb_build_object('ok', false, 'reason', 'post_changed', 'approval', internal.post_approval_json(a));
  end if;
  if not exists (select 1 from public.bridge_identity_links l where l.id = a.approved_by_link_id and l.revoked_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'link_revoked', 'approval', internal.post_approval_json(a));
  end if;
  refusal := internal.post_approval_refusal(a, a.approved_by_member_id);
  if refusal is not null then
    return jsonb_build_object('ok', false, 'reason', refusal, 'approval', internal.post_approval_json(a));
  end if;
  update public.bridge_post_approvals set status = 'used', used_at = now(), used_by_run_id = w.entity_id
   where id = a.id returning * into a;
  return jsonb_build_object('ok', true, 'approval', internal.post_approval_json(a));
end
$$;
revoke all on function public.bridge_post_approval_consume(uuid, text) from public;
grant execute on function public.bridge_post_approval_consume(uuid, text) to tm8_app;

-- The key owner sets who may approve. A person at a keyboard (browser or cli),
-- who is the member that bound the tool's Buffer key NOW. Agents, tool runs and
-- the bridge runtime are refused by require_human_auth_kind.
create or replace function public.bridge_post_approval_policy_set(p_tool uuid, p_policy text, p_members uuid[], p_bridge uuid)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  bind public.tool_secret_bindings;
  tool_space uuid;
  me uuid;
  pol public.bridge_post_approval_policies;
  ms uuid[] := coalesce(p_members, '{}');
begin
  perform internal.require_human_auth_kind();
  -- A tool run a person started holds a 'cli' token (323): tool code never sets the rule.
  if exists (select 1 from public.auth_sessions s where s.id = nullif(internal.claim_text('tm8.auth_session_id'), '')::uuid
              and s.work_session_id is not null) then
    raise exception 'a tool run cannot set who approves' using errcode = '42501',
      detail = jsonb_build_object('reason', 'not_key_owner')::text;
  end if;
  select e.space_id into tool_space from public.entities e where e.id = p_tool and e.kind = 'tool' and e.deleted_at is null;
  select * into bind from public.tool_secret_bindings where tool_id = p_tool and input_name = 'buffer_key';
  me := internal.current_member_id(tool_space);
  if tool_space is null or bind.tool_id is null or me is null or bind.bound_by <> me then
    raise exception 'only the person who saved the Buffer key may set who approves' using errcode = '42501',
      detail = jsonb_build_object('reason', 'not_key_owner')::text;
  end if;
  if not exists (select 1 from public.bridges br join public.entities be on be.id = br.entity_id and be.deleted_at is null
                  where br.entity_id = p_bridge and br.space_id = tool_space and br.provider = 'whatsapp' and br.ended_at is null) then
    raise exception 'the approval chat must be a live WhatsApp bridge of this space' using errcode = '22023',
      detail = jsonb_build_object('reason', 'bad_bridge')::text;
  end if;
  if p_policy not in ('owner_only', 'named', 'any_linked_human') then
    raise exception 'policy is owner_only, named or any_linked_human' using errcode = '22023',
      detail = jsonb_build_object('reason', 'bad_policy')::text;
  end if;
  if p_policy <> 'named' and cardinality(ms) > 0 then
    raise exception 'only a named policy lists members' using errcode = '22023',
      detail = jsonb_build_object('reason', 'bad_members')::text;
  end if;
  if exists (select 1 from unnest(ms) x where not exists (
       select 1 from public.members m join public.entities e on e.id = m.entity_id and e.deleted_at is null
        where m.entity_id = x and m.space_id = tool_space and m.status = 'active')) then
    raise exception 'every named approver is an active member of this space' using errcode = '22023',
      detail = jsonb_build_object('reason', 'bad_members')::text;
  end if;
  insert into public.bridge_post_approval_policies(tool_id, credential_id, policy, member_ids, bridge_id, set_by, set_at)
  values (p_tool, bind.credential_id, p_policy, (select coalesce(array_agg(distinct x), '{}') from unnest(ms) x), p_bridge, me, now())
  on conflict (tool_id, credential_id) do update
    set policy = excluded.policy, member_ids = excluded.member_ids, bridge_id = excluded.bridge_id,
        set_by = excluded.set_by, set_at = excluded.set_at
  returning * into pol;
  return jsonb_build_object('toolId', pol.tool_id, 'credentialId', pol.credential_id, 'policy', pol.policy,
    'memberIds', to_jsonb(pol.member_ids), 'bridgeId', pol.bridge_id, 'setBy', pol.set_by, 'setAt', pol.set_at, 'spaceId', tool_space,
    -- The chats this tool's cards went to: each is told the rule changed.
    'bridgeIds', coalesce((select jsonb_agg(distinct x.bridge_id) from public.bridge_post_approvals x
                            where x.tool_id = p_tool and x.created_at > now() - interval '30 days'), '[]'::jsonb)
                 || jsonb_build_array(p_bridge));
end
$$;
revoke all on function public.bridge_post_approval_policy_set(uuid, text, uuid[], uuid) from public;
grant execute on function public.bridge_post_approval_policy_set(uuid, text, uuid[], uuid) to tm8_app;

-- What the policy is now: the key owner (a person) or a run of the tool.
create or replace function public.bridge_post_approval_policy_get(p_tool uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  bind public.tool_secret_bindings;
  tool_space uuid;
  pol public.bridge_post_approval_policies;
  w public.work_sessions;
begin
  select e.space_id into tool_space from public.entities e where e.id = p_tool and e.kind = 'tool' and e.deleted_at is null;
  select * into bind from public.tool_secret_bindings where tool_id = p_tool and input_name = 'buffer_key';
  if internal.claim_text('tm8.auth_kind') in ('browser', 'cli') then
    if tool_space is null or bind.tool_id is null or internal.current_member_id(tool_space) is distinct from bind.bound_by then
      raise exception 'only the key owner may read this' using errcode = '42501',
        detail = jsonb_build_object('reason', 'not_key_owner')::text;
    end if;
  else
    w := internal.post_approval_caller_run();
    if w.tool_id <> p_tool then raise exception 'post approval policy not found' using errcode = 'P0002'; end if;
  end if;
  if bind.tool_id is null then return jsonb_build_object('toolId', p_tool, 'policy', 'owner_only', 'memberIds', '[]'::jsonb); end if;
  select * into pol from public.bridge_post_approval_policies where tool_id = p_tool and credential_id = bind.credential_id
     and set_by = bind.bound_by;
  return jsonb_strip_nulls(jsonb_build_object('toolId', p_tool, 'credentialId', bind.credential_id, 'ownerMemberId', bind.bound_by,
    'policy', coalesce(pol.policy, 'owner_only'), 'memberIds', to_jsonb(coalesce(pol.member_ids, '{}')), 'bridgeId', pol.bridge_id,
    'setBy', pol.set_by, 'setAt', pol.set_at));
end
$$;
revoke all on function public.bridge_post_approval_policy_get(uuid) from public;
grant execute on function public.bridge_post_approval_policy_get(uuid) to tm8_app;

-- -----------------------------------------------------------------------------
-- §6. Notices take the bridge row first (398's door, one lock added).
-- -----------------------------------------------------------------------------
create or replace function internal.bridge_post_notice(p_bridge uuid, p_text text, p_reply_to uuid, p_key text)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare b public.bridges; n public.bridge_notices; anchor uuid; anchor_e public.entities; parent_row public.messages;
        msg uuid; delivery jsonb; body text := left(btrim(coalesce(p_text, '')), 9990);
begin
  perform internal.require_bridges_worker();
  if body = '' then raise exception 'a notice needs text' using errcode = '22023'; end if;
  -- 494: the bridge row before the chat's anchor, the order bridge_runtime_inbound (413) takes them in, so a
  -- notice and a burst of inbound replies on one chat queue instead of deadlocking.
  perform 1 from public.bridges where entity_id = p_bridge for key share;
  perform pg_advisory_xact_lock(hashtextextended('bridge-notice:' || p_key, 0));
  select * into n from public.bridge_notices where idempotency_key = p_key;
  if n.message_id is not null then
    select coalesce(
      (select jsonb_build_object('status', 'pending', 'outboxId', ob.id) from public.bridge_outbox ob
        where ob.message_id = n.message_id and ob.kind = 'send'),
      (select jsonb_strip_nulls(jsonb_build_object('status', 'refused', 'reason', r.reason, 'retryAfterMs', r.retry_after_ms))
         from public.bridge_delivery_refusals r where r.message_id = n.message_id)) into delivery;
    return jsonb_build_object('messageId', n.message_id, 'delivery', delivery, 'replayed', true);
  end if;
  select * into b from public.bridges where entity_id = p_bridge;
  if b.entity_id is null then raise exception 'bridge not found' using errcode = 'P0002'; end if;
  anchor := internal.bridge_log_anchor(b);
  select * into anchor_e from public.entities where id = anchor;
  if p_reply_to is not null then
    select * into parent_row from public.messages where entity_id = p_reply_to and anchor_id = anchor;
  end if;
  msg := internal.new_id();
  insert into public.entities(id, space_id, kind, parent_id, position, created_by, visibility)
  values (msg, b.space_id, 'message', parent_row.entity_id, null, b.entity_id, anchor_e.visibility);
  insert into public.messages(entity_id, anchor_id, root_message_id, author_id, body, message_batch_id)
  values (msg, anchor, case when parent_row.entity_id is not null then coalesce(parent_row.root_message_id, parent_row.entity_id) end,
          b.entity_id, body, 'bridge-notice:' || p_key);
  insert into public.bridge_notices(idempotency_key, bridge_id, message_id) values (p_key, b.entity_id, msg);
  delivery := internal.bridge_outbox_enqueue(b.entity_id, msg, 'send',
    jsonb_strip_nulls(jsonb_build_object('text', internal.bridge_signed(b, b.entity_id, null, 'notice', body),
      'replyTo', case when parent_row.entity_id is not null then internal.bridge_quote_ref(parent_row.entity_id) end)),
    jsonb_strip_nulls(jsonb_build_object('poster', 'notice',
      'replyToExternalId', case when parent_row.entity_id is not null then (internal.bridge_origin_of(parent_row.entity_id)).external_message_id end)));
  return jsonb_build_object('messageId', msg, 'delivery', delivery);
end
$$;
revoke all on function internal.bridge_post_notice(uuid, text, uuid, text) from public;
grant execute on function internal.bridge_post_notice(uuid, text, uuid, text) to tm8_app;

-- -----------------------------------------------------------------------------
-- §5. Changes at the provider are the sender's own (443's door, one check added).
-- -----------------------------------------------------------------------------
create or replace function public.bridge_runtime_inbound_change(p_frame jsonb) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  conn public.bridge_connections;
  b public.bridges;
  ext text := p_frame ->> 'externalMessageId';
  conv text := p_frame ->> 'conversationId';
  deleting boolean := coalesce((p_frame ->> 'deleted')::boolean, false);
  v_body text := coalesce(p_frame ->> 'body', '');
  log_id uuid;
  ids uuid[];
  n integer;
  author text;
  sender_ids text[];
begin
  perform internal.bridge_runtime_session();
  if ext is null or conv is null or char_length(ext) > 256 then
    raise exception 'inbound needs a conversationId and an externalMessageId' using errcode = '22023';
  end if;
  if not deleting and jsonb_typeof(p_frame -> 'edit') is distinct from 'object' then
    raise exception 'an inbound change is an edit or a delete' using errcode = '22023';
  end if;
  select * into conn from public.bridge_connections where id = (p_frame ->> 'connectionId')::uuid;
  if conn.id is null or conn.status = 'removed' then
    return jsonb_build_object('status', 'refused', 'reason', 'unknown_connection');
  end if;
  -- A paused bridge still mirrors a delete (retention); an ended one is history.
  select br.* into b from public.bridges br join public.entities e on e.id = br.entity_id and e.deleted_at is null
   where br.connection_id = conn.id and br.external_conversation_id = conv and br.ended_at is null;
  if b.entity_id is null then
    update public.bridge_connections
       set allowlist_dirty = true,
           runtime_counters = jsonb_set(coalesce(runtime_counters, '{}'::jsonb), '{serverRefused}',
             to_jsonb(coalesce((runtime_counters ->> 'serverRefused')::integer, 0) + 1))
     where id = conn.id;
    return jsonb_build_object('status', 'refused', 'reason', 'not_on_allowlist');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('bridge-in:' || b.entity_id || ':' || ext, 0));
  select message_id into log_id from public.message_origins
   where bridge_id = b.entity_id and external_message_id = ext and direction = 'in';
  if log_id is null then
    return jsonb_build_object('status', 'ignored', 'reason', 'unknown_message', 'bridgeId', b.entity_id);
  end if;
  -- 494: on WhatsApp, only the message's own sender changes it. The frame's sender ids (and what this bridge
  -- knows of them) must include the sender the original was stored with; otherwise nothing changes. Slack
  -- enforces its own author-or-admin rule on signed events, and an app's message there has no sender at all.
  select o.external_sender_id into author from public.message_origins o where o.message_id = log_id;
  if b.provider = 'whatsapp' then
  sender_ids := array_remove(array[p_frame #>> '{sender,externalId}', p_frame #>> '{sender,altId}'], null)
      || coalesce((select bp.alt_external_ids from public.bridge_participants bp
                    where bp.bridge_id = b.entity_id and bp.external_id = p_frame #>> '{sender,externalId}'), '{}');
  if author is null or not (author = any(sender_ids) or exists (
       select 1 from public.bridge_participants bp
        where bp.bridge_id = b.entity_id and bp.external_id = author and bp.alt_external_ids && sender_ids)) then
    return jsonb_build_object('status', 'refused', 'reason', 'not_author', 'bridgeId', b.entity_id);
  end if;
  end if;
  -- The log copy and every routed copy of it (one batch).
  select array_agg(m.entity_id) into ids from public.messages m
   where m.entity_id = log_id or m.message_batch_id = 'bridge-in:' || b.entity_id || ':' || ext;

  if deleting then
    -- The copies stay, as tombstones the log shows ('[deleted]', redacted_at),
    -- so a thread keeps its root; their words are gone (review #1505 finding 6).
    update public.messages
       set body = '[deleted]', mentions = '[]'::jsonb, attachments = '[]'::jsonb, redacted_at = now()
     where entity_id = any(ids) and redacted_at is null;
    get diagnostics n = row_count;
    -- The replayable event log held the words too (every message.created and
    -- message.updated event carries the row): scrubbed the same way.
    update public.workspace_events
       set payload = payload || jsonb_build_object('body', '[deleted]', 'mentions', '[]'::jsonb, 'attachments', '[]'::jsonb)
     where space_id = b.space_id and event_type in ('message.created', 'message.updated')
       and subject_ids && ids and payload ? 'body' and payload ->> 'body' <> '[deleted]';
    update public.workspace_events
       set payload = payload || jsonb_build_object('body', '[deleted]', 'mentions', '[]'::jsonb, 'attachments', '[]'::jsonb)
     where space_id = b.space_id and event_type in ('message.created', 'message.updated') and subject_ids is null
       and payload ->> 'entity_id' = any(ids::text[]) and payload ? 'body' and payload ->> 'body' <> '[deleted]';
    -- Its files go with it, and nothing still waiting is fetched, delivered or answered.
    update public.entities set deleted_at = now(), updated_at = now()
     where id in (select file_id from public.bridge_media where message_id = log_id and file_id is not null)
       and deleted_at is null;
    delete from public.bridge_media where message_id = log_id and status in ('pending', 'fetching', 'failed');
    update public.session_message_deliveries
       set status = 'cancelled', failure_reason = 'message_deleted', settled_at = now()
     where message_id = any(ids) and status = 'pending';
    -- The outbox's quotes of it (a reaction's target, an answer's replyTo) lose
    -- its words too (rows from before 443's no-quote trigger, or another provider).
    update public.bridge_outbox
       set payload = payload #- '{target,text}' #- '{target,message}' #- '{replyTo,text}' #- '{replyTo,message}'
     where bridge_id = b.entity_id
       and (payload #>> '{target,externalMessageId}' = ext or payload #>> '{replyTo,externalMessageId}' = ext)
       and (payload #> '{target,text}' is not null or payload #> '{target,message}' is not null
            or payload #> '{replyTo,text}' is not null or payload #> '{replyTo,message}' is not null);
    -- A chat turn queued on a routed copy is withdrawn (a running one finishes).
    delete from public.chat_turns where user_message_id = any(ids) and state = 'queued';
    update public.message_origins set sender_display = null, media = null where message_id = log_id;
    return jsonb_build_object('status', 'deleted', 'messageId', log_id, 'bridgeId', b.entity_id, 'copies', n);
  end if;

  if v_body = '' then
    v_body := coalesce((select string_agg(coalesce(m ->> 'caption', '[' || coalesce(m ->> 'kind', 'media') || ']'), E'\n')
                        from jsonb_array_elements(coalesce(p_frame -> 'media', '[]'::jsonb)) m), '');
  end if;
  if v_body = '' then v_body := '[message]'; end if;
  v_body := left(v_body, 10000);
  update public.messages set body = v_body
   where entity_id = any(ids) and redacted_at is null and messages.body is distinct from v_body;
  get diagnostics n = row_count;
  return jsonb_build_object('status', 'edited', 'messageId', log_id, 'bridgeId', b.entity_id, 'copies', n);
end
$$;
revoke all on function public.bridge_runtime_inbound_change(jsonb) from public;
grant execute on function public.bridge_runtime_inbound_change(jsonb) to tm8_app;

reset role;

analyze public.bridge_post_approvals;
analyze public.bridge_post_approval_policies;
