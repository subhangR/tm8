import { describe, expect, it } from 'vitest';
import { isReviewRequest, lineBeside } from './facts';

describe('work v2: reading tm8 into facts', () => {
  it('drops the status word from the second line, since the row says it already', () => {
    expect(lineBeside('Working', 'Working on the importer')).toBe('on the importer');
    expect(lineBeside('Working', 'Working')).toBeNull();
    expect(lineBeside('Working', 'Running the tests')).toBe('Running the tests');
    expect(lineBeside('Working', null)).toBeNull();
  });

  it('a request to review or approve is a review, anything else is a question', () => {
    expect(isReviewRequest({ actionType: 'review' })).toBe(true);
    expect(isReviewRequest({ actionType: 'approve' })).toBe(true);
    expect(isReviewRequest({ actionType: 'decide' })).toBe(false);
    expect(isReviewRequest({})).toBe(false);
  });
});
