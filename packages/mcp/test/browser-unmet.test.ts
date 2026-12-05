import { describe, expect, it, vi } from 'vitest';
import { fixture } from './fixtures/simple-browser.js';
import { createSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';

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
  it('U3 disables arbitrary website JS and refuses network mutations even during ordinary interactions', async () => {
    const f=fixture(); const r=await createSimpleBrowserRuntime(f.options);
    try {
      expect((f.launch.mock.calls[0] as any)[1].javaScriptEnabled).toBe(false);
      const route=f.context.route.mock.calls[0]![1] as any;
      const req={request:()=>({url:()=> 'https://example.com/pay',method:()=> 'POST',resourceType:()=> 'document',isNavigationRequest:()=>true}),continue:vi.fn(),abort:vi.fn(async()=>{})};
      await route(req); expect(req.abort).toHaveBeenCalled(); expect(req.continue).not.toHaveBeenCalled();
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

it('does not exempt a disguised native search form from the read-only submit boundary',async()=>{
  const f=fixture();const search=f.make('button','Search',{type:'submit'});search.node.form={getAttribute:()=> 'search',querySelector:()=>({})};
  const runtime=await createSimpleBrowserRuntime(f.options);await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  expect((await runtime.callTool('browser_click',{target:'e5'})).isError).toBe(true);expect(search.click).not.toHaveBeenCalled();
  f.search.node.getAttribute=(key:string)=>key==='type'?'search':key==='aria-label'?'Search':null;
  expect((await runtime.callTool('browser_press_key',{target:'e1',key:'Enter'})).isError).toBe(true);expect(f.search.press).not.toHaveBeenCalled();await runtime.close();
});

it('redacting ordinary typed text cannot hide a payment label from the read-only boundary',async()=>{
  const f=fixture();const runtime=await createSimpleBrowserRuntime(f.options);await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  await runtime.callTool('browser_type',{target:'e1',text:'Pay now'});
  expect((await runtime.callTool('browser_click',{target:'e3'})).isError).toBe(true);expect(f.pay.click).not.toHaveBeenCalled();await runtime.close();
});
