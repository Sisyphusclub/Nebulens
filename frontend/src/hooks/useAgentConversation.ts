import { useMemo, useSyncExternalStore } from 'react';

import { createExternalStore } from '@/lib/externalStore';
import type { FeedItem } from '@/utils/generationFeed';
import { isRecord } from '@/utils/narrowing';
import { readSkillRun, type SkillRunRequest } from '@/utils/skillRun';

export const AGENT_CONVERSATIONS_STORAGE_KEY = 'nebulens.agent-conversations.v1';

/**
 * Where a request to the Agent stands. Planning and running live in the page, so a turn
 * found in either state after a reload was cut off and reads as interrupted.
 */
export type AgentTurnStatus =
  | 'planning'
  | 'awaiting'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

const STATUSES: readonly AgentTurnStatus[] = [
  'planning',
  'awaiting',
  'running',
  'done',
  'failed',
  'cancelled',
  'interrupted',
];

/** A picture from the board sent with a request as a reference. */
export interface AgentReference {
  id: string;
  imageUrl: string;
}

/** One request to the Agent and what came of it. */
export interface AgentTurn {
  id: string;
  createdAt: string;
  /** What was typed, the skill's "/name" included when there was one. */
  brief: string;
  references: AgentReference[];
  status: AgentTurnStatus;
  /** A skill typed with the request; the Agent then only plans it. */
  requestedSkill?: string;
  /** How long it took to read the request and pick a way to make it. */
  thinkingMs?: number;
  /** The skill it picked; null when none fitted and it planned the pictures itself. */
  chosenSkill?: string | null;
  /** The text model could not be asked, so no skill was weighed before planning freely. */
  selectionFailed?: boolean;
  planningMs?: number;
  /** What the Agent took from the request, one short line each. */
  points?: string[];
  planTitle?: string;
  plan?: SkillRunRequest;
  /** How many pictures the plan had when it came back, before any were dropped from it. */
  plannedCount?: number;
  /** How many of the plan's pictures have been started, and how many of them failed. */
  started: number;
  failed: number;
  /** The batches the plan made, in order. */
  batchIds: string[];
  /** Which planned picture each batch is, by the plan's label, so the board can name it. */
  batchLabels?: Record<string, string>;
  /** Batches made to fix wrong text, each with the id of the picture it redraws. */
  redraws?: Record<string, string>;
  /** What happened along the way, such as a picture redrawn for wrong text. */
  notes: string[];
  error?: string;
  /**
   * The account that sent it. Conversations sit in storage every account on the device
   * shares, so the sidebar lists only the signed-in account's.
   */
  userId?: string;
}

export type Conversations = Readonly<Record<string, readonly AgentTurn[]>>;

const isString = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isDuration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isStringMap = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every(isString);

/** Reads a request from storage or from the server; anything malformed is null. */
export function parseAgentTurn(value: unknown): AgentTurn | null {
  if (!isRecord(value)) return null;
  const status = STATUSES.find((candidate) => candidate === value.status);
  const references = Array.isArray(value.references)
    ? value.references.filter(
        (reference): reference is AgentReference =>
          isRecord(reference) && isString(reference.id) && isString(reference.imageUrl),
      )
    : [];
  if (
    !isString(value.id) ||
    !isString(value.createdAt) ||
    !isString(value.brief) ||
    status === undefined ||
    !Array.isArray(value.batchIds) ||
    !value.batchIds.every(isString)
  ) {
    return null;
  }
  const plan = readSkillRun(value.plan);
  return {
    id: value.id,
    createdAt: value.createdAt,
    brief: value.brief,
    references: references.map(({ id, imageUrl }) => ({ id, imageUrl })),
    status: status === 'planning' || status === 'running' ? 'interrupted' : status,
    ...(isString(value.requestedSkill) ? { requestedSkill: value.requestedSkill } : {}),
    ...(isDuration(value.thinkingMs) ? { thinkingMs: value.thinkingMs } : {}),
    ...(isString(value.chosenSkill) || value.chosenSkill === null
      ? { chosenSkill: value.chosenSkill }
      : {}),
    ...(value.selectionFailed === true ? { selectionFailed: true } : {}),
    ...(isDuration(value.planningMs) ? { planningMs: value.planningMs } : {}),
    ...(Array.isArray(value.points) && value.points.every(isString)
      ? { points: [...value.points] }
      : {}),
    ...(isString(value.planTitle) ? { planTitle: value.planTitle } : {}),
    ...(plan === null ? {} : { plan }),
    ...(isCount(value.plannedCount) ? { plannedCount: value.plannedCount } : {}),
    started: isCount(value.started) ? value.started : 0,
    failed: isCount(value.failed) ? value.failed : 0,
    batchIds: [...value.batchIds],
    ...(isStringMap(value.batchLabels) ? { batchLabels: { ...value.batchLabels } } : {}),
    ...(isStringMap(value.redraws) ? { redraws: { ...value.redraws } } : {}),
    notes: Array.isArray(value.notes) ? value.notes.filter(isString) : [],
    ...(isString(value.error) ? { error: value.error } : {}),
    ...(isString(value.userId) ? { userId: value.userId } : {}),
  };
}

function readConversations(): Conversations {
  if (typeof window === 'undefined') return {};
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(AGENT_CONVERSATIONS_STORAGE_KEY) ?? '{}',
    );
    if (!isRecord(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([sessionId, turns]) => {
        if (!Array.isArray(turns)) return [];
        const valid = turns.map(parseAgentTurn).filter((turn): turn is AgentTurn => turn !== null);
        return valid.length > 0 ? [[sessionId, valid]] : [];
      }),
    );
  } catch {
    return {};
  }
}

const store = createExternalStore<Conversations>(readConversations());

function persist(next: Conversations): void {
  try {
    window.localStorage.setItem(AGENT_CONVERSATIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The conversation still works for this tab without storage.
  }
}

type ConversationWriteListener = (next: Conversations, previous: Conversations) => void;
const writeListeners = new Set<ConversationWriteListener>();

/**
 * Reports each change this page makes to a conversation, with all of them as they were
 * before. A change read from another tab, or applied from the server, is not one of them.
 */
export function onAgentConversationsWritten(listener: ConversationWriteListener): () => void {
  writeListeners.add(listener);
  return () => writeListeners.delete(listener);
}

export function getAgentConversations(): Conversations {
  return store.getSnapshot();
}

function save(next: Conversations): void {
  const previous = store.getSnapshot();
  store.set(next);
  persist(next);
  writeListeners.forEach((listener) => listener(next, previous));
}

/**
 * Applies a conversation as the server holds it, or drops it when its project is gone. It
 * is kept in this browser but not reported as a change.
 */
export function replaceAgentConversation(
  sessionId: string,
  turns: readonly AgentTurn[] | null,
): void {
  const next = { ...store.getSnapshot() };
  if (turns === null || turns.length === 0) delete next[sessionId];
  else next[sessionId] = turns;
  store.set(next);
  persist(next);
}

export function addAgentTurn(sessionId: string, turn: AgentTurn): void {
  const current = store.getSnapshot();
  save({ ...current, [sessionId]: [...(current[sessionId] ?? []), turn] });
}

/** Changes one turn; a function receives the turn as it is now, so counts never go stale. */
export function updateAgentTurn(
  sessionId: string,
  turnId: string,
  patch: Partial<AgentTurn> | ((turn: AgentTurn) => Partial<AgentTurn>),
): void {
  const current = store.getSnapshot();
  const turns = current[sessionId];
  if (turns === undefined || !turns.some((turn) => turn.id === turnId)) return;
  save({
    ...current,
    [sessionId]: turns.map((turn) =>
      turn.id === turnId
        ? { ...turn, ...(typeof patch === 'function' ? patch(turn) : patch) }
        : turn,
    ),
  });
}

const NO_TURNS: readonly AgentTurn[] = [];

/**
 * The request a piece that could not be made belongs to. It leaves a failure card but no
 * batch with its request, so the card is matched by its prompt to the plan that asked for it:
 * of the requests with such a piece, the latest one sent before it.
 */
export function failedPieceOwner(
  turns: readonly AgentTurn[],
  card: Pick<FeedItem, 'createdAt' | 'settings'>,
): AgentTurn | undefined {
  const planned = turns.filter((turn) =>
    turn.plan?.steps.some((step) => step.settings.prompt === card.settings.prompt),
  );
  const sentBefore = planned.filter((turn) => turn.createdAt.localeCompare(card.createdAt) <= 0);
  return sentBefore.at(-1) ?? planned[0];
}

/** The request whose set holds a batch: it made the batch, or the batch redraws its picture. */
function holderOf(turns: readonly AgentTurn[], batchId: string): AgentTurn | undefined {
  return turns.find(
    (turn) => turn.batchIds.includes(batchId) || turn.redraws?.[batchId] !== undefined,
  );
}

/**
 * Records a picture redrawn to fix its text, on the canvas or on the generate page: the redraw
 * joins the set that holds the picture, as its corrected version. A picture of no set is left
 * alone.
 */
export function recordAgentRedraw(
  sessionId: string,
  picture: { batchId: string; pictureId: string },
  redrawBatchId: string,
): void {
  const holder = holderOf(store.getSnapshot()[sessionId] ?? NO_TURNS, picture.batchId);
  if (holder === undefined) return;
  updateAgentTurn(sessionId, holder.id, (turn) => ({
    redraws: { ...turn.redraws, [redrawBatchId]: picture.pictureId },
  }));
}

/** The record with one key renamed, the others kept in their order. */
function renameKey(
  record: Readonly<Record<string, string>>,
  from: string,
  to: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key === from ? to : key, value]),
  );
}

/** A batch made again under a new id takes the old one's place, name and redraw in the set. */
function takePlace(turn: AgentTurn, previous: FeedItem, batchId: string): Partial<AgentTurn> {
  // Requests kept from before batches were named knew their pieces by the prompt, which an
  // edit changes, so the new batch is given the name outright.
  const label = turn.batchIds.includes(previous.id)
    ? (turn.batchLabels?.[previous.id] ??
      turn.plan?.steps.find((step) => step.settings.prompt === previous.settings.prompt)?.label)
    : undefined;
  return {
    batchIds: turn.batchIds.map((id) => (id === previous.id ? batchId : id)),
    ...(label === undefined
      ? {}
      : {
          batchLabels: {
            ...renameKey(turn.batchLabels ?? {}, previous.id, batchId),
            [batchId]: label,
          },
        }),
    ...(turn.redraws === undefined
      ? {}
      : { redraws: renameKey(turn.redraws, previous.id, batchId) }),
  };
}

/**
 * A piece that had failed, made at last: it joins the set under its name, in the plan's order,
 * and a request whose pieces had all failed is done, as it would have been had it come out.
 */
function joinFailedPiece(turn: AgentTurn, card: FeedItem, batchId: string): Partial<AgentTurn> {
  const steps = turn.plan?.steps ?? [];
  const labels = turn.batchLabels ?? {};
  const named = new Set(Object.values(labels));
  const samePrompt = steps.filter((step) => step.settings.prompt === card.settings.prompt);
  // The same prompt planned twice: the piece not made yet is the one that failed.
  const step = samePrompt.find((candidate) => !named.has(candidate.label)) ?? samePrompt[0];
  const counts = {
    failed: Math.max(0, turn.failed - 1),
    ...(turn.status === 'failed' ? { status: 'done' as const } : {}),
  };
  if (step === undefined) return { batchIds: [...turn.batchIds, batchId], ...counts };
  const at = steps.indexOf(step);
  const placedAt = (index: number): string[] => [
    ...turn.batchIds.slice(0, index),
    batchId,
    ...turn.batchIds.slice(index),
  ];
  // Requests kept from before batches were named made their pieces in the plan's order. When
  // this was the only piece missing, each made one is the step in its place, so all are named.
  if (turn.batchIds.length === steps.length - 1 && turn.batchIds.every((id) => !labels[id])) {
    const batchIds = placedAt(at);
    return {
      batchIds,
      batchLabels: Object.fromEntries(
        batchIds.map((id, index) => [id, steps[index]?.label ?? step.label]),
      ),
      ...counts,
    };
  }
  const rank = (label: string): number => steps.findIndex((candidate) => candidate.label === label);
  const after = turn.batchIds.findIndex((id) => {
    const label = labels[id];
    return label !== undefined && rank(label) > at;
  });
  return {
    batchIds: after === -1 ? [...turn.batchIds, batchId] : placedAt(after),
    batchLabels: { ...labels, [batchId]: step.label },
    ...counts,
  };
}

/**
 * Keeps a set whole when one of its batches is made again under a new id, by editing its
 * prompt or retrying it, here or on the generate page: the new batch takes the old one's place
 * in the set. A failure card made at last joins the set its piece was planned for. A batch of
 * no set is left alone.
 */
export function replaceAgentBatch(sessionId: string, previous: FeedItem, batchId: string): void {
  const turns = store.getSnapshot()[sessionId] ?? NO_TURNS;
  const holder = holderOf(turns, previous.id);
  if (holder !== undefined) {
    updateAgentTurn(sessionId, holder.id, (turn) => takePlace(turn, previous, batchId));
    return;
  }
  const owner = previous.error === undefined ? undefined : failedPieceOwner(turns, previous);
  if (owner !== undefined) {
    updateAgentTurn(sessionId, owner.id, (turn) => joinFailedPiece(turn, previous, batchId));
  }
}

/** The conversation with the Agent in one session, oldest request first. */
export function useAgentConversation(sessionId: string | null): readonly AgentTurn[] {
  const conversations = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return sessionId === null ? NO_TURNS : (conversations[sessionId] ?? NO_TURNS);
}

/** The sessions that hold a conversation with the Agent, which open on the canvas. */
export function useAgentSessionIds(): ReadonlySet<string> {
  const conversations = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return useMemo(() => new Set(Object.keys(conversations)), [conversations]);
}

/**
 * The sessions holding a request this account sent, so a conversation is listed before it
 * makes a picture. Requests kept from before turns named their sender belong to no one.
 */
export function useAgentSessionIdsOf(userId: string | null): ReadonlySet<string> {
  const conversations = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return useMemo(
    () =>
      new Set(
        userId === null
          ? []
          : Object.entries(conversations)
              .filter(([, turns]) => turns.some((turn) => turn.userId === userId))
              .map(([sessionId]) => sessionId),
      ),
    [conversations, userId],
  );
}

export function resetAgentConversationsForTests(): void {
  save({});
  window.localStorage.removeItem(AGENT_CONVERSATIONS_STORAGE_KEY);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === AGENT_CONVERSATIONS_STORAGE_KEY) store.set(readConversations());
  });
}
