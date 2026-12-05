import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimpleBrowserRuntime,checkPublicDestination } from '../src/browser/simple-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';
import { fixture } from './fixtures/simple-browser.js';
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
async function navigate(f:ReturnType<typeof fixture>){const runtime=await createSimpleBrowserRuntime(f.options);const result=await runtime.callTool('browser_navigate',{url:'https://example.com/'});expect(result.isError).not.toBe(true);return runtime;}
const policy={taskId:'session-12345678',allowedHosts:[],publicWeb:true};
describe('simple per-session runtime',()=>{
  it('defaults off, launches a fresh sandboxed JS context without proxy, and removes the profile',async()=>{
    const f=fixture();f.options.env={};await expect(createSimpleBrowserRuntime(f.options)).rejects.toThrow('disabled');expect(f.launch).not.toHaveBeenCalled();
    f.options.env.TM8_BROWSER_SIMPLE='1';const runtime=await navigate(f);
    const [profile,launch]=f.launch.mock.calls[0] as any;
    expect(launch).toMatchObject({chromiumSandbox:true,javaScriptEnabled:true,acceptDownloads:false,serviceWorkers:'block',permissions:[]});
    expect(launch.proxy).toBeUndefined();expect(launch.storageState).toBeUndefined();expect(launch.args).not.toContain('--no-sandbox');expect(existsSync(profile)).toBe(true);
    expect(Object.keys(launch.env).sort()).toEqual(['HOME','PATH']);await runtime.close();await runtime.close();expect(f.context.close).toHaveBeenCalledTimes(1);expect(existsSync(profile)).toBe(false);
  });
  it('supports search/select and stable DOM refs, masks values and refuses private typing before recording',async()=>{
    const f=fixture();const runtime=await navigate(f);const record=vi.spyOn(f.options.recorder,'write');
    const snap=await runtime.callTool('browser_snapshot',{});const text=JSON.stringify(snap);expect(text).toContain('[ref=e1]');expect(text).not.toContain('private-page-canary');expect(text).toContain('Private input');
    const before=record.mock.calls.length;
    for(const [target,value]of[['e2','hello'],['e1','OTP: 123456'],['e1','4111 1111 1111 1111']])expect((await runtime.callTool('browser_type',{target,text:value})).isError).toBe(true);
    expect(record).toHaveBeenCalledTimes(before);expect(f.pass.fill).not.toHaveBeenCalled();
    expect((await runtime.callTool('browser_type',{target:'e1',text:'window seats'})).isError).not.toBe(true);expect(f.search.fill).toHaveBeenCalledWith('window seats',{timeout:15000});
    expect((await runtime.callTool('browser_select_option',{target:'e4',values:['window']})).isError).not.toBe(true);expect(f.select.selectOption).toHaveBeenCalledWith(['window'],{timeout:15000});
    f.body('You searched window seats and private-page-canary');const hiddenSnapshot=JSON.stringify(await runtime.callTool('browser_snapshot',{}));expect(hiddenSnapshot).not.toContain('private-page-canary');expect(hiddenSnapshot).not.toContain('window seats');
    expect(readFileSync(join(f.dir,'actions.jsonl'),'utf8')).not.toContain('window seats');
    await runtime.callTool('browser_take_screenshot',{});expect(f.page.screenshot).toHaveBeenCalledWith({type:'png',mask:[f.inputLocator]});await runtime.close();
  });
  it('hides private page text and titles, masks the whole body and returns an uploadable masked file',async()=>{
    const f=fixture();const runtime=await navigate(f);f.body('Passport number\nA1234567');f.title('OTP: 123456');
    const snapshot=JSON.stringify(await runtime.callTool('browser_snapshot',{}));expect(snapshot).not.toContain('A1234567');expect(snapshot).not.toContain('123456');
    const screenshot=await runtime.callTool('browser_take_screenshot',{});expect(f.page.screenshot).toHaveBeenLastCalledWith({type:'png',mask:[f.bodyLocator]});
    expect(JSON.stringify(screenshot)).toContain('Masked screenshot file:');expect(readFileSync(join(f.dir,'actions.jsonl'),'utf8')).not.toContain('A1234567');await runtime.close();
  });
  it('refuses private-labelled controls before recording and never exposes redirected URL paths',async()=>{
    const f=fixture();const button=f.make('button','Pay card 4111 1111 1111 1111');const runtime=await navigate(f);const record=vi.spyOn(f.options.recorder,'write');
    expect((await runtime.callTool('browser_click',{target:'e5'})).isError).toBe(true);expect(button.click).not.toHaveBeenCalled();expect(record).not.toHaveBeenCalled();
    f.page.goto.mockImplementation(async()=>{});f.page.url=()=> 'https://example.com/private-path-canary';
    expect(JSON.stringify(await runtime.callTool('browser_snapshot',{}))).not.toContain('private-path-canary');await runtime.close();
  });
  it('takes a fresh DOM snapshot before payment and requires exact approved price',async()=>{
    const f=fixture();const consume=vi.fn(async()=>({ok:true as const,tokenId:'approved'}));f.options.verifier={consume};const runtime=await navigate(f);
    const first=await runtime.callTool('browser_click',{target:'e3'});expect(first.isError).toBe(true);expect(JSON.stringify(first)).toContain('approval_required');expect(f.pay.click).not.toHaveBeenCalled();
    const approval={summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD'};
    expect((await runtime.callTool('browser_click',{target:'e3',approval})).isError).toBe(true);expect(consume).not.toHaveBeenCalled();
    const allowed=await runtime.callTool('browser_click',{target:'e3',approval:{...approval,token:'tm8a_fake'}});expect(allowed.isError).not.toBe(true);expect(f.pay.click).toHaveBeenCalledTimes(1);expect(consume).toHaveBeenCalledTimes(1);
    expect((await runtime.callTool('browser_click',{target:'e3',approval:{...approval,token:'tm8a_fake'}})).isError).toBe(true);expect(f.pay.click).toHaveBeenCalledTimes(1);await runtime.close();
  });
  it('refuses ambiguous payable totals before consuming approval',async()=>{
    const f=fixture();const consume=vi.fn(async()=>({ok:true as const,tokenId:'approved'}));f.options.verifier={consume};const runtime=await navigate(f);
    f.body('Subtotal USD 12.00; Total USD 13.00');
    const result=await runtime.callTool('browser_click',{target:'e3',approval:{summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_fixture'}});
    expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('ambiguous_price');expect(consume).not.toHaveBeenCalled();expect(f.pay.click).not.toHaveBeenCalled();await runtime.close();
  });
  it('refuses action when the fresh review fails instead of using a previous ordinary label',async()=>{
    const f=fixture();const button=f.make('button','Continue');const runtime=await navigate(f);
    button.node.getAttribute=(key:string)=>key==='aria-label'?'Pay now':null;f.page.title=async()=>{throw new Error('observation unavailable');};
    expect(JSON.stringify(await runtime.callTool('browser_click',{target:'e5'}))).toContain('review_unavailable');expect(button.click).not.toHaveBeenCalled();await runtime.close();
  });
  it('gates implicit Enter submissions and refuses page changes during approval consumption',async()=>{
    const f=fixture();f.pay.node.isConnected=false;const runtime=await navigate(f);
    expect((await runtime.callTool('browser_type',{target:'e1',text:'ordinary value',submit:true})).isError).toBe(true);expect(f.search.press).not.toHaveBeenCalled();await runtime.close();
    const g=fixture();g.options.verifier={consume:vi.fn(async()=>{g.body('Example checkout USD 99.00');return {ok:true as const,tokenId:'race'};})};const paid=await navigate(g);
    const approval={summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_race'};
    expect(JSON.stringify(await paid.callTool('browser_click',{target:'e3',approval}))).toContain('approval_stale');expect(g.pay.click).not.toHaveBeenCalled();await paid.close();
  });
  it('refuses stale/selector refs, arbitrary tools and private network resolutions',async()=>{
    const f=fixture();const runtime=await navigate(f);f.search.node.isConnected=false;
    expect((await runtime.callTool('browser_click',{target:'e1'})).isError).toBe(true);expect((await runtime.callTool('browser_click',{target:'button'})).isError).toBe(true);
    expect((await runtime.callTool('browser_evaluate',{code:'secret'})).isError).toBe(true);
    const route=f.context.route.mock.calls[0][1];f.options.resolve=async()=>[{address:'127.0.0.1',family:4}];const request={request:()=>({url:()=> 'https://public.example/'}),continue:vi.fn(),abort:vi.fn(async()=>{})};await route(request);expect(request.abort).toHaveBeenCalled();expect(request.continue).not.toHaveBeenCalled();await runtime.close();
  });
  it('gates unlabeled native submit controls while permitting explicit search forms',async()=>{
    const f=fixture();const button=f.make('button','Continue',{type:'submit'});button.node.form={getAttribute:()=>null,querySelector:()=>null};
    const runtime=await navigate(f);expect((await runtime.callTool('browser_click',{target:'e5'})).isError).toBe(true);expect(button.click).not.toHaveBeenCalled();
    button.node.form.getAttribute=()=> 'search';
    expect((await runtime.callTool('browser_click',{target:'e5'})).isError).not.toBe(true);expect(button.click).toHaveBeenCalledTimes(1);await runtime.close();
  });
  it('refuses cardholder and expiry autocomplete fields before recording',async()=>{
    const f=fixture();const cardName=f.make('input','Name',{autocomplete:'cc-name'}),expiry=f.make('input','Expires',{autocomplete:'cc-exp'});const runtime=await navigate(f);const record=vi.spyOn(f.options.recorder,'write');
    for(const target of ['e5','e6'])expect((await runtime.callTool('browser_type',{target,text:'ordinary text'})).isError).toBe(true);
    expect(record).not.toHaveBeenCalled();expect(cardName.fill).not.toHaveBeenCalled();expect(expiry.fill).not.toHaveBeenCalled();await runtime.close();
  });
  it('refuses alternate activation keys and private URLs before recording',async()=>{
    const f=fixture();const runtime=await navigate(f);const record=vi.spyOn(f.options.recorder,'write');
    for(const key of ['Control+Enter','Space','Shift+Space'])expect((await runtime.callTool('browser_press_key',{target:'e3',key})).isError).toBe(true);
    expect((await runtime.callTool('browser_navigate',{url:'https://example.com/?otp=123456'})).isError).toBe(true);
    expect((await runtime.callTool('browser_click',{target:'e3',approval:{summary_lines:['passport: A1234567']}})).isError).toBe(true);
    expect(record).not.toHaveBeenCalled();expect(f.pay.press).not.toHaveBeenCalled();await runtime.close();
  });
  it('attempts profile removal and preserves cleanup failure across repeated close',async()=>{
    const f=fixture();const runtime=await navigate(f);const profile=(f.launch.mock.calls[0] as any)[0];f.context.close.mockRejectedValue(new Error('private diagnostic'));
    await expect(runtime.close()).rejects.toThrow(/^Simple browser cleanup unavailable$/);await expect(runtime.close()).rejects.toThrow(/^Simple browser cleanup unavailable$/);expect(existsSync(profile)).toBe(false);expect(f.context.close).toHaveBeenCalledTimes(1);
  });
  it('distinguishes missing binaries, libraries and sandbox failures without exposing diagnostics',async()=>{
    for(const [diagnostic,reason] of [['Executable does not exist at private-canary','executable is missing'],['sandbox user namespace EPERM private-canary','sandbox/user namespaces are blocked'],['error while loading shared libraries: private-canary','system libraries are missing']]) {
      const f=fixture();f.launch.mockRejectedValue(new Error(diagnostic));
      const error=await createSimpleBrowserRuntime(f.options).then(()=>{throw new Error('Unexpected successful launch');},e=>e as Error);
      expect(error.message).toContain(reason);expect(error.message).toContain('No page was opened');expect(error.message).not.toContain('private-canary');
      expect(existsSync((f.launch.mock.calls[0] as any)[0])).toBe(false);
    }
  });
  it('closes and removes the profile on a page timeout without echoing the diagnostic',async()=>{
    const f=fixture();const runtime=await createSimpleBrowserRuntime(f.options);
    const error=new Error('private timeout diagnostic');error.name='TimeoutError';f.page.goto.mockRejectedValue(error);
    const result=await runtime.callTool('browser_navigate',{url:'https://example.com/'});
    expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('timed out');expect(JSON.stringify(result)).not.toContain('private timeout diagnostic');
    expect(f.context.close).toHaveBeenCalledTimes(1);expect(existsSync((f.launch.mock.calls[0] as any)[0])).toBe(false);await runtime.close();
  });
  it('interrupts in-flight navigation on explicit close instead of waiting behind it',async()=>{
    const f=fixture();let reject!:(error:Error)=>void;let entered!:()=>void;const ready=new Promise<void>(r=>{entered=r;});
    f.page.goto.mockImplementation(()=>{entered();return new Promise((_resolve,j)=>{reject=j;});});
    f.context.close.mockImplementation(async()=>{reject(new Error('Target closed'));});
    const runtime=await createSimpleBrowserRuntime(f.options);const action=runtime.callTool('browser_navigate',{url:'https://example.com/'});
    await ready;await runtime.close();await action;expect(existsSync((f.launch.mock.calls[0] as any)[0])).toBe(false);
  });
  it('scrubs failed launch diagnostics and removes its fresh profile',async()=>{
    const f=fixture();f.launch.mockRejectedValue(new Error('private launch diagnostic'));await expect(createSimpleBrowserRuntime(f.options)).rejects.toThrow(/^Browser unavailable: Chromium launch failed/);expect(existsSync((f.launch.mock.calls[0] as any)[0])).toBe(false);
  });
});
describe('simple DNS preflight',()=>{
  it('requires every DNS result public and refuses credential/scheme/private URLs',async()=>{
    expect(await checkPublicDestination('https://example.com/',policy,async()=>[{address:'93.184.216.34',family:4}])).toBe(true);
    for(const url of ['https://a:b@example.com/','http://localhost/','http://127.0.0.1/','file:///tmp/a','data:text/plain,a'])expect(await checkPublicDestination(url,policy,async()=>[{address:'93.184.216.34',family:4}])).toBe(false);
    expect(await checkPublicDestination('https://example.com/',policy,async()=>[{address:'93.184.216.34',family:4},{address:'10.0.0.1',family:4}])).toBe(false);
  });
});

// Explicit operator diagnostic only: never enabled by ordinary unit/CI runs.
it.runIf(process.env.TM8_SIMPLE_BROWSER_PROBE==='1')('actually launches sandboxed local Chromium without external navigation',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'simple-browser-launch-proof-'));dirs.push(dir);
  const runtime=await createSimpleBrowserRuntime({env:{TM8_BROWSER_SIMPLE:'1'},binding:{ownerId:'probe-owner',sessionId:'probe-session-12345678'},recorder:new StepRecorder(dir),...(process.env.TM8_BROWSER_EXECUTABLE_PATH?{executablePath:process.env.TM8_BROWSER_EXECUTABLE_PATH}:{})});
  await runtime.close();
});
