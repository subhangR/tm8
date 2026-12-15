import { describe, expect, it } from 'vitest';
import { nextStepFor } from '../src/tools.js';

describe('nextStepFor', () => {
  it('tells the agent to ask the person, not to work around an untrusted project', () => {
    const step = nextStepFor({ trust: 'untrusted', projectId: '01a2794f-f58b-79d0-9bd2-a2281d515903' })!;
    expect(step).toContain('01a2794f-f58b-79d0-9bd2-a2281d515903');
    expect(step).toContain('Trust this project');
    expect(step).toContain('Do not work around');
  });

  it('adds nothing to any other refusal', () => {
    expect(nextStepFor({ trust: 'trusted' })).toBeNull();
    expect(nextStepFor({ sqlstate: '42501' })).toBeNull();
    expect(nextStepFor(undefined)).toBeNull();
  });
});
