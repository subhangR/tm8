import { describe, expect, it } from 'vitest';
import { BridgeCliApprovalVerifier } from '../src/browser/bridge-verifier.js';
const token='tm8a_'+'a'.repeat(43), action={taskId:'task-0001',digest:'a'.repeat(64)};
describe('existing canonical bridge verifier client',()=>{
  it('uses installed authenticated CLI and keeps token out of argv',async()=>{
    let argv:string[]=[],stdin='';const v=new BridgeCliApprovalVerifier(action.taskId,async(args,input)=>{argv=args;stdin=input;return{code:0,stdout:JSON.stringify({ok:true,tokenId:'ask-0001'})};});
    expect(await v.consume(token,action)).toEqual({ok:true,tokenId:'ask-0001'});expect(argv.join(' ')).not.toContain(token);expect(argv).toContain('-');expect(stdin).toBe(token+'\n');
  });
  it('wrong task and malformed grants never invoke CLI',async()=>{
    let calls=0;const v=new BridgeCliApprovalVerifier('other-task',async()=>{calls++;throw Error('not called');});
    expect(await v.consume(token,action)).toEqual({ok:false,reason:'wrong_task'});expect(await v.consume('yes',action)).toEqual({ok:false,reason:'unknown'});expect(calls).toBe(0);
  });
  it('refusal propagates and malformed/provider errors fail closed without echo',async()=>{
    for(const output of ['not-json',JSON.stringify({ok:true,tokenId:'bad'}),JSON.stringify({ok:false,reason:'spent'})]){
      const v=new BridgeCliApprovalVerifier(action.taskId,async()=>({code:2,stdout:output}));expect((await v.consume(token,action)).ok).toBe(false);
    }
    const v=new BridgeCliApprovalVerifier(action.taskId,async()=>{throw Error(token);});expect(JSON.stringify(await v.consume(token,action))).not.toContain(token);
  });
});
