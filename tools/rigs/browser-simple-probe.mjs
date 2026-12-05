#!/usr/bin/env node
/** Fixed public read-only diagnostic. No installs, accounts, broker or proxy. */
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimpleBrowserRuntime } from '../../packages/mcp/dist/browser/simple-runtime.js';
import { StepRecorder } from '../../packages/mcp/dist/browser/step-log.js';
let runtime;
try {
  if (process.env.TM8_BROWSER_SIMPLE !== '1') throw new Error('Set TM8_BROWSER_SIMPLE=1 for this diagnostic');
  const dir=await mkdtemp(join(tmpdir(),'tm8-simple-proof-'));
  runtime=await createSimpleBrowserRuntime({env:process.env,binding:{ownerId:'operator-probe',sessionId:randomUUID()},recorder:new StepRecorder(dir),...(process.env.TM8_BROWSER_EXECUTABLE_PATH?{executablePath:process.env.TM8_BROWSER_EXECUTABLE_PATH}:{})});
  const nav=await runtime.callTool('browser_navigate',{url:'https://example.com/'});
  const snap=await runtime.callTool('browser_snapshot',{});
  if(nav.isError||snap.isError||!JSON.stringify(snap).includes('Example Domain'))throw new Error('Public read-only page unavailable');
  const shot=await runtime.callTool('browser_take_screenshot',{});
  const data=shot.content.find(item=>item.type==='image'&&item.mimeType==='image/png')?.data;
  if(shot.isError||typeof data!=='string')throw new Error('Masked screenshot unavailable');
  const png=Buffer.from(data,'base64');
  if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Screenshot invalid');
  await writeFile(join(dir,'example.png'),png,{mode:0o600});
  await runtime.close();runtime=undefined;
  await writeFile(join(dir,'receipt.json'),JSON.stringify({at:new Date().toISOString(),mode:'simple-local',target:'https://example.com/',title:'Example Domain',sandbox:true,profileClosed:true,screenshot:'example.png',sha256:createHash('sha256').update(png).digest('hex')},null,2),{mode:0o600});
  console.log(`PASS: simple sandboxed browser, public page and screenshot; receipt ${dir}/receipt.json`);
}catch(error){console.error(`BLOCKED/FAIL: ${error instanceof Error?error.message:'simple browser unavailable'}`);process.exitCode=1;}
finally{if(runtime)await runtime.close().catch(()=>{process.exitCode=1;});}
