import type { GenerationSettingsSnapshot } from '@/types/image';
import { isRecord } from '@/utils/narrowing';

export interface SkillRunStep {
  /** The output's name, e.g. "主图", used in notices. */
  label: string;
  settings: GenerationSettingsSnapshot;
}

/** A planned set of pictures, kept with the Agent request it answers. */
export interface SkillRunRequest {
  skillLabel: string;
  steps: SkillRunStep[];
}

/** Reads a plan kept in this browser or on the server; anything malformed is null. */
export function readSkillRun(value: unknown): SkillRunRequest | null {
  if (!isRecord(value)) return null;
  const { skillLabel, steps } = value;
  if (typeof skillLabel !== 'string' || !Array.isArray(steps) || steps.length === 0) return null;
  const valid = steps.every(
    (step) =>
      isRecord(step) &&
      typeof step.label === 'string' &&
      isRecord(step.settings) &&
      typeof step.settings.prompt === 'string',
  );
  return valid ? { skillLabel, steps: steps as SkillRunStep[] } : null;
}
