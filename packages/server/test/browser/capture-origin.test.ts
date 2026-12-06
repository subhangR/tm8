import {expect,it,vi} from 'vitest';
import {browserCaptureOrigin} from '../../src/browser/capture-origin.js';
it('names both exact environment values when secure capture is unavailable through a mismatch',()=>{
 const log=vi.fn();expect(browserCaptureOrigin('https://other.example','https://tm8.sh',log)).toBeUndefined();
 expect(log).toHaveBeenCalledWith(expect.stringContaining('TM8_PUBLIC_ORIGIN="https://other.example" differs from TM8_BROWSER_CAPTURE_ORIGIN="https://tm8.sh"'));
 expect(browserCaptureOrigin('https://tm8.sh','https://tm8.sh',log)).toBe('https://tm8.sh');
 for(const v of ['http://tm8.sh','https://tm8.sh/','https://tm8.sh/path','https://user:pass@tm8.sh'])expect(browserCaptureOrigin(v,v,log)).toBeUndefined();
});
