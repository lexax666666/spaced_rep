import { MAX_ERROR_MESSAGE_LENGTH, NO_ERROR_TEXT, parseFrameMessage } from './messages';

describe('parseFrameMessage', () => {
  it('should accept ready', () => {
    expect(parseFrameMessage({ type: 'ready' })).toEqual({ type: 'ready' });
  });

  it('should accept finish with a score from 0 to 1', () => {
    expect(parseFrameMessage({ type: 'finish', score: 0 })).toEqual({ type: 'finish', score: 0 });
    expect(parseFrameMessage({ type: 'finish', score: 0.8 })).toEqual({ type: 'finish', score: 0.8 });
    expect(parseFrameMessage({ type: 'finish', score: 1 })).toEqual({ type: 'finish', score: 1 });
  });

  it('should read finish without a score as no score', () => {
    expect(parseFrameMessage({ type: 'finish' })).toEqual({ type: 'finish', score: null });
    expect(parseFrameMessage({ type: 'finish', score: null })).toEqual({ type: 'finish', score: null });
  });

  it.each([-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY, '1', true, {}])(
    'should refuse finish with the score %j',
    (score) => {
      expect(parseFrameMessage({ type: 'finish', score })).toBeNull();
    },
  );

  it('should accept resize with a height', () => {
    expect(parseFrameMessage({ type: 'resize', height: 240 })).toEqual({ type: 'resize', height: 240 });
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, '240', undefined])(
    'should refuse resize with the height %j',
    (height) => {
      expect(parseFrameMessage({ type: 'resize', height })).toBeNull();
    },
  );

  it('should accept error with its message', () => {
    expect(parseFrameMessage({ type: 'error', message: 'x is not defined' })).toEqual({
      type: 'error',
      message: 'x is not defined',
    });
  });

  it('should cut a long error message and put spaces where control characters were', () => {
    const long = parseFrameMessage({ type: 'error', message: 'a'.repeat(MAX_ERROR_MESSAGE_LENGTH + 50) });
    expect(long).toEqual({ type: 'error', message: `${'a'.repeat(MAX_ERROR_MESSAGE_LENGTH)}…` });

    expect(parseFrameMessage({ type: 'error', message: 'one\ntwo\u0000three‮four' })).toEqual({
      type: 'error',
      message: 'one two three four',
    });
  });

  it('should give an error with no text a message that says so', () => {
    expect(parseFrameMessage({ type: 'error', message: '' })).toEqual({ type: 'error', message: NO_ERROR_TEXT });
    expect(parseFrameMessage({ type: 'error', message: ' \n\u200B ' })).toEqual({
      type: 'error',
      message: NO_ERROR_TEXT,
    });
  });

  it('should not read past the start of a message of any length', () => {
    const huge = `${'a'.repeat(MAX_ERROR_MESSAGE_LENGTH * 4)}${'\u0000'.repeat(5_000_000)}`;
    const started = performance.now();

    const parsed = parseFrameMessage({ type: 'error', message: huge });

    expect(parsed).toEqual({ type: 'error', message: `${'a'.repeat(MAX_ERROR_MESSAGE_LENGTH)}…` });
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('should refuse an error whose message is not text', () => {
    expect(parseFrameMessage({ type: 'error', message: { toString: () => 'x' } })).toBeNull();
    expect(parseFrameMessage({ type: 'error' })).toBeNull();
  });

  it('should keep only the fields a message has', () => {
    expect(parseFrameMessage({ type: 'ready', extra: 1 })).toEqual({ type: 'ready' });
    expect(parseFrameMessage({ type: 'finish', score: 1, rating: 'EASY' })).toEqual({ type: 'finish', score: 1 });
  });

  it.each([undefined, null, 'ready', 7, [], {}, { type: 'init' }, { type: 'call' }, { type: 7 }])(
    'should refuse %j',
    (value) => {
      expect(parseFrameMessage(value)).toBeNull();
    },
  );
});
