/** Per-session local browser. The guard owns approvals; this transport never accepts secrets. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { chromium, type BrowserContext, type ElementHandle } from 'playwright-core';
import { privateChatValue } from '@tm8/contract';
import { resolvePublicAddresses, type HostResolver } from '@tm8/integrations';
import { BrowserGuard, type BrowserGuardOptions, type McpToolResult, type UpstreamMcp } from './guard.js';
import { checkUrl, type BrowserTaskPolicy } from './policy.js';

export interface SimpleBrowserRuntimeOptions {
  env: NodeJS.ProcessEnv;
  binding: { ownerId: string; sessionId: string; taskId?: string };
  recorder: BrowserGuardOptions['recorder'];
  verifier?: BrowserGuardOptions['verifier'];
  executablePath?: string;
  /** Trusted host seam for deterministic tests; not part of the model's tools. */
  launch?: typeof chromium.launchPersistentContext;
  resolve?: HostResolver;
}
const INPUTS = 'input, textarea, select, [contenteditable]';
const CONTROLS = 'a, button, input, textarea, select, [contenteditable], [role="button"], [role="link"]';
const PRIVATE_FIELD = /(?:password|passwd|passcode|passport|national.?id|aadhaar|aadhar|social.?security|ssn|credit.?card|debit.?card|card.?number|card.?holder|card.?name|card.?expir|cc-|cvv|cvc|one.?time|verification.?code|security.?code|\botp\b|\bpin\b)/i;
// Private page labels are conservative: suppress even when the value lacks chat punctuation.
const privatePageContent=(text:string)=>privateChatValue(text)||PRIVATE_FIELD.test(text);
const names = ['browser_navigate','browser_snapshot','browser_click','browser_type','browser_select_option','browser_press_key','browser_take_screenshot','browser_close'];
const failure = (): McpToolResult => ({ isError:true,content:[{type:'text',text:'Browser action refused or unavailable; private fields require a secure no-save handoff.'}] });
const unavailable = (text: string): McpToolResult => ({isError:true,content:[{type:'text',text}]});

/** Report known launch categories without reflecting Chromium's private arguments or logs. */
function launchFailure(error: unknown): string {
  const message=error instanceof Error?error.message:'';
  const reason=/executable.*(?:doesn.t exist|does not exist|not found)|ENOENT/i.test(message)
    ? 'Chromium executable is missing'
    : /error while loading shared libraries|missing dependencies|Host system is missing/i.test(message)
      ? 'Chromium system libraries are missing'
      : /sandbox|user.?namespace|operation not permitted|EPERM/i.test(message)
        ? 'Chromium sandbox/user namespaces are blocked'
        : 'Chromium launch failed (cause not identified)';
  return `Browser unavailable: ${reason}. No page was opened. Open the requested public site in your own browser; an operator must restore the browser prerequisite.`;
}

/** DNS preflight is best effort: Chromium resolves again, so this is not network isolation. */
export async function checkPublicDestination(raw: string, policy: BrowserTaskPolicy, resolve?: HostResolver): Promise<boolean> {
  if (raw === 'about:blank') return true;
  if (!checkUrl(raw,policy).ok) return false;
  try { await resolvePublicAddresses(new URL(raw), resolve ? {resolve} : {}); return true; } catch { return false; }
}
function clean(raw: string, values: readonly string[]): string {
  let text=raw;
  for(const value of [...values].filter(Boolean).sort((a,b)=>b.length-a.length)) text=text.split(value).join('[input hidden]');
  return text.replace(/\b(?:\d[ -]?){13,19}\b/g,'[private details hidden]')
    .replace(/\b(?:password|passport(?: number)?|cvv|cvc|otp|verification code)\s*(?:is|:|=)\s*\S+/gi,'[private details hidden]');
}
interface Meta { connected:boolean; visible:boolean; role:string; name:string; sensitive:boolean; input:boolean }
async function metadata(handle: ElementHandle): Promise<Meta> {
  return handle.evaluate(element=>{
    const el=element as HTMLElement;
    const tag=el.tagName.toLowerCase();
    const type=el.getAttribute('type')?.toLowerCase()??'';
    const input=['input','textarea','select'].includes(tag)||el.isContentEditable;
    const labelled=(el.getAttribute('aria-labelledby')??'').split(/\s+/).map(id=>el.ownerDocument.getElementById(id)?.textContent??'').join(' ');
    const labels='labels' in el ? Array.from((el as HTMLInputElement).labels??[]).map(label=>label.textContent??'').join(' ') : '';
    let name=el.getAttribute('aria-label')||labelled||labels||el.getAttribute('placeholder')||(!input?el.textContent:'')||el.getAttribute('title')||'';
    const nativeSubmit=type==='submit'||(tag==='button'&&type!=='button'&&type!=='reset'&&'form' in el&&Boolean((el as HTMLButtonElement).form));
    const form='form' in el?(el as HTMLButtonElement).form:null;
    const searchForm=form?.getAttribute('role')==='search'||Boolean(form?.querySelector('input[type=search]'));
    if(nativeSubmit&&!searchForm)name=`${name} (submit)`;
    const attrs=[type,el.getAttribute('name'),el.id,el.getAttribute('autocomplete'),name].join(' ');
    const sensitive=type==='password'||/(?:password|passwd|passcode|passport|national.?id|aadhaar|aadhar|social.?security|ssn|credit.?card|debit.?card|card.?number|card.?holder|card.?name|card.?expir|cc-|cvv|cvc|one.?time|verification.?code|security.?code|\botp\b|\bpin\b)/i.test(attrs);
    const role=el.getAttribute('role')||(tag==='a'?'link':tag==='button'||type==='submit'||type==='button'?'button':tag==='select'?'combobox':type==='search'?'searchbox':input?'textbox':'generic');
    return {connected:el.isConnected,visible:el.getClientRects().length>0,role,name:name.trim().slice(0,500),sensitive,input};
  });
}

export async function createSimpleBrowserRuntime(options: SimpleBrowserRuntimeOptions): Promise<UpstreamMcp & {close():Promise<void>}> {
  if(options.env.TM8_BROWSER_SIMPLE!=='1'||!options.binding.ownerId||!options.binding.sessionId
    ||(options.executablePath&&!isAbsolute(options.executablePath))) throw new Error('Simple browser disabled or unavailable: TM8_BROWSER_SIMPLE=1 and authenticated session configuration are required. Open the public site in your own browser.');
  const taskId=options.binding.taskId??options.binding.sessionId;
  const policy:BrowserTaskPolicy={taskId,allowedHosts:[],publicWeb:true};
  let context:BrowserContext|undefined;
  let profile:string|undefined;
  let closed=false;
  let closing:Promise<void>|undefined;
  let tail=Promise.resolve();
  const refs=new Map<string,ElementHandle>();
  let nextRef=1;
  const typedValues=new Set<string>();
  const active=()=>!closed&&options.env.TM8_BROWSER_SIMPLE==='1';
  const close=()=>{
    if(closing)return closing;
    closed=true;
    closing=(async()=>{
      let failed=false;
      try{await context?.close();}catch{failed=true;}
      try{if(profile)await rm(profile,{recursive:true,force:true});}catch{failed=true;}
      refs.clear();typedValues.clear();
      if(failed)throw new Error('Simple browser cleanup unavailable');
    })();
    return closing;
  };
  try {
    profile=await mkdtemp(join(tmpdir(),'tm8-simple-browser-'));
    context=await (options.launch??chromium.launchPersistentContext.bind(chromium))(profile,{
      executablePath:options.executablePath??chromium.executablePath(),
      headless:true,chromiumSandbox:true,javaScriptEnabled:true,
      acceptDownloads:false,serviceWorkers:'block',permissions:[],ignoreHTTPSErrors:false,
      env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:profile},
      args:['--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
    const owned=context;
    await owned.route('**/*',async route=>{
      try{if(active()&&await checkPublicDestination(route.request().url(),policy,options.resolve))await route.continue();else await route.abort();}catch{await route.abort().catch(()=>{});}
    });
    await owned.routeWebSocket('**/*',route=>route.close());
    const page=owned.pages()[0]??await owned.newPage();
    owned.on('page',other=>{if(other!==page)void other.close().catch(()=>{});});
    page.on('download',download=>{void download.cancel().catch(()=>{});});
    page.on('dialog',dialog=>{void dialog.dismiss().catch(()=>{});});
    page.on('filechooser',()=>{void close().catch(()=>{});});
    const destination=async()=>active()&&await checkPublicDestination(page.url(),policy,options.resolve);
    const target=async(raw:unknown)=>{
      if(typeof raw!=='string'||!/^e\d+$/.test(raw))throw new Error();
      const handle=refs.get(raw);if(!handle)throw new Error();
      const meta=await metadata(handle);if(!meta.connected||!meta.visible)throw new Error();
      return {handle,meta};
    };
    const observations=async()=>{
      // Values are used only for scrubbing, never included in observations or step arguments.
      const values=await page.locator(INPUTS).evaluateAll(elements=>elements.map(element=>
        element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement||element instanceof HTMLSelectElement ? element.value : element.textContent??''));
      if(values.length>1000||values.some(value=>value.length>65536))throw new Error();
      const hidden=[...typedValues,...values];
      const text=await page.locator('body').evaluate(body=>{
        const copy=body.cloneNode(true) as HTMLElement;
        for(const element of copy.querySelectorAll('input,textarea,select,[contenteditable],script,style,noscript,template,iframe'))element.remove();
        return (copy.textContent??'').slice(0,50000);
      });
      const previous:Array<[string,ElementHandle]>=[];
      for(const [ref,handle]of refs){try{if((await metadata(handle)).connected)previous.push([ref,handle]);}catch{}}
      const handles=(await page.locator(CONTROLS).elementHandles()).slice(0,300);
      const current=new Map<string,ElementHandle>();
      const lines:string[]=[];
      for(const handle of handles){
        const meta=await metadata(handle);if(!meta.connected||!meta.visible)continue;
        const index=await handle.evaluate((element,old)=>old.findIndex(other=>other===element),previous.map(([,old])=>old));
        const ref=index<0?`e${nextRef++}`:previous[index]![0];
        current.set(ref,index<0?handle:previous[index]![1]);
        const label=meta.sensitive?'Private input (secure handoff required)':privatePageContent(meta.name)?'[private label hidden]':clean(meta.name,hidden);
        lines.push(`- ${meta.role} ${JSON.stringify(label)} [ref=${ref}]`);
      }
      refs.clear();for(const [ref,handle]of current)refs.set(ref,handle);
      const retained=new Set(current.values());
      for(const handle of new Set([...previous.map(([,handle])=>handle),...handles]))if(!retained.has(handle))await handle.dispose().catch(()=>{});
      const safeUrl=new URL(page.url());
      const title=await page.title();
      return {content:[{type:'text',text:`- Page URL: ${safeUrl.origin}/\n- Page Title: ${privatePageContent(title)?'[private title hidden]':clean(title,hidden)}\n### Snapshot\n\`\`\`yaml\n- document ${JSON.stringify(privatePageContent(text)?'[private page content hidden]':clean(text,hidden))}\n${lines.join('\n')}\n\`\`\``}]};
    };
    const upstream:UpstreamMcp={
      async listTools(){return names.map(name=>({name,description:'Interactive local browser; private input requires secure handoff and commits require approval.',inputSchema:{type:'object' as const,properties:name==='browser_navigate'?{url:{type:'string'}}:name==='browser_type'?{target:{type:'string'},text:{type:'string'},submit:{type:'boolean'}}:name==='browser_select_option'?{target:{type:'string'},values:{type:'array',items:{type:'string'}}}:name==='browser_press_key'?{target:{type:'string'},key:{type:'string'}}:name==='browser_click'?{target:{type:'string'}}:{}}}));},
      async callTool(name,args){
        try{
          if(!active())return failure();
          if(name==='browser_close'){await close();return{content:[]};}
          if(name==='browser_navigate'){
            if(typeof args.url!=='string'||!await checkPublicDestination(args.url,policy,options.resolve))return failure();
            refs.clear();await page.goto(args.url,{waitUntil:'domcontentloaded',timeout:30000});
          }else if(!await destination())return failure();
          if(name==='browser_click'){const {handle,meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name))return failure();await handle.click({timeout:15000});}
          if(name==='browser_type'){
            const {handle,meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name)||!meta.input||typeof args.text!=='string'||privateChatValue(args.text))return failure();
            typedValues.add(args.text);await handle.fill(args.text,{timeout:15000});if(args.submit===true)await handle.press('Enter',{timeout:15000});
          }
          if(name==='browser_select_option'){
            const {handle,meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name)||!Array.isArray(args.values)||!args.values.every(v=>typeof v==='string'&&!privateChatValue(v)))return failure();
            for(const value of args.values)typedValues.add(value as string);await handle.selectOption(args.values as string[],{timeout:15000});
          }
          if(name==='browser_press_key'){
            const {handle,meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name)||typeof args.key!=='string'||!/^((Control|Meta|Alt|Shift)\+)*(Enter|Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Backspace|Delete|Space)$/.test(args.key)
              ||(args.key.endsWith('Enter')&&args.key!=='Enter')||(args.key.endsWith('Space')&&meta.role==='button'))return failure();
            await handle.press(args.key,{timeout:15000});
          }
          if(!await destination())return failure();
          if(name==='browser_take_screenshot'){
            const bodyText=await page.locator('body').evaluate(body=>body.textContent??'');
            const shot=await page.screenshot({type:'png',mask:[page.locator(privatePageContent(bodyText)?'body':INPUTS)]});
            // A filename can only be supplied internally by BrowserGuard, never the model.
            let screenshotPath:string|undefined;
            if(typeof args.filename==='string'&&/^\/out\/steps\/step-\d+\.png$/.test(args.filename)){
              const {writeFile}=await import('node:fs/promises');screenshotPath=join(options.recorder.dir,'steps',args.filename.split('/').pop()!);await writeFile(screenshotPath,shot);
            }
            return {content:[{type:'image',data:shot.toString('base64'),mimeType:'image/png'},...(screenshotPath?[{type:'text' as const,text:`Masked screenshot file: ${screenshotPath}`}]:[])]};
          }
          return await observations();
        }catch(error){
          if(error instanceof Error&&error.name==='TimeoutError'){
            let cleanup='The disposable browser was closed and its profile deleted.';
            try{await close();}catch{cleanup='Browser cleanup failed; an operator must check the disposable process and profile.';}
            return unavailable(`Browser action timed out. ${cleanup} Completion of any action is unknown; check the site before retrying. Open the public site in your own browser.`);
          }
          return failure();
        }
      },
    };
    const guard=new BrowserGuard({policy,upstream,recorder:options.recorder,...(options.verifier?{verifier:options.verifier}:{}),strictTargets:true,redactUrls:true,screenshots:true});
    const keys:Record<string,readonly string[]>={browser_navigate:['url'],browser_snapshot:[],browser_click:['target','approval'],browser_type:['target','text','submit','approval'],browser_select_option:['target','values'],browser_press_key:['target','key','approval'],browser_take_screenshot:[],browser_close:[]};
    return {
      listTools:()=>guard.listTools(),
      callTool(name,args){
        const run=tail.then(async()=>{
          try{
            if(!active()||!names.includes(name)||Object.keys(args).some(key=>!keys[name]!.includes(key)))return failure();
            if(name==='browser_type'&&args.submit===true)return {isError:true,content:[{type:'text',text:'Type without submit first, then use browser_press_key Enter so approval reviews the resulting form and current total.'}]};
            const approval=args.approval as {summary_lines?:unknown}|undefined;
            if(approval?.summary_lines&&(!Array.isArray(approval.summary_lines)||approval.summary_lines.some(value=>typeof value!=='string'||privateChatValue(value))))return failure();
            if(name==='browser_navigate'){
              if(typeof args.url!=='string'||privateChatValue(args.url)||!await checkPublicDestination(args.url,policy,options.resolve))return failure();
              const url=new URL(args.url);if([...url.searchParams].some(([key,value])=>PRIVATE_FIELD.test(key)||privateChatValue(value)))return failure();
            }
            if(name==='browser_click'){const {meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name))return failure();}
            if(['browser_type','browser_select_option','browser_press_key'].includes(name)){
              const {meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name)||PRIVATE_FIELD.test(String(args.element??'')))return failure();
              if(name==='browser_press_key'&&typeof args.key==='string'&&((args.key.endsWith('Enter')&&args.key!=='Enter')||(args.key.endsWith('Space')&&meta.role==='button')))return failure();
              const values=name==='browser_type'?[args.text]:name==='browser_select_option'?args.values:[args.key];
              if(!Array.isArray(values)||!values.every(value=>typeof value==='string'&&!privateChatValue(value)))return failure();
            }
            return await guard.callTool(name,args);
          }catch{return failure();}
        });
        tail=run.then(()=>{},()=>{});return run;
      },
      // Close first so a navigation in flight is interrupted rather than delaying cleanup.
      async close(){await close();await tail;},
    };
  }catch(error){
    let cleanup='';
    try{await close();}catch{cleanup=' Cleanup failed; an operator must check the disposable process and profile.';}
    throw new Error(launchFailure(error)+cleanup);
  }
}
