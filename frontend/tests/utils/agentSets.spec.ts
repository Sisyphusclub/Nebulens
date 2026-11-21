import { beforeEach, describe, expect, it } from 'vitest';

import {
  addAgentTurn,
  getAgentConversations,
  recordAgentRedraw,
  replaceAgentBatch,
  resetAgentConversationsForTests,
  type AgentTurn,
} from '@/hooks/useAgentConversation';
import type { AspectRatio, GenerationSettingsSnapshot, HistoryEntry } from '@/types/image';
import { agentSets, pieceCheck, setFileName } from '@/utils/agentSets';
import type { FeedItem } from '@/utils/generationFeed';

const MADE_AT = '2026-11-17T08:00:00.000Z';
const NOW = Date.parse('2026-11-17T08:01:00.000Z');

function settings(prompt: string, aspectRatio: AspectRatio): GenerationSettingsSnapshot {
  return {
    prompt,
    model: 'gpt-image-2',
    count: 1,
    aspectRatio,
    resolution: 'standard',
    isPublic: false,
    referenceIds: [],
  };
}

function entry(id: string, record: Partial<HistoryEntry['record']> = {}): HistoryEntry {
  return {
    record: {
      id,
      createdAt: MADE_AT,
      prompt: '画面里没有字',
      model: 'gpt-image-2',
      width: 1024,
      height: 1024,
      isPublic: false,
      ...record,
    },
    imageUrl: `/api/outputs/${id}`,
  };
}

function item(id: string, entries: HistoryEntry[], prompt: string, aspect: AspectRatio): FeedItem {
  return { id, createdAt: MADE_AT, entries, settings: settings(prompt, aspect) };
}

function turn(overrides: Partial<AgentTurn> = {}): AgentTurn {
  return {
    id: 'turn-1',
    createdAt: MADE_AT,
    brief: '山柚观音下周上新，出一套物料',
    references: [],
    status: 'done',
    planTitle: '山柚观音上新',
    plan: {
      skillLabel: '活动海报',
      steps: [
        { label: '主海报', settings: settings('主海报提示词', '3:4') },
        { label: '方图', settings: settings('方图提示词', '1:1') },
      ],
    },
    started: 2,
    failed: 0,
    batchIds: ['batch-1', 'batch-2'],
    batchLabels: { 'batch-1': '主海报', 'batch-2': '方图' },
    notes: [],
    ...overrides,
  };
}

const FEED = [
  item('batch-1', [entry('a.png')], '主海报提示词（服务端改写过）', '3:4'),
  item('batch-2', [entry('b.png')], '方图提示词（服务端改写过）', '1:1'),
];

describe('agentSets', () => {
  it('names each picture after the planned piece it is, with the shape it was asked for', () => {
    const [set] = agentSets([turn()], FEED, NOW);

    expect(set).toMatchObject({
      turnId: 'turn-1',
      title: '山柚观音上新',
      planned: 2,
      running: false,
      keys: ['a.png', 'b.png'],
    });
    expect(set?.pieces.map(({ key, label, aspect }) => [key, label, aspect])).toEqual([
      ['a.png', '主海报', '3:4'],
      ['b.png', '方图', '1:1'],
    ]);
    expect(set?.finals.map((piece) => piece.key)).toEqual(['a.png', 'b.png']);
  });

  it('names pictures of requests kept from before batches were named by their prompt', () => {
    const feed = [
      item('batch-1', [entry('a.png')], '主海报提示词', '3:4'),
      item('batch-2', [entry('b.png')], '方图提示词', '1:1'),
    ];
    const old = turn({ batchIds: ['batch-2', 'batch-1'] });
    delete old.batchLabels;

    expect(agentSets([old], feed, NOW)[0]?.pieces.map((piece) => piece.label)).toEqual([
      '方图',
      '主海报',
    ]);
  });

  it('covers the pictures being made while its request runs, and leaves out other requests', () => {
    const pending = item('pending-1', [], '方图提示词', '1:1');
    const sets = agentSets(
      [
        turn({ id: 'turn-0', batchIds: [], planTitle: '别的请求' }),
        turn({ status: 'running', batchIds: ['batch-1'], started: 2 }),
      ],
      [FEED[0] as FeedItem, pending],
      NOW,
    );

    // A request whose pictures are not on the board has no set to frame.
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ running: true, keys: ['a.png', 'pending-1#0'] });
    expect(sets[0]?.finals).toHaveLength(1);
  });

  it('puts a redraw in place of the picture whose text it fixes', () => {
    const issues = {
      status: 'issues' as const,
      segments: [{ text: '新品上市', found: '新吕上市', ok: false }],
    };
    const feed = [
      item('batch-1', [entry('a.png')], '主海报提示词', '3:4'),
      item('batch-2', [entry('b.png', { textCheck: issues })], '方图提示词', '1:1'),
      item('batch-3', [entry('c.png')], '请只修改图中的文字', '1:1'),
    ];
    const [set] = agentSets([turn({ redraws: { 'batch-3': 'b.png' } })], feed, NOW);

    expect(
      set?.pieces.map(({ key, label, check, redrawOf }) => [key, label, check, redrawOf]),
    ).toEqual([
      ['a.png', '主海报', 'none', undefined],
      ['b.png', '方图', 'redrawn', undefined],
      ['c.png', '方图', 'none', 'b.png'],
    ]);
    expect(set?.pieces[1]?.issues).toEqual(['“新品上市”被写成了“新吕上市”']);
    expect(set?.finals.map((piece) => piece.key)).toEqual(['a.png', 'c.png']);
    expect(set?.keys).toEqual(['a.png', 'b.png', 'c.png']);
  });

  it('covers the failure card of a piece that could not be made, in the set it was planned for', () => {
    const failed: FeedItem = {
      ...item('pending-failed', [], '方图提示词', '1:1'),
      createdAt: '2026-11-17T08:00:30.000Z',
      error: '上游超时',
    };
    const elsewhere: FeedItem = {
      ...item('pending-other', [], '别的提示词', '1:1'),
      error: '失败',
    };
    const earlier = turn({
      id: 'turn-0',
      createdAt: '2026-11-17T07:00:00.000Z',
      batchIds: ['batch-0'],
      batchLabels: { 'batch-0': '主海报' },
    });
    const latest = turn({ batchIds: ['batch-1'], batchLabels: { 'batch-1': '主海报' }, failed: 1 });
    const feed = [
      item('batch-0', [entry('z.png')], '主海报提示词', '3:4'),
      FEED[0] as FeedItem,
      failed,
      elsewhere,
    ];

    const sets = agentSets([earlier, latest], feed, NOW);

    // The same plan was sent twice; the card belongs to the request that was running then.
    expect(sets.map((set) => [set.turnId, set.keys])).toEqual([
      ['turn-0', ['z.png']],
      ['turn-1', ['a.png', 'pending-failed#0']],
    ]);
    expect(sets[1]?.finals.map((piece) => piece.key)).toEqual(['a.png']);
  });

  it('makes no set of a request whose pieces all failed', () => {
    const failed: FeedItem = { ...item('pending-failed', [], '方图提示词', '1:1'), error: '失败' };

    expect(agentSets([turn({ batchIds: [], batchLabels: {}, failed: 2 })], [failed], NOW)).toEqual(
      [],
    );
  });
});

describe('a set whose pictures are changed after it was made, as on the generate page', () => {
  const SESSION = 'session-1';
  const WRONG = {
    status: 'issues' as const,
    segments: [{ text: '新品上市', found: '新吕上市', ok: false }],
  };
  const FIX_PROMPT = '请只修改图中的文字';
  const turns = (): readonly AgentTurn[] => getAgentConversations()[SESSION] ?? [];
  const wrongSquare = item('batch-2', [entry('b.png', { textCheck: WRONG })], '方图提示词', '1:1');

  beforeEach(() => {
    resetAgentConversationsForTests();
  });

  it('delivers a picture whose text was fixed in place of the wrong one', () => {
    addAgentTurn(SESSION, turn());

    recordAgentRedraw(SESSION, { batchId: 'batch-2', pictureId: 'b.png' }, 'batch-3');
    const [set] = agentSets(
      turns(),
      [FEED[0] as FeedItem, wrongSquare, item('batch-3', [entry('c.png')], FIX_PROMPT, '1:1')],
      NOW,
    );

    expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
      ['a.png', '主海报'],
      ['c.png', '方图'],
    ]);
    expect(set?.pieces.find((piece) => piece.key === 'b.png')?.check).toBe('redrawn');
  });

  it('delivers the newest fix when a picture, or a fix of it, is fixed again', () => {
    addAgentTurn(SESSION, turn());
    // Fixed twice from the wrong picture, the second fix still wrong too.
    recordAgentRedraw(SESSION, { batchId: 'batch-2', pictureId: 'b.png' }, 'fix-1');
    recordAgentRedraw(SESSION, { batchId: 'batch-2', pictureId: 'b.png' }, 'fix-2');
    const twice = [
      FEED[0] as FeedItem,
      wrongSquare,
      item('fix-1', [entry('c.png', { textCheck: WRONG })], FIX_PROMPT, '1:1'),
      item('fix-2', [entry('d.png', { textCheck: WRONG })], FIX_PROMPT, '1:1'),
    ];
    expect(agentSets(turns(), twice, NOW)[0]?.finals.map((piece) => piece.key)).toEqual([
      'a.png',
      'd.png',
    ]);

    // Then fixed from that second fix.
    recordAgentRedraw(SESSION, { batchId: 'fix-2', pictureId: 'd.png' }, 'fix-3');
    const [set] = agentSets(
      turns(),
      [...twice, item('fix-3', [entry('e.png')], FIX_PROMPT, '1:1')],
      NOW,
    );

    expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
      ['a.png', '主海报'],
      ['e.png', '方图'],
    ]);
    expect(set?.pieces.find((piece) => piece.key === 'e.png')?.redrawOf).toBe('d.png');
    // A fix that was fixed again is told as redrawn, not as still wrong.
    expect(set?.pieces.find((piece) => piece.key === 'd.png')?.check).toBe('redrawn');
    expect(set?.keys).toEqual(['a.png', 'b.png', 'c.png', 'd.png', 'e.png']);
  });

  it('keeps a piece made again from an edited prompt, under its name and in its place', () => {
    addAgentTurn(SESSION, turn());

    replaceAgentBatch(SESSION, FEED[0] as FeedItem, 'batch-9');
    // The old batch is deleted, and the new one is the newest on the board.
    const [set] = agentSets(
      turns(),
      [FEED[1] as FeedItem, item('batch-9', [entry('z.png')], '改过的主海报提示词', '3:4')],
      NOW,
    );

    expect(turns()[0]).toMatchObject({
      batchIds: ['batch-9', 'batch-2'],
      batchLabels: { 'batch-9': '主海报', 'batch-2': '方图' },
    });
    expect(set?.finals.map(({ key, label, aspect }) => [key, label, aspect])).toEqual([
      ['z.png', '主海报', '3:4'],
      ['b.png', '方图', '1:1'],
    ]);
    expect(set?.keys).toEqual(['z.png', 'b.png']);
  });

  it('keeps the name of a piece made again for a request kept from before pieces were named', () => {
    // Out of the plan's order, so only the prompt it was planned with names it.
    const old = turn({ batchIds: ['batch-2', 'batch-1'] });
    delete old.batchLabels;
    addAgentTurn(SESSION, old);

    replaceAgentBatch(SESSION, item('batch-1', [entry('a.png')], '主海报提示词', '3:4'), 'batch-9');
    const [set] = agentSets(
      turns(),
      [
        item('batch-2', [entry('b.png')], '方图提示词', '1:1'),
        item('batch-9', [entry('z.png')], '改过的主海报提示词', '3:4'),
      ],
      NOW,
    );

    expect(set?.pieces.map(({ key, label }) => [key, label])).toEqual([
      ['b.png', '方图'],
      ['z.png', '主海报'],
    ]);
  });

  it('keeps a fix made again as the fix of the same picture', () => {
    addAgentTurn(SESSION, turn({ redraws: { 'batch-3': 'b.png' } }));

    replaceAgentBatch(SESSION, item('batch-3', [entry('c.png')], FIX_PROMPT, '1:1'), 'batch-4');
    const [set] = agentSets(
      turns(),
      [FEED[0] as FeedItem, wrongSquare, item('batch-4', [entry('d.png')], FIX_PROMPT, '1:1')],
      NOW,
    );

    expect(turns()[0]?.redraws).toEqual({ 'batch-4': 'b.png' });
    expect(set?.finals.map((piece) => piece.key)).toEqual(['a.png', 'd.png']);
  });

  it('adds a piece that failed and was made on retry to its set, in the plan’s order', () => {
    addAgentTurn(
      SESSION,
      turn({
        plan: {
          skillLabel: '活动海报',
          steps: [
            { label: '主海报', settings: settings('主海报提示词', '3:4') },
            { label: '方图', settings: settings('方图提示词', '1:1') },
            { label: '竖版', settings: settings('竖版提示词', '9:16') },
          ],
        },
        started: 3,
        failed: 1,
        batchIds: ['batch-1', 'batch-3'],
        batchLabels: { 'batch-1': '主海报', 'batch-3': '竖版' },
      }),
    );
    const failed: FeedItem = {
      ...item('pending-failed', [], '方图提示词', '1:1'),
      createdAt: '2026-11-17T08:00:30.000Z',
      error: '上游超时',
    };

    replaceAgentBatch(SESSION, failed, 'batch-2');
    const [set] = agentSets(
      turns(),
      [
        FEED[0] as FeedItem,
        item('batch-3', [entry('c.png')], '竖版提示词', '9:16'),
        item('batch-2', [entry('b.png')], '方图提示词', '1:1'),
      ],
      NOW,
    );

    expect(turns()[0]).toMatchObject({
      batchIds: ['batch-1', 'batch-2', 'batch-3'],
      batchLabels: { 'batch-1': '主海报', 'batch-2': '方图', 'batch-3': '竖版' },
      failed: 0,
    });
    expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
      ['a.png', '主海报'],
      ['b.png', '方图'],
      ['c.png', '竖版'],
    ]);
  });

  it('puts a retried piece where the plan has it for a request kept from before pieces were named', () => {
    const steps = [
      { label: '主海报', settings: settings('主海报提示词', '3:4') },
      { label: '方图', settings: settings('方图提示词', '1:1') },
      { label: '竖版', settings: settings('竖版提示词', '9:16') },
    ];
    const old = turn({
      plan: { skillLabel: '活动海报', steps },
      started: 3,
      failed: 1,
      batchIds: ['batch-1', 'batch-3'],
    });
    delete old.batchLabels;
    addAgentTurn(SESSION, old);
    const failed: FeedItem = { ...item('pending-failed', [], '方图提示词', '1:1'), error: '超时' };

    replaceAgentBatch(SESSION, failed, 'batch-2');
    // The server rewrote the prompts, so nothing but the plan's order can name the pieces.
    const [set] = agentSets(
      turns(),
      [
        item('batch-1', [entry('a.png')], '主海报提示词（服务端改写过）', '3:4'),
        item('batch-3', [entry('c.png')], '竖版提示词（服务端改写过）', '9:16'),
        item('batch-2', [entry('b.png')], '方图提示词（服务端改写过）', '1:1'),
      ],
      NOW,
    );

    expect(turns()[0]).toMatchObject({
      batchIds: ['batch-1', 'batch-2', 'batch-3'],
      // Named from now on, so nothing depends on the plan's order any more.
      batchLabels: { 'batch-1': '主海报', 'batch-2': '方图', 'batch-3': '竖版' },
      failed: 0,
    });
    expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
      ['a.png', '主海报'],
      ['b.png', '方图'],
      ['c.png', '竖版'],
    ]);
  });

  it('counts a request whose pieces all failed as done once one is made on retry', () => {
    addAgentTurn(SESSION, turn({ status: 'failed', batchIds: [], batchLabels: {}, failed: 2 }));
    const failed: FeedItem = { ...item('pending-failed', [], '方图提示词', '1:1'), error: '失败' };

    replaceAgentBatch(SESSION, failed, 'batch-2');

    expect(turns()[0]).toMatchObject({
      status: 'done',
      batchIds: ['batch-2'],
      batchLabels: { 'batch-2': '方图' },
      failed: 1,
    });
  });

  it('leaves every request as it was when the batch is in none of their sets', () => {
    addAgentTurn(SESSION, turn());
    const before = getAgentConversations();

    replaceAgentBatch(SESSION, item('elsewhere', [entry('x.png')], '别的提示词', '1:1'), 'batch-9');
    replaceAgentBatch(
      SESSION,
      { ...item('pending-other', [], '别的提示词', '1:1'), error: '失败' },
      'batch-10',
    );
    recordAgentRedraw(SESSION, { batchId: 'elsewhere', pictureId: 'x.png' }, 'batch-11');
    replaceAgentBatch('other-session', FEED[0] as FeedItem, 'batch-12');

    expect(getAgentConversations()).toBe(before);
  });
});

describe('pieceCheck', () => {
  const quoted = '海报上写着“新品上市”';

  it('reads the verdict, or where the check stands without one', () => {
    const passed = { status: 'passed' as const, segments: [] };
    expect(pieceCheck(entry('a', { prompt: quoted, textCheck: passed }), false, NOW)).toBe(
      'passed',
    );
    expect(pieceCheck(entry('a', { prompt: quoted, analysisStatus: 'pending' }), false, NOW)).toBe(
      'checking',
    );
    expect(pieceCheck(entry('a', { prompt: quoted, analysisStatus: 'failed' }), false, NOW)).toBe(
      'unchecked',
    );
    // Nothing quoted means nothing to check; neither does a check that never came back.
    expect(pieceCheck(entry('a', { analysisStatus: 'pending' }), false, NOW)).toBe('none');
    const later = NOW + 10 * 60_000;
    expect(
      pieceCheck(entry('a', { prompt: quoted, analysisStatus: 'pending' }), false, later),
    ).toBe('none');
  });
});

describe('setFileName', () => {
  it('names a picture after its set and its place in it, in characters files can carry', () => {
    expect(setFileName({ title: '山柚观音 / 上新' }, 0, '主海报')).toBe(
      '山柚观音-上新-1-主海报.png',
    );
  });
});
