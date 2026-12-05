/** Existing bridge approval redemption over the authenticated tm8 CLI. Token travels on stdin only. */
import { spawn } from 'node:child_process';
import { APPROVAL_TOKEN_PATTERN, type ApprovalConsumeResult, type ApprovalTokenVerifier } from '@tm8/contract';
export interface ApprovalCliResult { code: number | null; stdout: string }
export type ApprovalCliRunner = (args: string[], input: string) => Promise<ApprovalCliResult>;
async function runApprovalCli(args: string[], input: string): Promise<ApprovalCliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('tm8', args, { stdio: ['pipe','pipe','ignore'], shell: false });
    let output = '', settled = false;
    const finish = (result?: ApprovalCliResult) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (result) resolve(result); else reject(new Error('approval_service_unavailable'));
    };
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish(); }, 15_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => { output += String(data); if (output.length > 8192) { child.kill('SIGTERM'); finish(); } });
    child.on('error', () => finish()); child.stdin.on('error', () => finish());
    child.on('close', code => finish({ code, stdout: output }));
    child.stdin.end(input);
  });
}
const reasons = new Set(['missing','unknown','expired','spent','wrong_action','wrong_task']);
export class BridgeCliApprovalVerifier implements ApprovalTokenVerifier {
  constructor(private readonly taskId: string, private readonly run: ApprovalCliRunner = runApprovalCli) {}
  async consume(token: string, action: { taskId: string; digest: string }): Promise<ApprovalConsumeResult> {
    if (!token) return { ok: false, reason: 'missing' };
    if (!APPROVAL_TOKEN_PATTERN.test(token) || !/^[a-f0-9]{64}$/.test(action.digest)) return { ok: false, reason: 'unknown' };
    if (action.taskId !== this.taskId) return { ok: false, reason: 'wrong_task' };
    try {
      const result = await this.run(['--format','json','bridge','ask','consume','--token','-','--task',this.taskId,'--digest',action.digest], `${token}\n`);
      const json: unknown = JSON.parse(result.stdout);
      const envelope = json && typeof json === 'object' ? json as Record<string,unknown> : {};
      const value = (envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope) as Record<string,unknown>;
      if (result.code === 0 && value.ok === true && typeof value.tokenId === 'string' && value.tokenId) return { ok: true, tokenId: value.tokenId };
      if (value.ok === false && typeof value.reason === 'string' && reasons.has(value.reason)) return { ok: false, reason: value.reason as Extract<ApprovalConsumeResult,{ok:false}>['reason'] };
      return { ok: false, reason: 'unknown' };
    } catch { return { ok: false, reason: 'unknown' }; }
  }
}
