/** Intentionally names both non-secret origin settings; mismatches never enable capture. */
export function browserCaptureOrigin(publicOrigin:string|undefined,captureOrigin:string|undefined,log:(message:string)=>void):string|undefined {
  if(publicOrigin!==captureOrigin){
    log(`[browser secure entry] unavailable: TM8_PUBLIC_ORIGIN=${JSON.stringify(publicOrigin??'(unset)')} differs from TM8_BROWSER_CAPTURE_ORIGIN=${JSON.stringify(captureOrigin??'(unset)')}; set both to the same HTTPS origin.`);
    return undefined;
  }
  if(!publicOrigin)return undefined;
  try {const u=new URL(publicOrigin);if(u.protocol==='https:'&&u.origin===publicOrigin&&!u.username&&!u.password)return publicOrigin;}catch{}
  log('[browser secure entry] unavailable: matching public/capture values must be an exact HTTPS origin.');
  return undefined;
}
