import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';

const URL = 'postgres://tm8@127.0.0.1:55532/a2_full';
const victim = randomUUID(), stranger = randomUUID(), space = randomUUID(), otherSpace = randomUUID();
const item = randomUUID(), approval = randomUUID(), passkey = randomUUID(), session = randomUUID();
const at = '2026-12-05T09:00:00.000Z';
const tables = ['items', 'secret_versions', 'broker_policies', 'origin_bindings', 'grants', 'approvals',
  'operations', 'spend_requests', 'passkeys', 'vault_sessions', 'superseded_refresh', 'challenges',
  'recovery_codes', 'enrollment_codes', 'capture_links', 'deletion_ledger', 'audit_events'];

async function transaction(work: (db: pg.Client) => Promise<void>) {
  const db = new pg.Client({ connectionString: URL });
  await db.connect(); await db.query('begin');
  try { await work(db); } finally { await db.query('rollback'); await db.end(); }
}
async function as(db: pg.Client, member: string, tenant = space) {
  await db.query('set local role tm8_vault_broker');
  await db.query("select set_config('vault.member_id',$1,true), set_config('vault.space_id',$2,true), set_config('vault.system_purpose','',true), set_config('vault.at',$3,true)", [member, tenant, at]);
}
async function refused(db: pg.Client, sql: string) {
  await db.query('savepoint refusal');
  let code: string | undefined;
  try { await db.query(sql); } catch (error) { code = (error as { code: string }).code; }
  await db.query('rollback to savepoint refusal');
  expect(code, sql).toBe('42501');
}
async function audit(db: pg.Client, n: number) {
  const body = JSON.stringify({ action: 'session.signed_in', actor: { kind: 'member', memberId: victim, sessionId: null, name: null },
    subjectMemberId: victim, spaceId: space, itemId: null, params: { n } });
  await db.query('select vault.append_audit($1,$2)', [body, at]);
}
async function seed(db: pg.Client) {
  await db.query(`insert into vault.items values ($1,$2,$3,1,'login','synthetic A2','active',null,
    array['https://vault.example.com'],false,'fixture',null,null,null,null,false,false,array['password'],1,$4,$4,null,null,'{}')`, [item, space, victim, at]);
  await db.query("insert into vault.secret_versions values ($1,1,'A256GCM','synthetic',decode('01','hex'),decode('02','hex'),decode('03','hex'),$2)", [item, at]);
  await db.query("insert into vault.broker_policies values ($1,1,'generic',null,array['api.example.com'],array['GET'],array['/'],4096,4096,'{}',$2,'{}')", [item, at]);
  await db.query("insert into vault.grants values ($1,$2,$3,'member',$4,'{}',null,$5,'{}',null,null)", [randomUUID(), item, space, randomUUID(), at]);
  await db.query(`insert into vault.approvals values ($1,$2,$3,$4,'spend','approved',true,repeat('a',64),'{}','{}',$4,
    null,'[]','{}',null,$5,$5,null,null,false,null,null)`, [approval, item, space, victim, at]);
  await db.query("insert into vault.operations values ($1,$2,$3,'fill',$4,repeat('a',64),'done','{}',null,'{}',$5,$5)", [randomUUID(), victim, space, item, at]);
  await db.query("insert into vault.spend_requests values ($1,$2,'synthetic merchant',100,'USD','synthetic','tier1',null,$3,null,null)", [approval, item, at]);
  await db.query("insert into vault.passkeys values ($1,$2,$3,'synthetic',0,'{}',false,'singleDevice',null,'synthetic',$4,null,null)", [passkey, victim, randomUUID(), at]);
  await db.query(`insert into vault.vault_sessions values ($1,$2,$3,null,repeat('b',64),repeat('c',64),1,$4,$4,$4,$4,$4,null,null)`, [session, victim, passkey, at]);
  await db.query("insert into vault.superseded_refresh values (repeat('d',64),$1)", [session]);
  await db.query("insert into vault.challenges values ($1,$2,'sign_in',null,null,'synthetic',null,$3,$3,null)", [randomUUID(), victim, at]);
  await db.query("insert into vault.recovery_codes values ($1,$2,'$argon2id$synthetic',$3,null)", [randomUUID(), victim, at]);
  await db.query("insert into vault.enrollment_codes values ($1,$2,$3,'$argon2id$synthetic',$4,'synthetic',$4,null)", [randomUUID(), victim, space, at]);
  await db.query("insert into vault.capture_links values ($1,$2,$3,'login','create',null,null,repeat('e',64),'synthetic',$4,$4,null,null,'{}')", [randomUUID(), victim, space, at]);
  await db.query("insert into vault.deletion_ledger values ($1,$2,$3,$4)", [item, space, victim, at]);
  await audit(db, 0);
}

describe('A2 independent DB probes after full migrations through 451', () => {
  it('applied 450 and 451; every vault role has exactly safe attributes', async () => transaction(async (db) => {
    expect((await db.query("select to_regprocedure('internal.vault_notify(uuid,uuid,text,uuid,jsonb,timestamp with time zone)') is not null as present")).rows[0].present).toBe(true);
    const roles = (await db.query("select rolname,rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,rolinherit from pg_roles where rolname in ('tm8_vault_owner','tm8_vault_broker','tm8_vault_audit_writer') order by 1")).rows;
    expect(roles).toHaveLength(3);
    for (const role of roles) expect(Object.entries(role).filter(([key]) => key !== 'rolname').map(([, value]) => value)).toEqual(Array(7).fill(false));
  }));

  it('tm8_app cannot reach vault via schema, relation, column, sequence or function, after 451', async () => transaction(async (db) => {
    expect((await db.query("select has_schema_privilege('tm8_app','vault','USAGE,CREATE') as reach")).rows[0].reach).toBe(false);
    const reach = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='vault' and
      ((c.relkind in ('r','p','v','m','f') and (has_table_privilege('tm8_app',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege('tm8_app',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
      or (c.relkind='S' and has_sequence_privilege('tm8_app',c.oid,'USAGE,SELECT,UPDATE')))`)).rows;
    expect(reach).toEqual([]);
    expect((await db.query("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='vault' and has_function_privilege('tm8_app',p.oid,'EXECUTE')")).rows).toEqual([]);
    await db.query('set local role tm8_app');
    await refused(db, 'select * from vault.items');
  }));

  it('every 450/451 security definer pins pg_temp last', async () => transaction(async (db) => {
    const functions = (await db.query("select p.proname,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and (n.nspname='vault' or (n.nspname='internal' and p.proname='vault_notify'))")).rows;
    expect(functions.length).toBeGreaterThan(7);
    for (const fn of functions) expect(fn.proconfig.find((v: string) => v.startsWith('search_path=')).split(',').at(-1).trim(), fn.proname).toBe('pg_temp');
  }));

  it('17 populated member-data tables hide all foreign rows, including same-space stranger and another space', async () => transaction(async (db) => {
    await seed(db);
    for (const table of tables) {
      expect((await db.query(`select relrowsecurity from pg_class where oid='vault.${table}'::regclass`)).rows[0].relrowsecurity, table).toBe(true);
      expect((await db.query(`select count(*)::int as n from vault.${table}`)).rows[0].n, `${table} positive seed`).toBeGreaterThan(0);
    }
    for (const [member, tenant] of [[stranger, space], [stranger, otherSpace]]) {
      await as(db, member, tenant);
      for (const table of tables) {
        expect((await db.query(`select count(*)::int as n from vault.${table}`)).rows[0].n, `${table} foreign rows`).toBe(0);
        if (table === 'audit_events') continue;
        expect((await db.query(`delete from vault.${table}`)).rowCount, `${table} foreign delete`).toBe(0);
      }
    }
  }));

  it('session_hashes inaccessible directly; intended definer works', async () => transaction(async (db) => {
    await seed(db); await as(db, stranger);
    await refused(db, 'select * from vault.session_hashes');
    expect((await db.query("select vault.hash_in_use(repeat('b',64)) as present")).rows[0].present).toBe(true);
    expect((await db.query("select vault.hash_in_use(repeat('f',64)) as present")).rows[0].present).toBe(false);
  }));

  it('audit UPDATE/DELETE/TRUNCATE refuse as broker, schema owner and superuser', async () => transaction(async (db) => {
    await audit(db, 0);
    for (const role of ['tm8_vault_broker', 'tm8_vault_owner', 'tm8']) {
      await db.query(`set local role ${role}`);
      for (const sql of ["update vault.audit_events set action='session.ended'", 'delete from vault.audit_events', 'truncate vault.audit_events']) await refused(db, sql);
    }
  }));

  it('A2-01 quantifies admitted audit_head cross-tenant leak: exact +3 and newest timestamp/hash', async () => transaction(async (db) => {
    await as(db, stranger, otherSpace);
    const before = (await db.query('select seq::int,hash,at from vault.audit_head')).rows[0];
    await db.query('reset role');
    for (let n=0;n<3;n++) await audit(db, n);
    await as(db, stranger, otherSpace);
    const after = (await db.query('select seq::int,hash,at from vault.audit_head')).rows[0];
    expect(after.seq - before.seq).toBe(3);
    expect(after.hash).not.toBe(before.hash);
    expect(new Date(after.at).toISOString()).toBe(at);
    expect((await db.query('select count(*)::int as n from vault.audit_events')).rows[0].n).toBe(0);
  }));
});
