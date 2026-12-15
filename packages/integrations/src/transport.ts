import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { resolvePublicAddresses } from './outbound-guard.js';

export interface McpHttpResult { status: number; headers: Record<string,string>; body: string }

/**
 * Why a connection failed, from the socket error's CODE only (ENOTFOUND,
 * ECONNREFUSED, CERT_HAS_EXPIRED, ...). Node's error messages can echo the
 * host or request, so they are never used; a code is a fixed token.
 */
function unavailable(error?: unknown): Error {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return new Error(typeof code === 'string' && /^[A-Z0-9_]{2,64}$/.test(code)
    ? `MCP endpoint unavailable: ${code}` : 'MCP endpoint unavailable');
}
export interface McpHttpInput { url: string; method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'; headers?: Record<string,string>; body?: string }
/** Policy must come from the approved definition, never request input. */
export async function mcpHttp(input: McpHttpInput, allowPrivateNetwork = false): Promise<McpHttpResult> {
  const url = new URL(input.url);
  if (url.username || url.password || url.hash || !['https:','http:'].includes(url.protocol) || (!allowPrivateNetwork && url.protocol!=='https:')) throw new Error('MCP endpoint refused');
  const hostname = url.hostname.replace(/^\[|\]$/g,'');
  const addresses = allowPrivateNetwork
    ? isIP(hostname) ? [{address:hostname,family:isIP(hostname)}] : await lookup(hostname,{all:true}).catch((error: unknown) => { throw unavailable(error); })
    : await resolvePublicAddresses(url,{protocols:['https:']});
  const address = addresses[0];
  if (!address) throw new Error('MCP endpoint refused');
  const pinned: LookupFunction = (_host,options,cb) => {
    if (options.all) (cb as unknown as (err:null, rows: typeof addresses)=>void)(null,[address]);
    else cb(null,address.address,address.family);
  };
  return new Promise((resolve,reject) => {
    let complete = false;
    const fail = (reason: Error = unavailable()) => { if (!complete) { complete=true; reject(reason); } };
    const req = (url.protocol==='https:'?httpsRequest:httpRequest)(url,{method:input.method,headers:input.headers,lookup:pinned,agent:false},res=>{
      const chunks: Buffer[]=[]; let size=0;
      res.on('data',(chunk: Buffer)=>{ size+=chunk.length; if(size>2*1024*1024) { fail(new Error('MCP endpoint unavailable: response over 2 MiB'));req.destroy(); } else chunks.push(chunk); });
      res.on('error',error=>fail(unavailable(error)));
      res.on('end',()=>{
        clearTimeout(timer);
        if(complete)return;
        complete=true;
        const status=res.statusCode??502;
        // Never forward credentials to a redirect destination.
        if(status>=300 && status<400) { reject(new Error('MCP endpoint redirect refused'));return; }
        const headers: Record<string,string>={};
        for(const name of ['content-type','mcp-session-id','www-authenticate','retry-after']) {const value=res.headers[name];if(typeof value==='string')headers[name]=value;}
        resolve({status,headers,body:Buffer.concat(chunks).toString('utf8')});
      });
    });
    const timer=setTimeout(()=>{fail(new Error('MCP endpoint unavailable: no response within 15s'));req.destroy();},15000);
    req.on('error',error=>{clearTimeout(timer);fail(unavailable(error));});
    if(input.body) req.write(input.body);
    req.end();
  });
}
