import type { Scope } from './contract.js';
import type { BrowserDriver, DisposableBrowser } from './drivers/driver.js';
import { browseMode, LIMITS } from './config.js';
import type { ScopeAuthority } from './authority.js';
import { assertCurrent } from './authority.js';
import { refuse } from './errors.js';
/** Trusted executor service; never exposed directly to the model or live HTTP. */
export class BrowserSessions {
  #sessions=new Map<string,{browser:DisposableBrowser;scope:Scope;born:number;used:number}>();#dirty=false;#opening=new Set<string>();#timer:ReturnType<typeof setInterval>|undefined;
  constructor(private driver:BrowserDriver,private authority:ScopeAuthority,private revoke:(scope:Scope)=>Promise<void>,private env:NodeJS.ProcessEnv=process.env,private now=Date.now){}
  #key(s:Scope){return s.ownerId+'|'+s.taskId+'|'+s.sessionId;}
  async open(scope:Scope,proxyServer:string):Promise<DisposableBrowser>{
    if(browseMode(this.env)==='off')refuse('disabled');if(this.#dirty)refuse('isolation_unavailable');assertCurrent(this.authority,scope);
    const key=this.#key(scope);if(this.#sessions.has(key)||this.#opening.has(key))refuse('outside_task');
    this.#opening.add(key);
    let browser:DisposableBrowser;try{browser=await this.driver.launch({scope,proxyServer});}finally{this.#opening.delete(key);}
    try{assertCurrent(this.authority,scope);}catch(e){await browser.close();throw e;}
    this.#sessions.set(key,{browser,scope:structuredClone(scope),born:this.now(),used:this.now()});
    this.#timer??=setInterval(()=>{void this.sweep().catch(()=>{this.#dirty=true;});},1000);this.#timer.unref();return browser;
  }
  touch(scope:Scope):void {assertCurrent(this.authority,scope);const session=this.#sessions.get(this.#key(scope));if(!session)refuse('outside_task');if(this.now()-session.born>=LIMITS.sessionMs||this.now()-session.used>=LIMITS.idleMs)refuse('revoked');session.used=this.now();}
  async close(scope:Scope):Promise<void>{const key=this.#key(scope);const session=this.#sessions.get(key);if(!session)return;try{try{await this.revoke(session.scope);}finally{await session.browser.close();}this.#sessions.delete(key);}catch{this.#dirty=true;refuse('isolation_unavailable');}if(!this.#sessions.size&&this.#timer){clearInterval(this.#timer);this.#timer=undefined;}}
  async sweep():Promise<void>{for(const session of this.#sessions.values()){let current=true;try{assertCurrent(this.authority,session.scope);}catch{current=false;}if(!current||this.now()-session.born>=LIMITS.sessionMs||this.now()-session.used>=LIMITS.idleMs)await this.close(session.scope);}}
  async closeAll():Promise<void>{for(const session of [...this.#sessions.values()])await this.close(session.scope);}
}
