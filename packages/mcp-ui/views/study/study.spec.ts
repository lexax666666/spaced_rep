import type { StudyData } from '../../src/contract';
import { createStudy, ratingsForModel } from './study';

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

describe('ratingsForModel', () => {
  it('should list each rated card as submit_review takes it, with a score only when the step gave one', () => {
    const text = ratingsForModel('deck-1', [
      { cardId: 'card-1', steps: [{ stepId: 'step-1', rating: 'GOOD', score: 1 }] },
      { cardId: 'card-2', steps: [{ stepId: 'step-2', rating: 'AGAIN', score: null }] },
    ]);

    expect(text).toContain('submit_review');
    expect(text).toContain('{"deckId":"deck-1","cardId":"card-1","steps":[{"stepId":"step-1","rating":"GOOD","score":1}]}');
    expect(text).toContain('{"deckId":"deck-1","cardId":"card-2","steps":[{"stepId":"step-2","rating":"AGAIN"}]}');
  });
});

describe('createStudy', () => {
  let root: HTMLElement;
  let tellModel: ReturnType<typeof vi.fn<(text: string) => Promise<unknown>>>;
  const message = (): string => root.querySelector('.message')?.textContent ?? '';
  /** The step on screen says it is answered, and the user rates it. */
  const answerAndRate = (rating: string): void => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'finish', score: 1 },
        source: root.querySelector('iframe')?.contentWindow as never,
        origin: 'null',
      }),
    );
    (root.querySelector(`button.rating-${rating}`) as HTMLButtonElement).click();
  };

  beforeEach(() => {
    root = document.createElement('main');
    document.body.replaceChildren(root);
    tellModel = vi.fn<(text: string) => Promise<unknown>>().mockResolvedValue(undefined);
  });

  it('should play the cards of a study_cards result', () => {
    createStudy(root, tellModel).show(result);

    expect(root.querySelector('h1')?.textContent).toBe('Study');
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should tell the model how the user rated a card, with ids and ratings only', () => {
    createStudy(root, tellModel).show(result);

    answerAndRate('good');

    expect(tellModel).toHaveBeenCalledTimes(1);
    const [text] = tellModel.mock.calls[0] as [string];
    expect(text).toContain('{"deckId":"deck-1","cardId":"card-1","steps":[{"stepId":"step-1","rating":"GOOD","score":1}]}');
    expect(text).not.toContain('hola');
  });

  it('should tell the model the newest rating when the user changes it', () => {
    createStudy(root, tellModel).show(result);
    answerAndRate('good');

    (root.querySelector('button.rating-easy') as HTMLButtonElement).click();

    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).toContain('"rating":"EASY"');
    expect(text).not.toContain('"rating":"GOOD"');
  });

  it('should forget the ratings of cards that a new result replaced', () => {
    const study = createStudy(root, tellModel);
    study.show(result);
    answerAndRate('good');

    study.show({
      structuredContent: { ...shown, cards: [{ ...shown.cards[0], id: 'card-9', steps: [{ ...shown.cards[0]?.steps[0], id: 'step-9' }] }] },
    });
    answerAndRate('hard');

    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).toContain('"cardId":"card-9"');
    expect(text).not.toContain('"cardId":"card-1"');
  });

  it('should show a new result in place of the one on screen', () => {
    const study = createStudy(root, tellModel);
    study.show(result);

    study.show({ structuredContent: { ...shown, total: 0, cards: [] } });

    expect(root.querySelectorAll('iframe')).toHaveLength(0);
    expect(message()).toBe('Nothing is due in “Spanish”.');
  });

  it("should show a failed call's own text", () => {
    createStudy(root, tellModel).show({ isError: true, content: [{ type: 'text', text: 'Deck not found' }] });

    expect(message()).toBe('Deck not found');
  });

  it('should show a general message for a result it cannot read, not what the model was told', () => {
    createStudy(root, tellModel).show({ content: result.content, structuredContent: { cards: 'x' } });

    expect(message()).toBe('These cards could not be shown.');
  });

  it('should say so when the call was cancelled or the host could not be reached', () => {
    const study = createStudy(root, tellModel);

    study.cancel();
    expect(message()).toBe('The cards were not loaded.');

    study.unavailable();
    expect(message()).toBe('Could not load the study view.');
  });
});
