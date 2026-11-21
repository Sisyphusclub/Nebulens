import { useEffect, useRef, useState } from 'react';

import type { AgentChatAttachment } from '@/components/premium/agent-chat-input/types';
import {
  briefForSkill,
  findLandingSkill,
  missingSkillInput,
  skillInPrompt,
  withoutSkills,
} from '@/data/composerSkills';
import type { LandingSkill } from '@/data/landingSkills';
import { uploadReferenceImages } from '@/services/api/imagesApi';
import {
  fetchSkillForms,
  planFreely,
  planSkill,
  selectSkillForBrief,
} from '@/services/api/skillsApi';
import type {
  GenerationSettingsSnapshot,
  ImageModel,
  ImageQuality,
  ImageResolution,
} from '@/types/image';
import { normalizeAspectChoiceForResolution, supportsImageQuality } from '@/types/image';
import type { SkillForm, SkillPlan } from '@/types/skill';
import { resolveAspectChoice } from '@/utils/imageAspect';
import type { SkillRunRequest } from '@/utils/skillRun';

/** What the Agent is doing, for the page to show under the request. */
export type AgentProgress =
  | { kind: 'selected'; skillLabel: string | null; modelUnavailable: boolean; ms: number }
  | { kind: 'planned'; ms: number }
  | { kind: 'failed'; message: string };

interface UseSkillModeOptions {
  prompt: string;
  setPrompt: (prompt: string) => void;
}

interface UseComposerSkillsOptions extends UseSkillModeOptions {
  /** The page's current choices; every planned image is made with them. */
  model: ImageModel;
  resolution: ImageResolution;
  quality: ImageQuality;
  isShared: boolean;
  /**
   * Takes the plan, which the Agent canvas asks about first or starts at once. `points` is
   * what the Agent took from the request, when the server said.
   */
  onPlanned: (title: string, request: SkillRunRequest, points?: readonly string[]) => void;
  /** Each step of the planning, and why it failed when it did. */
  onAgentProgress: (progress: AgentProgress) => void;
}

function attachedFiles(attachments: readonly AgentChatAttachment[]): File[] {
  return attachments.flatMap((attachment) =>
    attachment.file === undefined ? [] : [attachment.file],
  );
}

function unavailable(skill: LandingSkill): string {
  return `技能「${skill.label}」暂时不可用，请稍后再试。`;
}

/**
 * Skill mode for a composer: the skill whose pill is in the prompt, its form and the choices
 * picked for it, and what it still lacks before it can be sent. The home page hands a skill
 * over to the Agent canvas with these; a page that plans skills itself uses useComposerSkills.
 */
export function useSkillMode({ prompt, setPrompt }: UseSkillModeOptions) {
  const activeSkill = skillInPrompt(prompt);
  const [skillForms, setSkillForms] = useState<SkillForm[] | null>(null);
  const [skillFormsError, setSkillFormsError] = useState<string | null>(null);
  const [skillChoices, setSkillChoices] = useState<Record<string, string>>({});
  /** The choices a request put back in the composer was sent with, kept for its skill. */
  const restoredChoices = useRef<{ skillId: string; choices: Record<string, string> } | null>(null);
  const activeSkillId = activeSkill?.id;
  const activeForm = skillForms?.find((form) => form.id === activeSkillId);

  // Forms load the first time a skill is picked.
  useEffect(() => {
    if (activeSkillId === undefined || skillForms !== null) return;
    let cancelled = false;
    fetchSkillForms()
      .then((forms) => {
        if (!cancelled) setSkillForms(forms);
      })
      .catch((err: unknown) => {
        if (!cancelled) setSkillFormsError(err instanceof Error ? err.message : '技能加载失败。');
      });
    return () => {
      cancelled = true;
    };
  }, [activeSkillId, skillForms]);
  // Each skill starts from its default choices; one put back with a request (see restore)
  // starts from the choices it was sent with.
  useEffect(() => {
    const restored = restoredChoices.current;
    restoredChoices.current = null;
    setSkillChoices(
      restored !== null && restored.skillId === activeSkillId ? restored.choices : {},
    );
  }, [activeSkillId]);

  /** Puts the skill's pill in front of whatever is typed, like picking it from the + menu. */
  const selectSkill = (skill: LandingSkill): void => {
    setPrompt(`/${skill.label} ${withoutSkills(prompt)}`);
  };
  /**
   * Puts a request back in the composer: `text` with its skill's pill, and `choices` on that
   * skill again once the pill makes it active. It reads nothing from the render it came from,
   * so it can be called once that render is gone, such as after a run that failed.
   */
  const restore = (text: string, choices: Record<string, string>): void => {
    const skill = skillInPrompt(text);
    restoredChoices.current = skill === undefined ? null : { skillId: skill.id, choices };
    // Set with the text, so the first render of the skill card already shows these choices
    // instead of flashing the defaults until the effect above applies them.
    if (skill !== undefined) setSkillChoices(choices);
    setPrompt(text);
  };
  const exitSkill = (): void => setPrompt(withoutSkills(prompt));
  const setSkillChoice = (fieldId: string, value: string): void =>
    setSkillChoices((current) => ({ ...current, [fieldId]: value }));

  /** Every skill's form, fetched the first time a run needs one and kept from then on. */
  const loadForms = async (): Promise<SkillForm[]> => {
    if (skillForms !== null) return skillForms;
    const forms = await fetchSkillForms();
    setSkillForms(forms);
    return forms;
  };

  /**
   * What the skill still lacks before it is sent, read from the form the pill loaded, or null
   * when it has it all. Until the forms are in, that cannot be told, and it says so.
   */
  const missingForSkill = (
    skill: LandingSkill,
    brief: string,
    attachments: readonly AgentChatAttachment[],
  ): string | null => {
    if (skillForms === null) return skillFormsError ?? '技能还在加载，请稍后再试。';
    const form = skillForms.find((candidate) => candidate.id === skill.id);
    if (form === undefined) return unavailable(skill);
    return missingSkillInput(form, brief, attachedFiles(attachments).length > 0);
  };

  return {
    activeSkill,
    activeForm,
    skillFormsError,
    skillChoices,
    setSkillChoice,
    selectSkill,
    exitSkill,
    restore,
    loadForms,
    missingForSkill,
  };
}

/**
 * Skill mode and Agent mode for a composer that plans: on top of useSkillMode, planning a
 * skill's images on the server before they are generated one by one. The page asks a
 * signed-out visitor to sign in before it runs anything; nothing here checks again.
 */
export function useComposerSkills({
  prompt,
  setPrompt,
  model,
  resolution,
  quality,
  isShared,
  onPlanned,
  onAgentProgress,
}: UseComposerSkillsOptions) {
  const skillMode = useSkillMode({ prompt, setPrompt });
  const { skillChoices, loadForms } = skillMode;
  const [planning, setPlanning] = useState(false);
  const fail = (message: string): void => onAgentProgress({ kind: 'failed', message });

  /** Makes each planned image with the page's current choices, one by one. */
  const startPlan = async (
    plan: SkillPlan,
    runLabel: string,
    referenceFiles: readonly File[],
    referenceIds: readonly string[],
  ): Promise<void> => {
    const steps = await Promise.all(
      plan.outputs.map(async (output) => {
        const settings: GenerationSettingsSnapshot = {
          prompt: output.prompt,
          model,
          count: 1,
          aspectRatio: await resolveAspectChoice(
            normalizeAspectChoiceForResolution(output.aspect, resolution),
            referenceFiles,
          ),
          resolution,
          ...(supportsImageQuality(model) ? { quality } : {}),
          isPublic: false,
          isShared,
          referenceIds: [...referenceIds],
        };
        return { label: output.label, settings };
      }),
    );
    onPlanned(plan.title, { skillLabel: runLabel, steps }, plan.points);
  };

  /** Uploads the skill's images once, has the server plan a prompt per output, and starts it. */
  const planAndStart = async (
    skill: LandingSkill,
    form: SkillForm,
    brief: string,
    referenceFiles: readonly File[],
    choices: Record<string, string>,
  ): Promise<void> => {
    const referenceIds = (await uploadReferenceImages([...referenceFiles])).map(
      (upload) => upload.id,
    );
    const startedAt = Date.now();
    const plan = await planSkill(form.id, {
      brief,
      values: choices,
      hasReference: referenceFiles.length > 0,
    });
    onAgentProgress({ kind: 'planned', ms: Date.now() - startedAt });
    await startPlan(plan, skill.label, referenceFiles, referenceIds);
  };

  /** No skill fits: the text model plans the images, then they are made like a skill's. */
  const planFreelyAndStart = async (
    brief: string,
    referenceFiles: readonly File[],
  ): Promise<void> => {
    // Planning comes first, so a missing text model is reported before anything is uploaded.
    const startedAt = Date.now();
    const plan = await planFreely(brief, referenceFiles.length > 0);
    onAgentProgress({ kind: 'planned', ms: Date.now() - startedAt });
    const referenceIds = (await uploadReferenceImages([...referenceFiles])).map(
      (upload) => upload.id,
    );
    await startPlan(plan, plan.title, referenceFiles, referenceIds);
  };

  /**
   * Skill mode: runs the skill in the pill with the brief typed after it, and with the choices
   * picked in the composer, unless the skill was picked elsewhere with its own. The skill's
   * form is read when it is needed, so a run never waits on the pill having loaded it.
   * Resolves to true once the plan came back and was started; to false when it could not be,
   * after the failure is reported.
   */
  const runSkill = async (
    skill: LandingSkill,
    brief: string,
    attachments: readonly AgentChatAttachment[],
    choices: Record<string, string> = skillChoices,
  ): Promise<boolean> => {
    // A skill is written for one image, its own; the rest stay out of it.
    const referenceFiles = attachedFiles(attachments).slice(0, 1);
    setPlanning(true);
    try {
      const forms = await loadForms();
      const form = forms.find((candidate) => candidate.id === skill.id);
      if (form === undefined) {
        fail(unavailable(skill));
        return false;
      }
      const missing = missingSkillInput(form, brief, referenceFiles.length > 0);
      if (missing !== null) {
        fail(missing);
        return false;
      }
      await planAndStart(skill, form, brief, referenceFiles, choices);
      return true;
    } catch (err) {
      fail(err instanceof Error ? err.message : '技能启动失败，请稍后重试。');
      return false;
    } finally {
      setPlanning(false);
    }
  };

  /**
   * Agent mode: the server picks the skill that fits the request, which runs with its default
   * choices; when none fits, the text model plans the images itself. A failure, such as no
   * text model, is told plainly instead of quietly making something else.
   */
  const runAgent = async (
    brief: string,
    attachments: readonly AgentChatAttachment[],
  ): Promise<void> => {
    // Every picture picked for the request goes with it as a reference.
    const referenceFiles = attachedFiles(attachments);
    setPlanning(true);
    try {
      const startedAt = Date.now();
      const { skillId, modelUnavailable } = await selectSkillForBrief(
        brief,
        referenceFiles.length > 0,
      );
      const skill = skillId === null ? undefined : findLandingSkill(skillId);
      const forms = skill === undefined ? null : await loadForms();
      const form = skill === undefined ? undefined : forms?.find((item) => item.id === skill.id);
      const chosen = skill !== undefined && form !== undefined ? skill : undefined;
      onAgentProgress({
        kind: 'selected',
        skillLabel: chosen?.label ?? null,
        modelUnavailable,
        ms: Date.now() - startedAt,
      });
      if (chosen !== undefined && form !== undefined) {
        await planAndStart(chosen, form, briefForSkill(brief, chosen), referenceFiles, {});
        return;
      }
      await planFreelyAndStart(brief, referenceFiles);
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Agent 暂时无法开始，请稍后重试。');
    } finally {
      setPlanning(false);
    }
  };

  return {
    ...skillMode,
    planning,
    runSkill,
    runAgent,
  };
}
