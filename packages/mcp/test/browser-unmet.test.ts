import { describe, expect, it, vi } from 'vitest';
import { fixture } from './fixtures/simple-browser.js';
import { createSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';
/** Real clicks only: the runtime's actionability check is a {trial:true} click that does nothing. */
const realClicks=(fn:any)=>fn.mock.calls.filter((call:any[])=>!call[0]?.trial).length;

describe('WA browser unmet boundaries', () => {
  it('U1 offers a generic private-input tool without accepting the value in MCP', async () => {
    const f=fixture(); const r=await createSimpleBrowserRuntime(f.options);
    try { const t=(await r.listTools()).find(t=>t.name==='browser_secure_input'); expect(t).toBeDefined(); expect(t!.inputSchema.properties).not.toHaveProperty('value'); }
    finally { await r.close(); }
  });
  it('U2 checks trusted requester authorization before navigation or any other tool', async () => {
    const f=fixture(); const authorize=vi.fn(async()=>false);
    Object.assign(f.options,{host:{authorize,start:async()=>{},finish:async()=>{}}});
    const r=await createSimpleBrowserRuntime(f.options);
    try { expect((await r.callTool('browser_navigate',{url:'https://example.com/'})).isError).toBe(true); expect(authorize).toHaveBeenCalled(); expect(f.page.goto).not.toHaveBeenCalled(); }
    finally { await r.close(); }
  });
  it('U3 runs website JS and allows a public mutation, while the destination boundary holds', async () => {
    const f=fixture(); const r=await createSimpleBrowserRuntime(f.options);
    try {
      expect((f.launch.mock.calls[0] as any)[1].javaScriptEnabled).toBe(true);
      const route=f.context.route.mock.calls[0]![1] as any;
      const probe=(url:string)=>({request:()=>({url:()=>url,method:()=> 'POST',resourceType:()=> 'document',isNavigationRequest:()=>true}),continue:vi.fn(async()=>{}),abort:vi.fn(async()=>{})});
      const publicPost=probe('https://example.com/apply');
      await route(publicPost); expect(publicPost.continue).toHaveBeenCalled(); expect(publicPost.abort).not.toHaveBeenCalled();
      const privatePost=probe('http://169.254.169.254/latest/meta-data/');
      await route(privatePost); expect(privatePost.abort).toHaveBeenCalled(); expect(privatePost.continue).not.toHaveBeenCalled();
    } finally { await r.close(); }
  });
  it('U4 durably records the browser lifecycle before its first page opens and closes it explicitly', async () => {
    const f=fixture(); const start=vi.fn(async()=>{}),finish=vi.fn(async()=>{});
    Object.assign(f.options,{host:{authorize:async()=>true,start,finish}});
    const r=await createSimpleBrowserRuntime(f.options);
    try { await r.callTool('browser_navigate',{url:'https://example.com/'}); expect(start).toHaveBeenCalledTimes(1); expect(start.mock.invocationCallOrder[0]).toBeLessThan(f.page.goto.mock.invocationCallOrder[0]!); }
    finally { await r.close(); } expect(finish).toHaveBeenCalledTimes(1);
  });
});

it('secure input waits for the trusted callback, fills without submit, wipes the transfer and resumes',async()=>{
  const f=fixture();let deliver!:(value:Buffer)=>void;
  const waiting=new Promise<Buffer>(r=>{deliver=r;});const complete=vi.fn(async()=>{});
  f.options.host={start:async()=>{},authorize:async()=>true,finish:async()=>{},
    requestInput:async()=>({id:'opaque-id',url:'https://capture.example.com/browser-input#opaque-id'}),takeInput:async()=>waiting,inputComplete:complete};
  const runtime=await createSimpleBrowserRuntime(f.options);await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  const action=runtime.callTool('browser_secure_input',{target:'e2'});
  await vi.waitFor(()=>expect(f.options.host!.takeInput).toBeDefined());
  expect(f.pass.fill).not.toHaveBeenCalled();expect(complete).not.toHaveBeenCalled();
  const value=Buffer.from('no-save-fixture-sentinel');deliver(value);const result=await action;
  expect(result.isError).not.toBe(true);expect(JSON.stringify(result)).toContain('Task resumed');expect(JSON.stringify(result)).not.toContain('no-save-fixture-sentinel');
  expect(f.pass.fill).toHaveBeenCalledWith('no-save-fixture-sentinel',{timeout:15000});expect(f.pass.press).not.toHaveBeenCalled();expect(complete).toHaveBeenCalledOnce();expect(value.every(b=>b===0)).toBe(true);
  const snapshot=await runtime.callTool('browser_snapshot',{});expect(JSON.stringify(snapshot)).not.toContain('no-save-fixture-sentinel');
  expect((await runtime.callTool('browser_click',{target:'e3'})).isError).toBe(true);expect(f.pay.click).not.toHaveBeenCalled();await runtime.close();
});

it('rejects values smuggled into the secure-input tool and stops on a foreign requester before a click',async()=>{
  const f=fixture();let allowed=true;const requestInput=vi.fn(async()=>({id:'id',url:'https://capture.example.com'}));
  f.options.host={start:async()=>{},authorize:async()=>allowed,finish:async()=>{},requestInput,takeInput:async()=>Buffer.alloc(0),inputComplete:async()=>{}};
  const runtime=await createSimpleBrowserRuntime(f.options);await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  expect((await runtime.callTool('browser_secure_input',{target:'e2',value:'no-save-fixture-sentinel'})).isError).toBe(true);expect(requestInput).not.toHaveBeenCalled();
  allowed=false;expect((await runtime.callTool('browser_click',{target:'e1'})).isError).toBe(true);expect(f.search.click).not.toHaveBeenCalled();await runtime.close();
});

it('submits a search form, but a payment control disguised as one is still refused',async()=>{
  // Dressing a control as a search form drops the "(submit)" hint from its name. That mattered
  // when submitting was forbidden; what it must never do is hide a MONEY control.
  // Refs are DOM order, so the fixture's own controls keep e1..e4 and this one is e5.
  const f=fixture();
  const search=f.make('button','Search',{type:'submit'});search.node.form={getAttribute:()=> 'search',querySelector:()=>({})};
  const runtime=await createSimpleBrowserRuntime(f.options);await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  expect((await runtime.callTool('browser_click',{target:'e5'})).isError).not.toBe(true);expect(realClicks(search.click)).toBe(1);
  f.search.node.getAttribute=(key:string)=>key==='type'?'search':key==='aria-label'?'Search':null;
  expect((await runtime.callTool('browser_press_key',{target:'e1',key:'Enter'})).isError).not.toBe(true);expect(f.search.press).toHaveBeenCalledWith('Enter',{timeout:15000});
  const disguised=f.make('button','Pay now',{type:'submit'});disguised.node.form={getAttribute:()=> 'search',querySelector:()=>({})};
  await runtime.callTool('browser_snapshot',{});
  expect(JSON.stringify(await runtime.callTool('browser_click',{target:'e6'}))).toContain('read_only');expect(disguised.click).not.toHaveBeenCalled();
  await runtime.close();
});

it('redacting ordinary typed text cannot hide a payment label from the payment boundary',async()=>{
  const f=fixture();const runtime=await createSimpleBrowserRuntime(f.options);await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  await runtime.callTool('browser_type',{target:'e1',text:'Pay now'});
  expect((await runtime.callTool('browser_click',{target:'e3'})).isError).toBe(true);expect(f.pay.click).not.toHaveBeenCalled();await runtime.close();
});
