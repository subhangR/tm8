import { fingerprint, type ActionPreview, type Approval, type BrowserPort, type Option, type Receipt, type Requirement } from '../src/index.js';
import type { EvalCase } from './types.js';
/** Replays immutable recorded public browser outputs. Never reads gold labels. */
export class FixtureBrowser implements BrowserPort {
  previewCalls = 0;
  searchCalls = 0;
  commits: Array<{ preview: ActionPreview; approval: Approval }> = [];
  reads = 0;
  selectedOptionId: string | null = null;
  constructor(readonly recorded: EvalCase['recorded'], private readonly now: () => number) {}
  async search(_requirement: Requirement): Promise<Option[]> { this.searchCalls++; return structuredClone(this.recorded.options); }
  async preview(option: Option, _requirement: Requirement): Promise<ActionPreview> {
    this.selectedOptionId = option.id;
    const p = this.recorded.previews[Math.min(this.previewCalls++, this.recorded.previews.length - 1)];
    if (!p) throw new Error('Missing recorded preview');
    return structuredClone(p);
  }
  async commit(preview: ActionPreview, approval: Approval): Promise<Receipt> {
    if (preview.kind === 'pay') throw new Error('Pay must stop for owner handoff');
    if (fingerprint(preview) !== approval.fingerprint || approval.expiresAt <= this.now()) throw new Error('Fixture execution gate refused');
    this.commits.push(structuredClone({ preview, approval }));
    return structuredClone(this.recorded.receipt);
  }
  async readReceipt(_preview: ActionPreview): Promise<Receipt | null> { this.reads++; return structuredClone(this.recorded.receipt); }
}
