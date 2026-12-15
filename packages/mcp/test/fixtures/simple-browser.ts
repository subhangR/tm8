import { afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SimpleBrowserRuntimeOptions } from '../../src/browser/simple-runtime.js';
import { StepRecorder } from '../../src/browser/step-log.js';
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
export function fixture(){
  let url='about:blank';
  const nodes:any[]=[];
  const make=(tag:string,name:string,attrs:Record<string,string>={})=>{
    const node:any={tagName:tag.toUpperCase(),textContent:tag==='button'?name:'',id:'',isContentEditable:false,isConnected:true,labels:[],value:'',getClientRects:()=>[{}],getAttribute:(key:string)=>key==='aria-label'?name:attrs[key]??null,ownerDocument:{getElementById:()=>null}};
    const handle:any={node,dispose:vi.fn(async()=>{}),evaluate:vi.fn(async(fn:any,arg:any)=>fn(node,Array.isArray(arg)?arg.map(h=>h.node??h):arg)),click:vi.fn(async()=>{}),fill:vi.fn(async(value:string)=>{node.value=value;}),press:vi.fn(async()=>{}),selectOption:vi.fn(async(values:string[])=>{node.value=values[0];})};
    nodes.push(handle);return handle;
  };
  const search=make('input','Search'),pass=make('input','Password',{type:'password'}),pay=make('button','Pay now'),select=make('select','Seat preference');
  pass.node.value='private-page-canary';
  let body='Example checkout USD 12.00';let title='Example';
  // The runtime reads visible page text as {text, parts} (text nodes kept apart for value checks).
  const bodyLocator={evaluate:async()=>({text:body,parts:body.split(/\n+/).map(part=>part.trim()).filter(Boolean)})};
  const inputLocator={evaluateAll:vi.fn(async()=>nodes.filter(h=>['INPUT','SELECT','TEXTAREA'].includes(h.node.tagName)).map(h=>h.node.value))};
  const page:any={goto:vi.fn(async(u:string)=>{url=u;}),url:()=>url,title:async()=>title,locator:(selector:string)=>selector==='body'?bodyLocator:selector.startsWith('a,')?{elementHandles:async()=>nodes.filter(h=>h.node.isConnected)}:inputLocator,screenshot:vi.fn(async()=>Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5xkAAAAASUVORK5CYII=', 'base64')),on:vi.fn(),close:vi.fn(async()=>{}),
    // JavaScript runs in SIMPLE mode, so the runtime waits for a script-rendered page to settle.
    waitForLoadState:vi.fn(async()=>{})};
  const context:any={pages:()=>[page],newPage:async()=>page,on:vi.fn(),route:vi.fn(async()=>{}),routeWebSocket:vi.fn(async()=>{}),close:vi.fn(async()=>{})};
  const launch=vi.fn(async()=>context);
  const dir=mkdtempSync(join(tmpdir(),'simple-browser-tests-'));dirs.push(dir);
  const options:SimpleBrowserRuntimeOptions={env:{TM8_BROWSER_SIMPLE:'1'},binding:{ownerId:'owner',sessionId:'session-12345678'},recorder:new StepRecorder(dir),launch:launch as any,resolve:async()=>[{address:'93.184.216.34',family:4}]};
  return {options,page,context,launch,search,pass,pay,select,inputLocator,bodyLocator,title:(text:string)=>{title=text;},make,body:(text:string)=>{body=text;},dir};
}
