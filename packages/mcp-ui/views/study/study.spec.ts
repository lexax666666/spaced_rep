import type { StudyData } from '../../src/contract';
import { createStudy } from './study';

const VERSION_ID = '01a25bfd-847a-7652-a645-18165e978143';

const shown: StudyData = {
  deck: { id: 'deck-1', name: 'Spanish' },
  total: 1,
  cards: [
    {
      id: 'card-1',
      seed: 7,
      steps: [{ id: 'step-1', label: 'Meaning', source: VERSION_ID, data: { front: 'hola', back: 'hello' }, show: 'ask' }],
    },
  ],
  sources: {
    [VERSION_ID]: {
      name: 'FLASH_CARD_GENERAL',
      code: { html: '', css: '', js: 'function render() {}' },
      saved: { versionId: VERSION_ID, version: 1 },
    },
  },
};
const result = { content: [{ type: 'text', text: "Sent to the user's screen: 1 card" }], structuredContent: shown };

describe('createStudy', () => {
  let root: HTMLElement;
  const message = (): string => root.querySelector('.message')?.textContent ?? '';

  beforeEach(() => {
    root = document.createElement('main');
    document.body.replaceChildren(root);
  });

  it('should play the cards of a study_cards result', () => {
    createStudy(root).show(result);

    expect(root.querySelector('h1')?.textContent).toBe('Study');
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('should show a new result in place of the one on screen', () => {
    const study = createStudy(root);
    study.show(result);

    study.show({ structuredContent: { ...shown, total: 0, cards: [] } });

    expect(root.querySelectorAll('iframe')).toHaveLength(0);
    expect(message()).toBe('Nothing is due in “Spanish”.');
  });

  it("should show a failed call's own text", () => {
    createStudy(root).show({ isError: true, content: [{ type: 'text', text: 'Deck not found' }] });

    expect(message()).toBe('Deck not found');
  });

  it('should show a general message for a result it cannot read, not what the model was told', () => {
    createStudy(root).show({ content: result.content, structuredContent: { cards: 'x' } });

    expect(message()).toBe('These cards could not be shown.');
  });

  it('should say so when the call was cancelled or the host could not be reached', () => {
    const study = createStudy(root);

    study.cancel();
    expect(message()).toBe('The cards were not loaded.');

    study.unavailable();
    expect(message()).toBe('Could not load the study view.');
  });
});
