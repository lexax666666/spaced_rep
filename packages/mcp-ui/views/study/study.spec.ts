import type { StudyData } from '../../src/contract';
import { type ReviewToSave, type ToolResult, createStudy, ratingsForModel, savedForModel } from './study';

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

const review: ReviewToSave = { deckId: 'deck-1', cardId: 'card-1', steps: [{ stepId: 'step-1', rating: 'GOOD', score: 1 }] };

describe('ratingsForModel', () => {
  it('should list each card still to save as submit_review takes it', () => {
    const text = ratingsForModel([review, { deckId: 'deck-1', cardId: 'card-2', steps: [{ stepId: 'step-2', rating: 'AGAIN' }] }]);

    expect(text).toContain('submit_review');
    expect(text).toContain('{"deckId":"deck-1","cardId":"card-1","steps":[{"stepId":"step-1","rating":"GOOD","score":1}]}');
    expect(text).toContain('{"deckId":"deck-1","cardId":"card-2","steps":[{"stepId":"step-2","rating":"AGAIN"}]}');
  });
});

describe('savedForModel', () => {
  it('should name the cards that are saved, tell the model not to save them again, and say what is left', () => {
    const text = savedForModel(['card-1', 'card-2'], 5, 9);

    expect(text).toContain('saved the reviews of 2 of the 5 cards');
    expect(text).toContain('["card-1","card-2"]');
    expect(text).toContain('Do not call submit_review for these cards');
    expect(text).toContain("7 of the deck's due cards are not reviewed yet.");
  });

  it('should say so when nothing that was due is left', () => {
    expect(savedForModel(['card-1'], 1, 1)).toContain('Every card that was due is reviewed.');
  });
});

describe('createStudy', () => {
  let root: HTMLElement;
  let tellModel: ReturnType<typeof vi.fn<(text: string) => Promise<unknown>>>;
  let saveReview: ReturnType<typeof vi.fn<(review: ReviewToSave) => Promise<ToolResult>>>;
  const make = () => createStudy(root, { tellModel, saveReview });
  const message = (): string => root.querySelector('.message')?.textContent ?? '';
  const status = (): string => root.querySelector('.status')?.textContent ?? '';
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
  /** Lets a save and what follows it settle. */
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  };

  beforeEach(() => {
    root = document.createElement('main');
    document.body.replaceChildren(root);
    tellModel = vi.fn<(text: string) => Promise<unknown>>().mockResolvedValue(undefined);
    saveReview = vi
      .fn<(review: ReviewToSave) => Promise<ToolResult>>()
      .mockResolvedValue({ content: [{ type: 'text', text: '{"cardId":"card-1"}' }] });
  });

  it('should play the cards of a study_cards result, saving and telling nothing yet', () => {
    make().show(result);

    expect(root.querySelector('h1')?.textContent).toBe('Study');
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(saveReview).not.toHaveBeenCalled();
    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should save a rated card through submit_review, as the user rated it', async () => {
    make().show(result);

    answerAndRate('good');
    await settle();

    expect(saveReview).toHaveBeenCalledTimes(1);
    expect(saveReview).toHaveBeenCalledWith(review);
    expect(status()).toBe('Saved. That was the last card here.');
  });

  it('should tell the model which cards it saved, so the model does not save them again', async () => {
    make().show(result);

    answerAndRate('good');
    await settle();

    expect(tellModel).toHaveBeenCalledTimes(1);
    const [text] = tellModel.mock.calls[0] as [string];
    expect(text).toContain('["card-1"]');
    expect(text).toContain('Do not call submit_review for these cards');
    expect(text).not.toContain('hola');
  });

  it('should count the card as saved even when the model cannot be told', async () => {
    tellModel.mockRejectedValue(new Error('no'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    make().show(result);

    answerAndRate('good');
    await settle();

    expect(status()).toBe('Saved. That was the last card here.');
    logged.mockRestore();
  });

  it('should hand the ratings to the model when this app will not let the view save', async () => {
    saveReview.mockRejectedValue(new Error('tools/call is not allowed'));
    make().show(result);

    answerAndRate('good');
    await settle();

    const [text] = tellModel.mock.calls[0] as [string];
    expect(text).toContain('could not save them itself');
    expect(text).toContain(JSON.stringify(review));
    expect(status()).toBe('Every step that was due is rated. Your ratings were handed to the assistant to save.');
  });

  it('should say nothing was saved when neither the view nor the model could take the ratings', async () => {
    saveReview.mockRejectedValue(new Error('tools/call is not allowed'));
    tellModel.mockRejectedValue(new Error('refused'));
    make().show(result);

    answerAndRate('good');
    await settle();

    expect(status()).toBe('Your ratings were not saved (refused). Choose a rating to try again.');
  });

  it('should tell the model of the cards left to it and the cards saved in one text', async () => {
    const two = {
      structuredContent: {
        ...shown,
        total: 2,
        cards: [shown.cards[0], { ...shown.cards[0], id: 'card-2', steps: [{ ...shown.cards[0]?.steps[0], id: 'step-2' }] }],
      },
    };
    // The first card cannot be saved from here; the second can.
    saveReview.mockRejectedValueOnce(new Error('tools/call is not allowed'));
    make().show(two);

    answerAndRate('good');
    await settle();
    (root.querySelector('button.next') as HTMLButtonElement).click();
    answerAndRate('hard');
    await settle();

    const [text] = tellModel.mock.calls[1] as [string];
    // The model keeps only this text, so it must still be told to save the first card.
    expect(text).toContain('"cardId":"card-1"');
    expect(text).toContain('could not save them itself');
    expect(text).toContain('saved the reviews of 1 of the 2 cards it shows');
    expect(text).toContain('["card-2"]');
  });

  it('should stop leaving a card to the model once a second try saves it', async () => {
    saveReview.mockRejectedValueOnce(new Error('tools/call is not allowed'));
    make().show(result);
    answerAndRate('good');
    await settle();

    (root.querySelector('button.rating-easy') as HTMLButtonElement).click();
    await settle();

    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).not.toContain('could not save them itself');
    expect(text).toContain('["card-1"]');
    expect(text).toContain('Do not call submit_review for these cards');
  });

  it('should not leave a card to the model when the model could not be told of it', async () => {
    saveReview.mockRejectedValueOnce(new Error('tools/call is not allowed'));
    tellModel.mockRejectedValueOnce(new Error('refused'));
    make().show(result);
    answerAndRate('good');
    await settle();

    // The retry saves, and the text names no card as left to the model.
    (root.querySelector('button.rating-good') as HTMLButtonElement).click();
    await settle();

    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).not.toContain('could not save them itself');
    expect(status()).toBe('Saved. That was the last card here.');
  });

  it('should not report a save that ends after its cards were replaced', async () => {
    const pending: ((answer: ToolResult) => void)[] = [];
    saveReview.mockImplementationOnce(() => new Promise<ToolResult>((resolve) => pending.push(resolve)));
    const study = make();
    study.show(result);
    answerAndRate('good');

    study.show({ structuredContent: { ...shown, total: 0, cards: [] } });
    pending[0]?.({ content: [] });
    await settle();

    expect(tellModel).not.toHaveBeenCalled();
  });

  it("should show the server's reason when it refuses the review, and tell the model nothing", async () => {
    saveReview.mockResolvedValue({ isError: true, content: [{ type: 'text', text: 'Step step-1 is not due yet' }] });
    make().show(result);

    answerAndRate('good');
    await settle();

    expect(status()).toBe('Your ratings were not saved (Step step-1 is not due yet). Choose a rating to try again.');
    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should forget the cards of a result that a new one replaced', async () => {
    const study = make();
    study.show(result);
    answerAndRate('good');
    await settle();

    study.show({
      structuredContent: { ...shown, cards: [{ ...shown.cards[0], id: 'card-9', steps: [{ ...shown.cards[0]?.steps[0], id: 'step-9' }] }] },
    });
    answerAndRate('hard');
    await settle();

    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).toContain('["card-9"]');
    expect(text).not.toContain('card-1');
  });

  it('should show a new result in place of the one on screen', () => {
    const study = make();
    study.show(result);

    study.show({ structuredContent: { ...shown, total: 0, cards: [] } });

    expect(root.querySelectorAll('iframe')).toHaveLength(0);
    expect(message()).toBe('Nothing is due in “Spanish”.');
  });

  it("should show a failed call's own text", () => {
    make().show({ isError: true, content: [{ type: 'text', text: 'Deck not found' }] });

    expect(message()).toBe('Deck not found');
  });

  it('should show a general message for a result it cannot read, not what the model was told', () => {
    make().show({ content: result.content, structuredContent: { cards: 'x' } });

    expect(message()).toBe('These cards could not be shown.');
  });

  it('should say so when the call was cancelled or the host could not be reached', () => {
    const study = make();

    study.cancel();
    expect(message()).toBe('The cards were not loaded.');

    study.unavailable();
    expect(message()).toBe('Could not load the study view.');
  });
});
