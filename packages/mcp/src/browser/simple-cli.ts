/** SIMPLE has no external lease service: normal authenticated harness admission owns this child. */
import { isAbsolute } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { simpleBrowserHost } from './simple-host.js';
import { BridgeCliApprovalVerifier } from './bridge-verifier.js';
import { StepRecorder } from './step-log.js';
import { serveGuardStdio, SIMPLE_BROWSER_SERVER_INSTRUCTIONS } from './server.js';
import { patienceMs } from '../patient.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validOwner=(raw:string|undefined):raw is string=>!!raw&&raw.length<=200&&!/\p{Cc}/u.test(raw)&&raw.trim().length>0;
export function readSimpleLaunchEnv(env:NodeJS.ProcessEnv) {
  if(env.TM8_BROWSER_SIMPLE!=='1'||!UUID.test(env.TM8_BROWSER_SESSION_ID??'')||!validOwner(env.TM8_BROWSER_OWNER_ID))throw new Error('Simple browser disabled or session configuration unavailable');
  const taskId=env.TM8_BROWSER_TASK_ID;
  const executablePath=env.TM8_BROWSER_EXECUTABLE_PATH;
  if((taskId!==undefined&&!UUID.test(taskId))||(executablePath!==undefined&&(!isAbsolute(executablePath)||/[\0\r\n]/.test(executablePath))))throw new Error('Simple browser session configuration invalid');
  // Headed only with a real X display name; anything else stays headless rather than failing.
  const headed=env.TM8_BROWSER_HEADED==='1'&&/^:\d{1,4}$/.test(env.DISPLAY??'');
  return {binding:{sessionId:env.TM8_BROWSER_SESSION_ID!,ownerId:env.TM8_BROWSER_OWNER_ID!,...(taskId?{taskId}:{})},...(executablePath?{executablePath}:{}),...(headed?{headed:true}:{})};
}
export async function serveSimpleBrowser(env:NodeJS.ProcessEnv,input:Readable,output:Writable):Promise<void> {
  const config=readSimpleLaunchEnv(env);
  const {createRestartingSimpleBrowserRuntime}=await import('./simple-runtime.js');
  const recorder=new StepRecorder(mkdtempSync(join(tmpdir(),'tm8-simple-browser-')));
  const host=simpleBrowserHost(env);
  const runtime=await createRestartingSimpleBrowserRuntime({env,...config,recorder,host,
    // A session identifier is not a fabricated task approval. Ordinary interaction needs no task.
    ...(config.binding.taskId?{verifier:new BridgeCliApprovalVerifier(config.binding.taskId)}:{}),
  },undefined,undefined,call=>simpleBrowserHost(env,call));
  try{await serveGuardStdio(runtime,input,output,SIMPLE_BROWSER_SERVER_INSTRUCTIONS,patienceMs(env));}finally{await runtime.close();}
}
