import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRemoteLaunchConfig, remoteBindingAuthorizer, type RemoteLaunchConfig } from '../src/browser/remote-cli.js';
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'remote-config-test-')); dirs.push(dir);
  const binding = {taskId:'task-12345',sessionId:'session-12345',ownerId:'owner-12345'};
  const config: RemoteLaunchConfig = {transport:'remote',binding,expiresAt:new Date(Date.now()+600_000).toISOString(),endpoint:{url:'wss://browser.example/cdp',headers:{Authorization:'synthetic-only'},allowedOrigins:['wss://browser.example']},publicOrigins:['https://example.com'],publicEgressEnforced:true,authorization:{url:'https://browser.example/authorize',headers:{Authorization:'synthetic-only'}}};
  const path=join(dir,'config.json'); const text=JSON.stringify(config); writeFileSync(path,text,{mode:0o600});
  const env={TM8_BROWSER_ALLOWED_HOSTS:JSON.stringify(['example.com']),TM8_GENERAL_BROWSER:'1',TM8_GENERAL_BROWSER_READONLY:'1',TM8_BROWSER_CONFIG_PATH:path,TM8_BROWSER_CONFIG_SHA256:createHash('sha256').update(text).digest('hex'),TM8_BROWSER_TASK_ID:binding.taskId,TM8_BROWSER_SESSION_ID:binding.sessionId,TM8_BROWSER_OWNER_ID:binding.ownerId};
  return {dir,path,env,config};
}
describe('trusted remote launch boundary',() => {
  it('requires both switches, matching task binding, private file and pinned bytes',() => {
    const f=fixture(); expect(readRemoteLaunchConfig(f.env)).toEqual(f.config);
    expect(() => readRemoteLaunchConfig({...f.env,TM8_GENERAL_BROWSER:'0'})).toThrow(/blocked/);
    expect(() => readRemoteLaunchConfig({...f.env,TM8_BROWSER_OWNER_ID:'other'})).toThrow(/blocked/);
    expect(() => readRemoteLaunchConfig({...f.env,TM8_BROWSER_ALLOWED_HOSTS:JSON.stringify(['other.example'])})).toThrow(/blocked/);
    chmodSync(f.path,0o644); expect(() => readRemoteLaunchConfig(f.env)).toThrow(/blocked/);
    chmodSync(f.path,0o600); writeFileSync(f.path,'{}'); expect(() => readRemoteLaunchConfig(f.env)).toThrow(/blocked/);
  });
  it('defaults to local only with a protected authenticated proxy configuration',() => {
    const f=fixture(); delete f.config.transport;
    const save=()=>{const text=JSON.stringify(f.config);writeFileSync(f.path,text);f.env.TM8_BROWSER_CONFIG_SHA256=createHash('sha256').update(text).digest('hex');};
    save(); expect(()=>readRemoteLaunchConfig(f.env)).toThrow(/blocked/);
    f.config.local={proxyServer:'http://user:synthetic@127.0.0.1:43210'};save();expect(readRemoteLaunchConfig(f.env).transport).toBeUndefined();
    for(const proxyServer of ['http://127.0.0.1:43210','http://user:synthetic@other.example:43210']) {
      f.config.local={proxyServer};save();expect(()=>readRemoteLaunchConfig(f.env)).toThrow(/blocked/);
    }
  });
  it('rejects symlinks, expiration and external authorization endpoints',() => {
    const f=fixture(); symlinkSync(f.path,join(f.dir,'link'));
    expect(() => readRemoteLaunchConfig({...f.env,TM8_BROWSER_CONFIG_PATH:join(f.dir,'link')})).toThrow(/blocked/);
    expect(() => readRemoteLaunchConfig(f.env,Date.now()+700_000)).toThrow(/blocked/);
    f.config.authorization.url='https://untrusted.example/authorize';const text=JSON.stringify(f.config);writeFileSync(f.path,text);f.env.TM8_BROWSER_CONFIG_SHA256=createHash('sha256').update(text).digest('hex');
    expect(() => readRemoteLaunchConfig(f.env)).toThrow(/blocked/);
  });
  it('requires live exact lease authorization and refuses revocation/config replacement',async() => {
    const f=fixture(); let allowed=true; let calls=0;
    const request:typeof fetch=async(url,init) => {calls++;expect(url).toBe(f.config.authorization.url);expect(init?.redirect).toBe('error');expect(JSON.parse(init?.body as string)).toEqual({binding:f.config.binding});return new Response(JSON.stringify({ok:allowed,binding:f.config.binding,expiresAt:f.config.expiresAt}));};
    const auth=remoteBindingAuthorizer(f.env,f.config,request);
    expect(await auth(f.config.binding)).toBe(true);allowed=false;expect(await auth(f.config.binding)).toBe(false);
    expect(await auth({...f.config.binding,taskId:'wrong'})).toBe(false);expect(calls).toBe(2);
    writeFileSync(f.path,'{}');expect(await auth(f.config.binding)).toBe(false);expect(calls).toBe(2);
  });
  it('fails closed on oversized, malformed, wrong-binding and failed gateway responses',async() => {
    const f=fixture();
    for(const result of [new Response('invalid'),new Response('x'.repeat(8200)),new Response(JSON.stringify({ok:true,binding:{},expiresAt:f.config.expiresAt})),new Response('',{status:403})]) {
      expect(await remoteBindingAuthorizer(f.env,f.config,async()=>result)(f.config.binding)).toBe(false);
    }
    expect(await remoteBindingAuthorizer(f.env,f.config,async()=>{throw new Error('secret-url');})(f.config.binding)).toBe(false);
  });
});
