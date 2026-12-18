import { stableJson } from './stable-json';

describe('stableJson', () => {
  it('should give the same text whatever order the keys are in, at any depth', () => {
    const a = { deck: 'd', cards: [{ data: { front: 'f', back: 'b' }, label: 'x' }] };
    const b = { cards: [{ label: 'x', data: { back: 'b', front: 'f' } }], deck: 'd' };

    expect(stableJson(a)).toBe(stableJson(b));
  });

  it('should keep the order of a list', () => {
    expect(stableJson([1, 2])).not.toBe(stableJson([2, 1]));
  });

  it('should tell different values apart', () => {
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
    expect(stableJson({ a: null })).not.toBe(stableJson({}));
  });
});
