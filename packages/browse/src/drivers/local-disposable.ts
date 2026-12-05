import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type LaunchOptions } from 'playwright-core';
import type { BrowserDriver, BrowserLaunch, DisposableBrowser } from './driver.js';
import { LIMITS } from '../config.js';
import { refuse } from '../errors.js';
/** Fixture-only launcher. Does not claim container isolation; live mode never selects this. */
export class LocalDisposableDriver implements BrowserDriver {
  readonly kind='local-disposable' as const;
  constructor(private options:{executablePath?:string;env?:Record<string,string>;scratchRoot?:string}={}){}
  async launch({proxyServer}:BrowserLaunch):Promise<DisposableBrowser>{
    const proxy=new URL(proxyServer);if(proxy.protocol!=='http:'||proxy.hostname!=='127.0.0.1'||!proxy.port||!proxy.username||!proxy.password)refuse('isolation_unavailable');
    const profilePath=await mkdtemp(join(this.options.scratchRoot??tmpdir(),'tm8-browse-'));
    const env:Record<string,string>={PATH:process.env.PATH??'/usr/bin:/bin',HOME:profilePath,...this.options.env};
    // No inherited credentials; only explicitly provided browser library/font settings.
    for(const key of Object.keys(env))if(!['PATH','HOME','LD_LIBRARY_PATH','LD_PRELOAD','FONTCONFIG_FILE'].includes(key))delete env[key];
    const options:LaunchOptions={headless:true,chromiumSandbox:true,env,...(this.options.executablePath?{executablePath:this.options.executablePath}:{}),proxy:{server:proxy.origin,username:decodeURIComponent(proxy.username),password:decodeURIComponent(proxy.password),bypass:'<-loopback>'},args:['--disable-quic','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-features=WebRtcAllowInputVolumeAdjustment','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']};
    try {
      const context=await chromium.launchPersistentContext(profilePath,{...options,acceptDownloads:false,serviceWorkers:'block',permissions:[],ignoreHTTPSErrors:false,viewport:{width:1024,height:768}});
      const teardown=async()=>{await context.close();await rm(profilePath,{recursive:true,force:true});};
      await context.routeWebSocket('**/*',route=>route.close());
      const wire=(page:import('playwright-core').Page)=>{page.on('download',download=>{void download.cancel();});page.on('dialog',dialog=>{void dialog.dismiss();});page.on('filechooser',()=>{void context.close();});};
      context.on('page',page=>{if(context.pages().length>LIMITS.maxPages){void page.close();return;}wire(page);});
      for(const page of context.pages())wire(page);
      const page=context.pages()[0]??await context.newPage();let closed=false;
      return {context,page,profilePath,close:async()=>{if(closed)return;await teardown();closed=true;}};
    }catch{await rm(profilePath,{recursive:true,force:true});refuse('isolation_unavailable');}
  }
}
