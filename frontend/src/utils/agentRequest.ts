import {
  IMAGE_MODELS,
  type ImageModel,
  type ImageQuality,
  type ImageResolution,
  isImageQuality,
  isImageResolution,
} from '@/types/image';
import { isRecord } from '@/utils/narrowing';

/** The picture settings a request was written with, so the canvas plans and prices with them. */
export interface AgentRequestSettings {
  model: ImageModel;
  resolution: ImageResolution;
  quality: ImageQuality;
}

/** A skill picked on another page, with the options picked for it, such as its style. */
export interface AgentRequestSkill {
  id: string;
  choices: Record<string, string>;
}

/** A request typed elsewhere, such as the home composer in Agent mode, for the Agent canvas. */
export interface AgentRequest {
  brief: string;
  files: File[];
  settings?: AgentRequestSettings;
  /** Given, the canvas plans the request with this skill instead of picking one itself. */
  skill?: AgentRequestSkill;
}

/** The navigation state that opens the Agent canvas on a request. */
export function agentRequestState(
  brief: string,
  files: readonly File[],
  settings?: AgentRequestSettings,
  skill?: AgentRequestSkill,
): { agentRequest: AgentRequest } {
  return {
    agentRequest: {
      brief,
      files: [...files],
      ...(settings === undefined ? {} : { settings }),
      ...(skill === undefined ? {} : { skill }),
    },
  };
}

/**
 * Reads a request from navigation state; anything malformed is ignored. A request needs words,
 * unless a skill comes with it: some skills, such as 风格重绘, need only a picture.
 */
export function readAgentRequest(state: unknown): AgentRequest | null {
  if (!isRecord(state) || !isRecord(state.agentRequest)) return null;
  const { brief, files, settings, skill } = state.agentRequest;
  const picked = readSkill(skill);
  if (typeof brief !== 'string' || (brief.trim() === '' && picked === null)) return null;
  const carried = readSettings(settings);
  return {
    brief,
    files: Array.isArray(files) ? files.filter((file): file is File => file instanceof File) : [],
    ...(carried === null ? {} : { settings: carried }),
    ...(picked === null ? {} : { skill: picked }),
  };
}

/** A skill needs its id; of its options only those with words are kept. */
function readSkill(value: unknown): AgentRequestSkill | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '') return null;
  const choices = isRecord(value.choices)
    ? Object.fromEntries(
        Object.entries(value.choices).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    : {};
  return { id: value.id, choices };
}

/** Settings are taken whole or not at all; anything unknown leaves the canvas's own. */
function readSettings(value: unknown): AgentRequestSettings | null {
  if (!isRecord(value)) return null;
  const model = IMAGE_MODELS.find((candidate) => candidate === value.model);
  const { resolution, quality } = value;
  if (model === undefined || typeof resolution !== 'string' || typeof quality !== 'string') {
    return null;
  }
  if (!isImageResolution(resolution) || !isImageQuality(quality)) return null;
  return { model, resolution, quality };
}
