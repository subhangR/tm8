import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const mocks = vi.hoisted(() => ({ construct: vi.fn(), launch: vi.fn() }));
vi.mock('@tm8/browse', () => ({ LocalDisposableDriver: class { constructor(options: unknown) { mocks.construct(options); } launch(options: unknown) { return mocks.launch(options); } } }));
import { createLocalBrowserRuntime } from '../src/browser/local-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';
const dirs: string[]=[];
afterEach(() => { for(const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); vi.clearAllMocks(); });
function fixture() {
  let url='about:blank';
  const page={goto:vi.fn(async(u:string)=>{url=u;}),url:()=>url,title:async()=> 'Example Domain',locator:()=>({count:async()=>0,ariaSnapshot:async()=>'- heading "Example Domain"'}),screenshot:vi.fn(async()=>Buffer.from('png')),close:vi.fn(async()=>{}),on:vi.fn()};
  const context={newPage:async()=>page,close:vi.fn(async()=>{}),route:vi.fn(async()=>{}),routeWebSocket:vi.fn(async()=>{}),on:vi.fn()};
  const disposable={context,close:vi.fn(async()=>{})}; mocks.launch.mockResolvedValue(disposable);
  const dir=mkdtempSync(join(tmpdir(),'local-browser-runtime-'));dirs.push(dir);
  const options={env:{TM8_GENERAL_BROWSER:'1',TM8_GENERAL_BROWSER_READONLY:'1'},binding:{ownerId:'owner',taskId:'task-12345678',sessionId:'session'},policy:{taskId:'task-12345678',allowedHosts:['example.com']},authorizeBinding:vi.fn(async()=>true),publicOrigins:['https://example.com'],publicEgressEnforced:true as const,recorder:new StepRecorder(dir),proxyServer:'http://user:pass@127.0.0.1:12345'};
  return {options,page,context,disposable};
}
describe('local transport with the shared guard',()=>{
  it('permits approved read-only navigation, rejects writes and off-host requests, and disposes the local profile',async()=>{
    const f=fixture();const runtime=await createLocalBrowserRuntime(f.options);
    expect(mocks.construct).toHaveBeenLastCalledWith({mode:'public-readonly',runtimeEnv:f.options.env});
    expect(mocks.launch).toHaveBeenLastCalledWith({scope:{...f.options.binding,jobId:'session',policyVersion:1},proxyServer:f.options.proxyServer});
    expect(JSON.stringify(await runtime.callTool('browser_navigate',{url:'https://example.com/'}))).toContain('Example Domain');
    expect((await runtime.callTool('browser_type',{text:'private'})).isError).toBe(true);
    expect((await runtime.callTool('browser_navigate',{url:'https://other.example.org/'})).isError).toBe(true);
    expect(f.page.goto).toHaveBeenCalledTimes(1);
    await runtime.close();await runtime.close();expect(f.context.close).toHaveBeenCalledTimes(1);expect(f.disposable.close).toHaveBeenCalledTimes(1);
  });
  it('refuses before browser launch when flags or binding admission fail',async()=>{
    const f=fixture();f.options.env.TM8_GENERAL_BROWSER='0';
    await expect(createLocalBrowserRuntime(f.options)).rejects.toThrow(/browser unavailable$/);expect(mocks.launch).not.toHaveBeenCalled();
    f.options.env.TM8_GENERAL_BROWSER='1';f.options.authorizeBinding.mockResolvedValue(false);
    await expect(createLocalBrowserRuntime(f.options)).rejects.toThrow(/browser unavailable$/);expect(mocks.launch).not.toHaveBeenCalled();
  });
  it('reauthorizes every action and keeps disposal failures visible across repeated closes',async()=>{
    const f=fixture();const runtime=await createLocalBrowserRuntime(f.options);
    f.options.authorizeBinding.mockResolvedValue(false);
    expect((await runtime.callTool('browser_navigate',{url:'https://example.com/'})).isError).toBe(true);expect(f.page.goto).not.toHaveBeenCalled();
    f.disposable.close.mockRejectedValue(new Error('private filesystem diagnostic'));
    await expect(runtime.close()).rejects.toThrow(/browser cleanup unavailable$/);await expect(runtime.close()).rejects.toThrow(/browser cleanup unavailable$/);
    expect(f.disposable.close).toHaveBeenCalledTimes(1);
  });
});
