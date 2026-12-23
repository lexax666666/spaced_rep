import type { UsableVersion } from '../repositories/step-types.dao';
import type { StudyCards } from '../reviews/reviews.service';
import { studyOutput, studyText, toStudyData } from './study-view';

const FLASH = '00000000-0000-7000-8000-00000000000a';
const CHESS = '00000000-0000-7000-8000-00000000000b';

const version = (id: string, name: string): UsableVersion =>
  ({
    stepTypeName: name,
    version: {
      id,
      version: 2,
      html: `<p>${name}</p>`,
      css: 'p{}',
      js: 'function render() {}',
    },
  }) as UsableVersion;

const step = (id: string, stepTypeVersionId: string, show: 'ask' | 'note') => ({
  id,
  position: 1,
  label: `Step ${id}`,
  stepTypeVersionId,
  data: { front: id },
  show,
});

const due: StudyCards = {
  deck: { id: 'deck-1', name: 'Spanish' },
  total: 5,
  cards: [
    {
      id: 'card-1',
      deckId: 'deck-1',
      steps: [step('s1', FLASH, 'note'), step('s2', FLASH, 'ask')],
    },
    { id: 'card-2', deckId: 'deck-1', steps: [step('s3', CHESS, 'ask')] },
  ],
  versions: [version(FLASH, 'FLASH_CARD_GENERAL'), version(CHESS, 'CHESS')],
};

describe('toStudyData', () => {
  it('should give each card its steps, marked ask or note, and each version once', () => {
    const data = toStudyData(due);

    expect(data.deck).toEqual({ id: 'deck-1', name: 'Spanish' });
    expect(data.total).toBe(5);
    expect(data.cards.map((card) => card.id)).toEqual(['card-1', 'card-2']);
    expect(data.cards[0].steps).toEqual([
      {
        id: 's1',
        label: 'Step s1',
        source: FLASH,
        data: { front: 's1' },
        show: 'note',
      },
      {
        id: 's2',
        label: 'Step s2',
        source: FLASH,
        data: { front: 's2' },
        show: 'ask',
      },
    ]);
    expect(data.sources).toEqual({
      [FLASH]: {
        name: 'FLASH_CARD_GENERAL',
        code: {
          html: '<p>FLASH_CARD_GENERAL</p>',
          css: 'p{}',
          js: 'function render() {}',
        },
        saved: { versionId: FLASH, version: 2 },
      },
      [CHESS]: {
        name: 'CHESS',
        code: { html: '<p>CHESS</p>', css: 'p{}', js: 'function render() {}' },
        saved: { versionId: CHESS, version: 2 },
      },
    });
  });

  it('should give every card a whole-number seed a review can store', () => {
    for (const card of toStudyData(due).cards) {
      expect(Number.isInteger(card.seed)).toBe(true);
      expect(card.seed).toBeGreaterThanOrEqual(0);
      expect(card.seed).toBeLessThan(2 ** 31);
    }
  });

  it('should match what the tool promises in its output schema', () => {
    expect(studyOutput.safeParse(toStudyData(due)).success).toBe(true);
  });

  it('should leave out a card with a step whose code did not come back', () => {
    const data = toStudyData({ ...due, versions: [due.versions[0]] });

    expect(data.cards.map((card) => card.id)).toEqual(['card-1']);
  });
});

describe('studyText', () => {
  it('should say what was sent and what is left for the model, without the cards', () => {
    const text = studyText(toStudyData(due));

    expect(text).toContain('2 cards of the 5 due');
    expect(text).toContain('2 steps to ask');
    expect(text).toContain('submit_review');
    expect(text).toContain('exactly as rated');
    expect(text).toContain('do not call submit_review for those');
    expect(text).not.toContain('Spanish');
    expect(text).not.toContain('function render');
  });

  it('should say so when nothing is due', () => {
    expect(
      studyText(toStudyData({ ...due, cards: [], total: 0, versions: [] })),
    ).toBe('Nothing is due in this deck right now. Nothing was sent to play.');
  });
});
