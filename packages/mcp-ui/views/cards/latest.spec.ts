import { latestOnly } from './latest';

describe('latestOnly', () => {
  it('should say a request is still the latest until another one starts', () => {
    const begin = latestOnly();

    const first = begin();
    expect(first()).toBe(true);

    const second = begin();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it('should keep separate counts for separate uses', () => {
    const beginA = latestOnly();
    const beginB = latestOnly();

    const a = beginA();
    beginB();

    expect(a()).toBe(true);
  });
});
