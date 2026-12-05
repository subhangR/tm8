import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimpleBrowserRuntime,checkPublicDestination,type SimpleBrowserRuntimeOptions } from '../src/browser/simple-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
function fixture(){
  let url='about:blank';
  const nodes:any[]=[];
  const make=(tag:string,name:string,attrs:Record<string,string>={})=>{
    const node:any={tagName:tag.toUpperCase(),textContent:tag==='button'?name:'',id:'',isContentEditable:false,isConnected:true,labels:[],value:'',getClientRects:()=>[{}],getAttribute:(key:string)=>key==='aria-label'?name:attrs[key]??null,ownerDocument:{getElementById:()=>null}};
    const handle:any={node,dispose:vi.fn(async()=>{}),evaluate:vi.fn(async(fn:any,arg:any)=>fn(node,Array.isArray(arg)?arg.map(h=>h.node??h):arg)),click:vi.fn(async()=>{}),fill:vi.fn(async(value:string)=>{node.value=value;}),press:vi.fn(async()=>{}),selectOption:vi.fn(async(values:string[])=>{node.value=values[0];}),dispose:vi.fn(async()=>{})};
    nodes.push(handle);return handle;
  };
  const search=make('input','Search'),pass=make('input','Password',{type:'password'}),pay=make('button','Pay now'),select=make('select','Seat preference');
  pass.node.value='private-page-canary';
  let body='Example checkout USD 12.00';let title='Example';
  const bodyLocator={evaluate:async()=>body};
  const inputLocator={evaluateAll:vi.fn(async()=>nodes.filter(h=>['INPUT','SELECT','TEXTAREA'].includes(h.node.tagName)).map(h=>h.node.value))};
  const page:any={goto:vi.fn(async(u:string)=>{url=u;}),url:()=>url,title:async()=>title,locator:(selector:string)=>selector==='body'?bodyLocator:selector.startsWith('a,')?{elementHandles:async()=>nodes.filter(h=>h.node.isConnected)}:inputLocator,screenshot:vi.fn(async()=>Buffer.from('png')),on:vi.fn(),close:vi.fn(async()=>{})};
  const context:any={pages:()=>[page],newPage:async()=>page,on:vi.fn(),route:vi.fn(async()=>{}),routeWebSocket:vi.fn(async()=>{}),close:vi.fn(async()=>{})};
  const launch=vi.fn(async()=>context);
  const dir=mkdtempSync(join(tmpdir(),'simple-browser-tests-'));dirs.push(dir);
  const options:SimpleBrowserRuntimeOptions={env:{TM8_BROWSER_SIMPLE:'1'},binding:{ownerId:'owner',sessionId:'session-12345678'},recorder:new StepRecorder(dir),launch:launch as any,resolve:async()=>[{address:'93.184.216.34',family:4}]};
  return {options,page,context,launch,search,pass,pay,select,inputLocator,bodyLocator,title:(text:string)=>{title=text;},make,body:(text:string)=>{body=text;},dir};
}
async function navigate(f:ReturnType<typeof fixture>){const runtime=await createSimpleBrowserRuntime(f.options);const result=await runtime.callTool('browser_navigate',{url:'https://example.com/'});expect(result.isError).not.toBe(true);return runtime;}
const policy={taskId:'session-12345678',allowedHosts:[],publicWeb:true};
// Independent safety regressions for boundaries found during review.
it('refuses private-shaped payment controls before redaction can erase approval semantics',async()=>{
 const f=fixture();f.pay.node.getAttribute=(key:string)=>key==='aria-label'?'Pay card number: 4111111111111111':null;
 const runtime=await navigate(f);
 const result=await runtime.callTool('browser_click',{target:'e3'});
 expect(result.isError).toBe(true);expect(f.pay.click).not.toHaveBeenCalled();
 await runtime.close();
});
it('keeps redirected private pathname out of model observations',async()=>{
 const f=fixture();const runtime=await navigate(f);
 await f.page.goto('https://example.com/passport/A1234567');
 const result=await runtime.callTool('browser_snapshot',{});
 expect(JSON.stringify(result)).not.toContain('/passport/A1234567');
 await runtime.close();
});

it('hides unpunctuated passport page content and masks the whole screenshot',async()=>{
 const f=fixture();f.body('Passport number A1234567');const runtime=await navigate(f);
 const result=await runtime.callTool('browser_snapshot',{});
 expect(JSON.stringify(result)).not.toContain('A1234567');
 await runtime.callTool('browser_take_screenshot',{});
 expect(f.page.screenshot.mock.calls.at(-1)?.[0].mask[0]).not.toBe(f.inputLocator);
 await runtime.close();
});

it('gates implicit form Enter without a visible committing control',async()=>{
 const f=fixture();f.pay.node.isConnected=false;f.search.node.form={getAttribute:()=>null,querySelector:()=>null};
 const runtime=await navigate(f);
 const result=await runtime.callTool('browser_type',{target:'e1',text:'ordinary value',submit:true});
 expect(result.isError).toBe(true);expect(f.search.press).not.toHaveBeenCalled();
 await runtime.close();
});

it('refuses a total changed while canonical approval is being consumed',async()=>{
 const f=fixture();f.options.verifier={consume:vi.fn(async()=>{f.body('Example checkout USD 99.00');return{ok:true as const,tokenId:'approved'};})};
 const runtime=await navigate(f);
 const result=await runtime.callTool('browser_click',{target:'e3',approval:{summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_fake'}});
 expect(result.isError).toBe(true);expect(f.pay.click).not.toHaveBeenCalled();
 await runtime.close();
});

it('requires typing and form submission as separately reviewed tools',async()=>{
 const f=fixture();f.options.verifier={consume:vi.fn(async()=>({ok:true as const,tokenId:'approved'}))};
 f.search.fill.mockImplementation(async(value:string)=>{f.search.node.value=value;f.body('Example checkout USD 99.00');});
 const runtime=await navigate(f);
 const result=await runtime.callTool('browser_type',{target:'e1',text:'ordinary value',submit:true,approval:{summary_lines:['Pay USD 12.00'],amount_minor:1200,currency:'USD',token:'tm8a_fake'}});
 expect(result.isError).toBe(true);expect(f.search.press).not.toHaveBeenCalled();
 await runtime.close();
});

it('refuses action when the required fresh snapshot cannot be read',async()=>{
 const f=fixture();f.pay.node.getAttribute=(key:string)=>key==='aria-label'?'Continue':null;
 const runtime=await navigate(f);
 f.pay.node.getAttribute=(key:string)=>key==='aria-label'?'Pay now':null;
 f.inputLocator.evaluateAll.mockRejectedValue(new Error('page changed during observation'));
 const result=await runtime.callTool('browser_click',{target:'e3'});
 expect(result.isError).toBe(true);expect(f.pay.click).not.toHaveBeenCalled();
 await runtime.close();
});
