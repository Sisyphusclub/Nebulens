import { Bot, Image as ImageIcon, type LucideIcon } from 'lucide-react';
import { createElement } from 'react';

import type {
  AgentChatLibrarySkill,
  AgentChatMode,
  AgentChatSkill,
} from '@/components/premium/agent-chat-input/types';
import { LANDING_SKILLS, type LandingSkill } from '@/data/landingSkills';
import type { SkillForm } from '@/types/skill';

/** A decorative icon; the label next to it names the thing. */
function icon(Icon: LucideIcon) {
  return createElement(Icon, { 'aria-hidden': true });
}

/** Skills offered in the composer's + menu and after typing "/". */
export const COMPOSER_SKILLS: AgentChatSkill[] = LANDING_SKILLS.map((skill) => ({
  id: skill.id,
  label: skill.label,
  description: skill.tagline,
  icon: icon(skill.icon),
}));

/** Every skill as the composer's skill library lists it, with its example image. */
export const LIBRARY_SKILLS: AgentChatLibrarySkill[] = LANDING_SKILLS.map((skill) => ({
  id: skill.id,
  label: skill.label,
  description: skill.description,
  icon: icon(skill.icon),
  image: skill.image,
}));

export type ComposerModeId = 'agent' | 'image';

/** The home composer's modes: the Agent plans a whole set, image mode makes single pictures. Only
 * what ships is listed; the product makes no video, so nothing hints that it does. */
export const COMPOSER_MODES: AgentChatMode[] = [
  { id: 'agent', label: 'Agent 模式', icon: icon(Bot) },
  { id: 'image', label: '图片生成', icon: icon(ImageIcon) },
];

export const AGENT_PLACEHOLDER = '说说要做什么物料，Agent 规划好画面，一次出一整套…';

/** Agent mode examples say which kind of set they want, the way people ask for one. */
export const AGENT_PROMPT_EXAMPLES: readonly string[] = LANDING_SKILLS.filter(
  (skill) => skill.everyday && !['restyle', 'background'].includes(skill.id),
)
  .slice(0, 6)
  .map((skill) => `做一套${skill.label}：${skill.briefExample}`);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The part of an Agent mode request the picked skill reads. An opening that only names the
 * kind of set, as in "做一套活动海报：周年庆典", is dropped, the way a skill pill is never part
 * of the brief; without a chat model the first phrase would otherwise become the headline.
 */
export function briefForSkill(brief: string, skill: LandingSkill): string {
  const opening = new RegExp(
    `^(?:请|帮我|给我)?(?:做|设计|生成|出|来|画)?一?[套组张份个版]?${escapeRegExp(skill.label)}[：:，,。、；;]?`,
    'u',
  );
  return brief.trim().replace(opening, '').trim();
}

/**
 * What a skill still lacks before it can be planned, said to the person, or null when it has
 * it all: first the picture it works from, if it needs one, then what it must be told. Choices
 * always have one picked, so they never hold it back. The home page checks this before handing
 * a skill over, and the canvas again before planning it, so the two never disagree.
 */
export function missingSkillInput(
  form: SkillForm,
  brief: string,
  hasReference: boolean,
): string | null {
  if (form.reference === 'required' && !hasReference) {
    return `请先上传${form.referenceLabel ?? '参考图'}。`;
  }
  const required = form.fields.find((field) => field.required && field.kind !== 'choice');
  if (required !== undefined && brief.trim() === '') return `请在描述里写上${required.label}。`;
  return null;
}

export function findLandingSkill(id: string): LandingSkill | undefined {
  return LANDING_SKILLS.find((skill) => skill.id === id);
}

/** The skill whose "/name" pill is in the composer; while there is one, it is in skill mode. */
export function skillInPrompt(prompt: string): LandingSkill | undefined {
  return LANDING_SKILLS.find((skill) => prompt.includes(`/${skill.label}`));
}

/** The composer text without skill pills: in skill mode, the brief the server reads. */
export function withoutSkills(prompt: string): string {
  return LANDING_SKILLS.reduce((text, skill) => text.replaceAll(`/${skill.label}`, ''), prompt)
    .replace(/\s+/gu, ' ')
    .trim();
}
