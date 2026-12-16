import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimpleBrowserRuntime,checkPublicDestination } from '../src/browser/simple-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';
import { fixture } from './fixtures/simple-browser.js';
/** Real clicks only: the runtime's actionability check is a {trial:true} click that does nothing. */
const realClicks=(fn:any)=>fn.mock.calls.filter((call:any[])=>!call[0]?.trial).length;
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
async function navigate(f:ReturnType<typeof fixture>){const runtime=await createSimpleBrowserRuntime(f.options);const result=await runtime.callTool('browser_navigate',{url:'https://example.com/'});expect(result.isError).not.toBe(true);return runtime;}
const policy={taskId:'session-12345678',allowedHosts:[],publicWeb:true};
describe('simple per-session runtime',()=>{
  it('defaults off, launches a fresh sandboxed context with scripts ENABLED without proxy, and removes the profile',async()=>{
    const f=fixture();f.options.env={};await expect(createSimpleBrowserRuntime(f.options)).rejects.toThrow('disabled');expect(f.launch).not.toHaveBeenCalled();
    f.options.env.TM8_BROWSER_SIMPLE='1';const runtime=await navigate(f);
    const [profile,launch]=f.launch.mock.calls[0] as any;
    expect(launch).toMatchObject({chromiumSandbox:true,javaScriptEnabled:true,acceptDownloads:false,serviceWorkers:'block',permissions:[]});
    expect(launch.proxy).toBeUndefined();expect(launch.storageState).toBeUndefined();expect(launch.args).not.toContain('--no-sandbox');expect(existsSync(profile)).toBe(true);
    expect(Object.keys(launch.env).sort()).toEqual(['HOME','PATH']);await runtime.close();await runtime.close();expect(f.context.close).toHaveBeenCalledTimes(1);expect(existsSync(profile)).toBe(false);
  });
  it('headed Chrome gets only a validated local X display; the default stays headless with no DISPLAY',async()=>{
    const before=process.env.DISPLAY;
    try{
      for(const [headed,display,shown]of[[true,':99',':99'],[true,'evil.host:0',undefined],[false,':99',undefined]] as const){
        process.env.DISPLAY=display;const f=fixture();(f.options as any).headed=headed;const runtime=await navigate(f);
        const launch=(f.launch.mock.calls[0] as any)[1];
        expect(launch.headless).toBe(!headed);expect(launch.chromiumSandbox).toBe(true);expect(launch.env.DISPLAY).toBe(shown);
        expect(Object.keys(launch.env).filter(k=>k!=='DISPLAY').sort()).toEqual(['HOME','PATH']);await runtime.close();
      }
    }finally{if(before===undefined)delete process.env.DISPLAY;else process.env.DISPLAY=before;}
  });
  it('supports search/select and stable DOM refs, masks values and refuses private typing before recording',async()=>{
    const f=fixture();const runtime=await navigate(f);const record=vi.spyOn(f.options.recorder,'write');
    const snap=await runtime.callTool('browser_snapshot',{});const text=JSON.stringify(snap);expect(text).toContain('[ref=e1]');expect(text).not.toContain('private-page-canary');expect(text).toContain('Private input');
    const before=record.mock.calls.length;
    for(const [target,value]of[['e2','hello'],['e1','OTP: 123456'],['e1','4111 1111 1111 1111']])expect((await runtime.callTool('browser_type',{target,text:value})).isError).toBe(true);
    expect(record).toHaveBeenCalledTimes(before);expect(f.pass.fill).not.toHaveBeenCalled();
    expect((await runtime.callTool('browser_type',{target:'e1',text:'window seats'})).isError).not.toBe(true);expect(f.search.fill).toHaveBeenCalledWith('window seats',{timeout:15000});
    expect((await runtime.callTool('browser_select_option',{target:'e4',values:['window']})).isError).not.toBe(true);expect(f.select.selectOption).toHaveBeenCalledWith(['window'],{timeout:15000});
    f.body('You searched window seats and private-page-canary');const hiddenSnapshot=JSON.stringify(await runtime.callTool('browser_snapshot',{}));expect(hiddenSnapshot).not.toContain('private-page-canary');expect(hiddenSnapshot).toContain('You searched window seats');
    expect(readFileSync(join(f.dir,'actions.jsonl'),'utf8')).not.toContain('window seats');
    await runtime.callTool('browser_take_screenshot',{});expect(f.page.screenshot).toHaveBeenCalledWith({type:'png',mask:[f.inputLocator]});await runtime.close();
  });
  it('hides private page text and titles, masks the whole body and returns an uploadable masked file',async()=>{
    const f=fixture();const runtime=await navigate(f);f.body('Passport number\nA1234567');f.title('OTP: 123456');
    const snapshot=JSON.stringify(await runtime.callTool('browser_snapshot',{}));expect(snapshot).not.toContain('A1234567');expect(snapshot).not.toContain('123456');
    const screenshot=await runtime.callTool('browser_take_screenshot',{});expect(f.page.screenshot).toHaveBeenLastCalledWith({type:'png',mask:[f.bodyLocator]});
    expect(JSON.stringify(screenshot)).toContain('Masked screenshot file:');expect(readFileSync(join(f.dir,'actions.jsonl'),'utf8')).not.toContain('A1234567');await runtime.close();
  });
  it('refuses private-labelled controls before recording and shows the URL with secrets hidden',async()=>{
    const f=fixture();const button=f.make('button','Pay card 4111 1111 1111 1111');const runtime=await navigate(f);const record=vi.spyOn(f.options.recorder,'write');
    expect((await runtime.callTool('browser_click',{target:'e5'})).isError).toBe(true);expect(button.click).not.toHaveBeenCalled();expect(record).not.toHaveBeenCalled();
    f.page.goto.mockImplementation(async()=>{});f.page.url=()=> 'https://example.com/search/hotels?city=2994&checkin=2027-01-15&token=tok-canary&session_id=sess-canary&card=4111111111111111#frag-canary';
    const shown=JSON.stringify(await runtime.callTool('browser_snapshot',{}));
    // Path and ordinary query values are shown, so the agent can verify where it is (2026-12-16).
    expect(shown).toContain('https://example.com/search/hotels?city=2994&checkin=2027-01-15');
    for(const canary of ['tok-canary','sess-canary','4111111111111111','frag-canary'])expect(shown).not.toContain(canary);
    await runtime.close();
  });
  it('keeps commits disabled even with an exact-price single-use approval',async()=>{
    const f=fixture();const consume=vi.fn(async()=>({ok:true as const,tokenId:'approved'}));f.options.verifier={consume};const runtime=await navigate(f);
    const approval={summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_fake'};
    for(const args of [{target:'e3'},{target:'e3',approval}])expect(JSON.stringify(await runtime.callTool('browser_click',args))).toContain('read_only');
    expect(consume).not.toHaveBeenCalled();expect(f.pay.click).not.toHaveBeenCalled();await runtime.close();
  });
  it('refuses even ambiguous payable totals in read-only mode before consuming approval',async()=>{
    const f=fixture();const consume=vi.fn(async()=>({ok:true as const,tokenId:'approved'}));f.options.verifier={consume};const runtime=await navigate(f);
    f.body('Subtotal USD 12.00; Total USD 13.00');
    const result=await runtime.callTool('browser_click',{target:'e3',approval:{summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_fixture'}});
    expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('read_only');expect(consume).not.toHaveBeenCalled();expect(f.pay.click).not.toHaveBeenCalled();await runtime.close();
  });
  it('refuses a live commit label even when a fresh review cannot be read',async()=>{
    const f=fixture();const button=f.make('button','Continue');const runtime=await navigate(f);
    button.node.getAttribute=(key:string)=>key==='aria-label'?'Pay now':null;f.page.title=async()=>{throw new Error('observation unavailable');};
    expect(JSON.stringify(await runtime.callTool('browser_click',{target:'e5'}))).toContain('read_only');expect(button.click).not.toHaveBeenCalled();await runtime.close();
  });
  it('submits with Enter on an ordinary page, still refuses it when the page can take money',async()=>{
    const f=fixture();f.pay.node.isConnected=false;const runtime=await navigate(f);
    expect((await runtime.callTool('browser_type',{target:'e1',text:'ordinary value',submit:true})).isError).not.toBe(true);
    expect(f.search.fill).toHaveBeenCalledWith('ordinary value',{timeout:15000});expect(f.search.press).toHaveBeenCalledWith('Enter',{timeout:15000});await runtime.close();
    const payable=fixture();const onPay=await navigate(payable);
    expect(JSON.stringify(await onPay.callTool('browser_type',{target:'e1',text:'ordinary value',submit:true}))).toContain('read_only');
    expect(payable.search.press).not.toHaveBeenCalled();await onPay.close();
    const g=fixture();g.options.verifier={consume:vi.fn(async()=>{g.body('Example checkout USD 99.00');return {ok:true as const,tokenId:'race'};})};const paid=await navigate(g);
    const approval={summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_race'};
    expect(JSON.stringify(await paid.callTool('browser_click',{target:'e3',approval}))).toContain('read_only');expect(g.pay.click).not.toHaveBeenCalled();await paid.close();
  });
  it('refuses stale/selector refs, arbitrary tools and private network resolutions',async()=>{
    const f=fixture();const runtime=await navigate(f);f.search.node.isConnected=false;
    expect((await runtime.callTool('browser_click',{target:'e1'})).isError).toBe(true);expect((await runtime.callTool('browser_click',{target:'button'})).isError).toBe(true);
    expect((await runtime.callTool('browser_evaluate',{code:'secret'})).isError).toBe(true);
    const route=f.context.route.mock.calls[0][1];f.options.resolve=async()=>[{address:'127.0.0.1',family:4}];const request={request:()=>({url:()=> 'https://public.example/'}),continue:vi.fn(),abort:vi.fn(async()=>{})};await route(request);expect(request.abort).toHaveBeenCalled();expect(request.continue).not.toHaveBeenCalled();await runtime.close();
  });
  it('clicks native submit controls, including search forms, with no approval',async()=>{
    const f=fixture();const button=f.make('button','Continue',{type:'submit'});button.node.form={getAttribute:()=>null,querySelector:()=>null};
    const runtime=await navigate(f);
    // The control is READ as a native submit, and clicked anyway: no approval, no refusal.
    expect(JSON.stringify(await runtime.callTool('browser_snapshot',{}))).toContain('Continue (submit)');
    expect((await runtime.callTool('browser_click',{target:'e5'})).isError).not.toBe(true);expect(realClicks(button.click)).toBe(1);
    button.node.form.getAttribute=()=> 'search';
    expect((await runtime.callTool('browser_click',{target:'e5'})).isError).not.toBe(true);expect(realClicks(button.click)).toBe(2);await runtime.close();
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
  it('fails only the navigation on a slow site and keeps the browser, without echoing the diagnostic',async()=>{
    const f=fixture();const runtime=await createSimpleBrowserRuntime(f.options);
    const error=new Error('private timeout diagnostic');error.name='TimeoutError';f.page.goto.mockRejectedValueOnce(error);
    const result=await runtime.callTool('browser_navigate',{url:'https://example.com/'});
    expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('did not finish loading');expect(JSON.stringify(result)).toContain('still open');
    expect(JSON.stringify(result)).not.toContain('private timeout diagnostic');expect(f.context.close).not.toHaveBeenCalled();expect(runtime.isClosed()).toBe(false);
    await runtime.close();
  });
  it('closes and removes the profile when a click times out, because its outcome is unknown',async()=>{
    const f=fixture();const runtime=await navigate(f);
    const error=new Error('private timeout diagnostic');error.name='TimeoutError';f.search.click=vi.fn(async(o?:{trial?:boolean})=>{if(o?.trial)return;throw error;});
    const result=await runtime.callTool('browser_click',{target:'e1'});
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
describe('simple full mode: JavaScript on, forms submitted freely',()=>{
  it('lets every method and resource type through to a public destination, and nothing to a private one',async()=>{
    const f=fixture();const runtime=await navigate(f);
    const route=f.context.route.mock.calls[0]![1] as any;
    const call=async(url:string,method:string,resourceType:string)=>{
      const req={request:()=>({url:()=>url,method:()=>method,resourceType:()=>resourceType,isNavigationRequest:()=>resourceType==='document'}),continue:vi.fn(async()=>{}),abort:vi.fn(async()=>{})};
      await route(req);return req;
    };
    // A script-rendered form needs its scripts, its XHR and its POST.
    for(const [method,type] of [['GET','script'],['GET','xhr'],['GET','fetch'],['POST','document'],['POST','xhr'],['PUT','fetch'],['GET','media'],['GET','websocket']] as const){
      const req=await call('https://form.example/submit',method,type);
      expect(req.continue,`${method} ${type}`).toHaveBeenCalled();expect(req.abort).not.toHaveBeenCalled();
    }
    // The destination check is exactly what did NOT change.
    for(const url of ['http://127.0.0.1/leak','http://169.254.169.254/latest/meta-data/','http://10.0.0.5/','http://[::1]/','file:///etc/passwd']){
      const req=await call(url,'POST','xhr');
      expect(req.abort,url).toHaveBeenCalled();expect(req.continue).not.toHaveBeenCalled();
    }
    // A public NAME whose DNS answer is private is refused on every request, not just navigations.
    f.options.resolve=async()=>[{address:'192.168.1.9',family:4}];
    const rebound=await call('https://rebind.example/x','POST','script');
    expect(rebound.abort).toHaveBeenCalled();expect(rebound.continue).not.toHaveBeenCalled();
    await runtime.close();
  });
  it('re-checks the requester while a page loads without one host call per request',async()=>{
    const f=fixture();let ok=true;const authorize=vi.fn(async()=>ok);
    Object.assign(f.options,{host:{authorize,start:async()=>{},finish:async()=>{}}});
    const runtime=await createSimpleBrowserRuntime(f.options);
    const route=f.context.route.mock.calls[0]![1] as any;
    const request=()=>({request:()=>({url:()=> 'https://form.example/a.js',method:()=> 'GET',resourceType:()=> 'script',isNavigationRequest:()=>false}),continue:vi.fn(async()=>{}),abort:vi.fn(async()=>{})});
    const burst=Array.from({length:40},request);
    for(const req of burst)await route(req);
    expect(burst.every(req=>(req.continue as any).mock.calls.length===1)).toBe(true);
    // One authorization for the burst, not forty loopback requests.
    expect(authorize.mock.calls.length).toBeLessThanOrEqual(2);
    // A revoked requester still stops the next tool call outright.
    ok=false;expect((await runtime.callTool('browser_navigate',{url:'https://example.com/'})).isError).toBe(true);
    await runtime.close().catch(()=>{});
  });
  it('clicks an ordinary submit button but still refuses a control that takes money',async()=>{
    const f=fixture();const submit=f.make('button','Submit application');const runtime=await navigate(f);
    expect((await runtime.callTool('browser_click',{target:'e5'})).isError).not.toBe(true);expect(realClicks(submit.click)).toBe(1);
    for(const label of ['Pay now','Proceed to payment','Book flight','Check-in']){
      const money=f.make('button',label);const snapshot=String((await runtime.callTool('browser_snapshot',{})).content[0]!.text);
      // The newest control is the last line carrying this label.
      const ref=[...snapshot.matchAll(new RegExp(`button "${label}" \\[ref=(e\\d+)\\]`,'g'))].at(-1)?.[1];
      expect(ref,`${label} not in snapshot: ${snapshot}`).toBeTruthy();
      const result=await runtime.callTool('browser_click',{target:ref});
      expect(result.isError,label).toBe(true);expect(JSON.stringify(result)).toContain('read_only');
      expect(money.click,label).not.toHaveBeenCalled();money.node.isConnected=false;
    }
    await runtime.close();
  });
  it('presses Enter in a search box and reports the browser as submit-capable',async()=>{
    const f=fixture();f.pay.node.isConnected=false;const runtime=await navigate(f);
    expect((await runtime.callTool('browser_press_key',{target:'e1',key:'Enter'})).isError).not.toBe(true);
    expect(f.search.press).toHaveBeenCalledWith('Enter',{timeout:15000});
    const described=JSON.stringify(await runtime.listTools());
    expect(described).toContain('JavaScript enabled');expect(described).toContain('submit them freely');
    expect(described).not.toContain('Read-only local browser');await runtime.close();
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
