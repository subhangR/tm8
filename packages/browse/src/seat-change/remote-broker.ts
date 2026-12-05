/** Authenticated control plane, independent of the remote CDP endpoint. No provider secrets in URLs. */
import { createHash, randomUUID } from 'node:crypto';
import { gatedCanonicalJson } from '@tm8/contract';
import { z } from 'zod';
import type { RemoteSeatLease, RemoteSeatLeaseBroker } from './remote-driver.js';
const scopeSchema = z.object({ownerId:z.string().min(1),taskId:z.string().min(1),sessionId:z.string().min(1),jobId:z.string().min(1),policyVersion:z.number().int()}).strict();
const leaseSchema = z.object({
  id:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), endpoint:z.string().max(2048),
  headers:z.record(z.string().max(4096)),expiresAt:z.number().int().safe(),scope:scopeSchema,
  proxyServer:z.string().max(2048),attestationId:z.string().min(1).max(256),
  isolation:z.object({kind:z.literal('exclusive-container'),freshProfile:z.literal(true),sandboxEnforced:z.literal(true),exclusiveTask:z.literal(true),proxyEnforced:z.literal(true),directEgressDenied:z.literal(true),fixtureNetworkOnly:z.literal(true),downloadsDenied:z.literal(true),serviceWorkersDenied:z.literal(true),destroyProfileOnRevoke:z.literal(true)}).strict(),
}).strict();
export interface RemoteSeatBrokerClientOptions {
  /** Exact reviewed HTTPS control-plane origin, separate from the CDP service. */
  origin:string;
  /** Trusted short-lived service credential. Never log or persist this object. */
  authorization:string;
  fetch?:typeof globalThis.fetch;
  /** Trusted test seam; production uses randomUUID. */
  newLeaseId?:()=>string;
}
export function remoteSeatLeaseDigest(lease:RemoteSeatLease):string {
  return createHash('sha256').update(gatedCanonicalJson(lease)).digest('hex');
}
/** Service must independently attest the provisioned container and enforce revocation/expiry. */
export class AuthenticatedRemoteSeatLeaseBroker implements RemoteSeatLeaseBroker {
  #dirty=false;
  constructor(private options:RemoteSeatBrokerClientOptions) {
    const url=new URL(options.origin);
    if(url.protocol!=='https:' || url.origin!==options.origin || url.username || url.password || !options.authorization || /[\r\n]/.test(options.authorization)) throw Error('remote_broker_configuration');
  }
  async #request(path:string,method:'POST'|'GET'|'DELETE',body?:unknown):Promise<unknown> {
    try {
      const response=await (this.options.fetch??globalThis.fetch)(this.options.origin+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{authorization:this.options.authorization,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
      if(!response.ok || response.redirected || !response.body) throw Error();
      const reader=response.body.getReader();let length=0;const chunks:Uint8Array[]=[];
      try {for(;;){const chunk=await reader.read();if(chunk.done)break;length+=chunk.value.byteLength;if(length>32768)throw Error();chunks.push(chunk.value);}} finally {await reader.cancel();}
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {throw Error('remote_broker_unavailable');}
  }
  async acquire(input:Parameters<RemoteSeatLeaseBroker['acquire']>[0]):Promise<RemoteSeatLease> {
    if(this.#dirty)throw Error('remote_broker_unavailable');
    // Client chooses a cleanup address before provisioning; a lost response must not orphan a lease.
    const leaseId=(this.options.newLeaseId??randomUUID)();
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(leaseId))throw Error('remote_broker_configuration');
    try {
      const result=leaseSchema.parse(await this.#request('/v1/seat-leases','POST',{...input,leaseId}));
      if(result.id!==leaseId)throw Error();
      return result;
    } catch {
      try {await this.revoke(leaseId);if(!await this.destroyed(leaseId))this.#dirty=true;}catch{this.#dirty=true;}
      throw Error('remote_broker_unavailable');
    }
  }

  async verify(lease:RemoteSeatLease,expected:Parameters<RemoteSeatLeaseBroker['verify']>[1]):Promise<boolean> {
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(lease.id))return false;
    const digest=remoteSeatLeaseDigest(lease);
    const result=z.object({verified:z.boolean(),leaseDigest:z.string()}).strict().parse(await this.#request(`/v1/seat-leases/${lease.id}/verify`,'POST',{expected,leaseDigest:digest}));
    return result.verified && result.leaseDigest===digest;
  }
  async revoke(leaseId:string):Promise<void> {
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(leaseId))throw Error('remote_broker_invalid_id');
    const result=z.object({revoked:z.literal(true)}).strict().safeParse(await this.#request(`/v1/seat-leases/${leaseId}`,'DELETE'));
    if(!result.success){this.#dirty=true;throw Error('remote_broker_revoke_unconfirmed');}
  }
  async destroyed(leaseId:string):Promise<boolean> {
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(leaseId))return false;
    const result=z.object({destroyed:z.boolean()}).strict().safeParse(await this.#request(`/v1/seat-leases/${leaseId}/destruction`,'GET'));
    const confirmed=result.success && result.data.destroyed;
    if(!confirmed)this.#dirty=true;
    return confirmed;
  }
}
