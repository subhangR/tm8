#!/usr/bin/env node
/** Fixture-only acceptance. Requires repository dependencies and the WA bridge dependencies.
 * No installs, services, real accounts or external browser navigation are performed here.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const out=resolve(process.argv[2]??join(root,'tmp',`wa-browser-acceptance-${stamp}`));
mkdirSync(out,{recursive:true});
const startedAt=new Date().toISOString();
const revision=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();
const sources=Object.fromEntries(['packages/mcp/src/browser/simple-runtime.ts','packages/mcp/src/browser/guard.ts','packages/execution/src/spawn/general-browser.ts','tools/acceptance/wa-browser.test.ts','packages/mcp/src/browser/simple-host.ts','packages/server/src/browser/simple-service.ts','packages/server/src/browser/simple-route.ts','packages/server/src/browser/configured-simple.ts','integrations/whatsapp-bridge/src/runtime/connection.ts','db/migrations/452_browser_notice_retry.sql'].map(path=>[path,createHash('sha256').update(readFileSync(join(root,path))).digest('hex')]));
const args=[join(root,'packages/mcp/node_modules/vitest/vitest.mjs'),'run','--config','tools/acceptance/vitest.config.ts','--reporter=verbose','--reporter=json',`--outputFile.json=${join(out,'results.json')}`];
const result=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:120_000,maxBuffer:8*1024*1024,env:{...process.env,NO_COLOR:'1'}});
const finishedAt=new Date().toISOString();
const log=`Started: ${startedAt}\nRevision: ${revision}\nMode: fake Page + real no-save HTTP/host/journal + bridge/outbox/WaConnection + fake socket\n${result.stdout??''}${result.stderr??''}\nFinished: ${finishedAt}\nExit: ${result.status}\n${result.error?.message??''}\n`;
writeFileSync(join(out,'run.log'),log.trimEnd()+'\n');
writeFileSync(join(out,'receipt.json'),JSON.stringify({startedAt,finishedAt,revision,sources,scope:'fixture-only',exitCode:result.status,error:result.error?.message},null,2)+'\n');
process.stdout.write(log);process.stdout.write(`Evidence: ${out}\n`);
process.exitCode=result.status??1;
