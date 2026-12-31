import { describe, expect, it } from 'vitest';
import { parseJudgeCameraUrl } from '../components/game/TableDisplayControls';
describe('judge-only camera source', () => {
  it('accepts a secure viewing link and rejects executable URLs and embedded credentials', () => {
    expect(parseJudgeCameraUrl(' https://example.com/live?room=1 ')).toBe('https://example.com/live?room=1');
    for (const unsafe of ['', 'http://example.com', 'javascript:alert(1)', 'data:text/html,test', 'https://user:pwd@example.com', '//example.com']) {
      expect(parseJudgeCameraUrl(unsafe)).toBeNull();
    }
  });
});
