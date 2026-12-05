import {expect,it} from 'vitest';
import {fixture} from './fixtures/simple-browser.js';
import {createSimpleBrowserRuntime} from '../src/browser/simple-runtime.js';
it('P7 exposes a payment-link handoff without card/token/approval data in the MCP schema',async()=>{
 const f=fixture();const r=await createSimpleBrowserRuntime(f.options);
 try{const tool=(await r.listTools()).find(t=>t.name==='browser_payment');expect(tool).toBeDefined();expect(Object.keys(tool!.inputSchema.properties!)).toEqual(['action']);}finally{await r.close();}
});
