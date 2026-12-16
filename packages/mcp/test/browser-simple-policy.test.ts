import {describe,it,expect} from 'vitest';
import {normalisePolicy,checkUrl,isPublicWebHost} from '../src/browser/policy.js';
import {readSimpleLaunchEnv} from '../src/browser/simple-cli.js';
const session='019f0000-0000-7000-8000-000000000001',owner='019f0000-0000-7000-8000-000000000002';
describe('simple public web and launch boundary',()=>{
 it('opens ordinary sites across domains without relaxing ordinary allowlist mode',()=>{
  const p=normalisePolicy({taskId:session,allowedHosts:[],publicWeb:true});
  for(const url of ['https://www.goindigo.in/','https://example.com/a?q=public','http://93.184.216.34/'])expect(checkUrl(url,p).ok).toBe(true);
  expect(()=>normalisePolicy({taskId:session,allowedHosts:[]})).toThrow();
  expect(checkUrl('https://other.example/',normalisePolicy({taskId:session,allowedHosts:['example.com']})).ok).toBe(false);
 });
 it('rejects local addresses, ambiguous schemes and URL credentials',()=>{
  const p=normalisePolicy({taskId:session,allowedHosts:[],publicWeb:true});
  for(const url of ['file:///etc/passwd','javascript:alert(1)','http://localhost/','http://127.0.0.1/','http://2130706433/','http://169.254.169.254/','http://10.0.0.1/','http://[::1]/','http://[::ffff:127.0.0.1]/','https://user:pass@example.com/','http://metadata.google.internal/'])expect(checkUrl(url,p).ok).toBe(false);
  for(const host of ['192.168.1.2','172.16.1.1','100.64.0.1','198.18.0.1','2001:db8::1','fc00::1'])expect(isPublicWebHost(host)).toBe(false);
 });
 it('requires only explicit simple flag and a trusted session identity, never broker or task',()=>{
  const env={TM8_BROWSER_SIMPLE:'1',TM8_BROWSER_SESSION_ID:session,TM8_BROWSER_OWNER_ID:owner};
  expect(readSimpleLaunchEnv({...env,TM8_BROWSER_OWNER_ID:'trusted-local-owner'}).binding.ownerId).toBe('trusted-local-owner');
  expect(readSimpleLaunchEnv(env)).toEqual({binding:{sessionId:session,ownerId:owner}});
  for(const override of [{TM8_BROWSER_SIMPLE:'0'},{TM8_BROWSER_OWNER_ID:''},{TM8_BROWSER_OWNER_ID:'owner\u0085'},{TM8_BROWSER_TASK_ID:'unknown'},{TM8_BROWSER_EXECUTABLE_PATH:'relative/chrome'}])expect(()=>readSimpleLaunchEnv({...env,...override})).toThrow();
  expect(readSimpleLaunchEnv({...env,TM8_BROWSER_EXECUTABLE_PATH:'/private/chrome'}).executablePath).toBe('/private/chrome');
 });
 it('runs headed only with the flag AND a real X display name; otherwise stays headless',()=>{
  const env={TM8_BROWSER_SIMPLE:'1',TM8_BROWSER_SESSION_ID:session,TM8_BROWSER_OWNER_ID:owner};
  expect(readSimpleLaunchEnv({...env,TM8_BROWSER_HEADED:'1',DISPLAY:':99'}).headed).toBe(true);
  for(const extra of [{DISPLAY:':99'},{TM8_BROWSER_HEADED:'1'},{TM8_BROWSER_HEADED:'1',DISPLAY:'remote.example:0'},{TM8_BROWSER_HEADED:'true',DISPLAY:':99'}])
   expect(readSimpleLaunchEnv({...env,...extra}).headed).toBeUndefined();
 });
});
