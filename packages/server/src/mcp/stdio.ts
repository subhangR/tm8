import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { spawnClean } from '@tm8/execution';
/** Trusted local connector code sees its injected key. No model/provider env is inherited. */
export async function mcpStdio(input:{command:string;args:string[];env:Record<string,string>;method:string;params:Record<string,unknown>;beforeSend:()=>Promise<void>}):Promise<unknown> {
 await input.beforeSend();
 let child:ChildProcessWithoutNullStreams;
 try{
  child=spawnClean(input.command,input.args,{shell:false,env:{PATH:process.env.PATH??'/usr/bin:/bin',...input.env},stdio:['pipe','pipe','pipe']});
 }catch(error){
  // Some spawn failures throw synchronously instead of emitting 'error' (macOS
  // errno -86, an x86_64-only binary with no Rosetta, is one).
  throw new Error(`MCP subprocess unavailable: ${mcpSpawnErrorReason(input.command,error as NodeJS.ErrnoException)}`);
 }
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
 let size=0;let nextId=0;
 const waiting=new Map<number,{resolve:(value:unknown)=>void;reject:(error:Error)=>void}>();
 // The reason is built only from the spawn error CODE and the exit status, never from
 // stderr or stdout, so it cannot carry an injected secret. It is what turns a bare
 // "unavailable" into "command not found" or "wrong CPU architecture".
 const fail=(reason?:string)=>{const message=reason?`MCP subprocess unavailable: ${reason}`:'MCP subprocess unavailable';for(const waiter of waiting.values())waiter.reject(new Error(message));waiting.clear();child.kill('SIGKILL');};
 child.on('error',error=>fail(mcpSpawnErrorReason(input.command,error)));
 child.stdin.on('error',()=>fail('stdin closed'));
 child.on('exit',(code,signal)=>fail(signal?`exited on ${signal}`:`exited with code ${code}`));
 child.stdout.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>2*1024*1024)fail('output over 2 MiB');});
 child.stderr.on('data',()=>{}); // Never surface arbitrary subprocess output containing injected secrets.
 lines.on('line',line=>{try{const message=JSON.parse(line) as {id:number;result?:unknown;error?:unknown};const waiter=waiting.get(message.id);if(!waiter)return;waiting.delete(message.id);if(message.error)waiter.reject(new Error('MCP subprocess request failed'));else waiter.resolve(message.result);}catch{fail('wrote a non-JSON line to stdout');}});
 const timer=setTimeout(()=>fail('no response within 15s'),15000);
 const rpc=async(method:string,params:Record<string,unknown>)=>{
  await input.beforeSend();const id=++nextId;
  return new Promise<unknown>((resolve,reject)=>{waiting.set(id,{resolve,reject});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n',error=>{if(error)fail('stdin closed');});});
 };
 try {
  await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'tm8',version:'1'}});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  return await rpc(input.method,input.params);
 }finally{clearTimeout(timer);lines.close();child.kill('SIGKILL');}
}

/** A secret-free reason for a failed spawn: the command name plus the errno code. */
export function mcpSpawnErrorReason(command:string,error:NodeJS.ErrnoException):string {
 const name=command.split('/').pop()||command;
 if(error.errno===-86)return `${name}: built for a different CPU architecture (install the native build for this machine)`;
 switch(error.code){
  case 'ENOENT':return `${name}: command not found on the server's PATH`;
  case 'EACCES':return `${name}: not executable`;
  case 'EBADARCH':case 'ENOEXEC':return `${name}: built for a different CPU architecture (install the native build for this machine)`;
  default:return error.code?`${name}: ${error.code}`:`${name}: failed to start`;
 }
}
