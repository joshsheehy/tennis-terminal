import { describe, expect, it } from 'vitest';
import { sheetIsMisfiled } from './sheet-season';

describe('sheetIsMisfiled', () => {
  it('names the one sheet filed under the wrong event, and not its neighbours', () => {
    expect(sheetIsMisfiled('https://www.protennislive.com/posting/2022/2795/mdd.pdf')).toBe(true);
    expect(sheetIsMisfiled('https://www.protennislive.com/posting/2022/2795/mds.pdf')).toBe(false);
    expect(sheetIsMisfiled('https://www.protennislive.com/posting/2022/2801/mdd.pdf')).toBe(false);
  });
});
