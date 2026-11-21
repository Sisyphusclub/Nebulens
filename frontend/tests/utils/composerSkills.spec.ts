import { describe, expect, it } from 'vitest';

import { briefForSkill, findLandingSkill, missingSkillInput } from '@/data/composerSkills';
import type { SkillForm } from '@/types/skill';

const poster = findLandingSkill('poster')!;
const ecommerce = findLandingSkill('ecommerce')!;

/** A skill that works from a picture of the product and must be told what the product is. */
function productForm(form: Partial<SkillForm> = {}): SkillForm {
  return {
    id: 'background',
    label: '商品换背景',
    description: '上传商品图，商品原样不动，一次出三种构图的新背景',
    reference: 'required',
    fields: [{ id: 'product', label: '商品名称', kind: 'text', required: true, maxLength: 30 }],
    outputs: [{ id: 'front', label: '原角度' }],
    ...form,
  };
}

describe('missingSkillInput', () => {
  it('asks for the picture a skill works from first, by the name the skill gives it', () => {
    expect(missingSkillInput(productForm({ referenceLabel: '商品图' }), '山川绿茶', false)).toBe(
      '请先上传商品图。',
    );
    expect(missingSkillInput(productForm({ referenceLabel: '商品图' }), '', false)).toBe(
      '请先上传商品图。',
    );
  });

  it('calls the picture a reference when the skill gives it no name', () => {
    expect(missingSkillInput(productForm(), '山川绿茶', false)).toBe('请先上传参考图。');
  });

  it('asks for what the skill must be told once it has its picture', () => {
    expect(missingSkillInput(productForm({ referenceLabel: '商品图' }), '', true)).toBe(
      '请在描述里写上商品名称。',
    );
  });

  it('never holds a skill back for an option, which always has a choice picked', () => {
    const styleOnly = productForm({
      reference: 'none',
      fields: [
        {
          id: 'style',
          label: '风格',
          kind: 'choice',
          required: true,
          options: ['简约白底', '节日促销'],
          defaultValue: '简约白底',
        },
      ],
    });
    expect(missingSkillInput(styleOnly, '', false)).toBeNull();
  });

  it('lets a skill go once it has what it needs, a picture-only one with no words', () => {
    expect(missingSkillInput(productForm({ referenceLabel: '商品图' }), '山川绿茶', true)).toBe(
      null,
    );
    const restyle = productForm({
      fields: [{ id: 'extra', label: '补充要求', kind: 'text', maxLength: 40 }],
    });
    expect(missingSkillInput(restyle, '', true)).toBeNull();
    expect(missingSkillInput(productForm({ reference: 'optional' }), '山川绿茶', false)).toBeNull();
  });
});

describe('briefForSkill', () => {
  it('drops the opening that only names the kind of set, as a skill pill would', () => {
    expect(briefForSkill('做一套活动海报：周年庆典，全场第二件半价', poster)).toBe(
      '周年庆典，全场第二件半价',
    );
    expect(briefForSkill('帮我设计一套电商主图，山川绿茶，高山云雾', ecommerce)).toBe(
      '山川绿茶，高山云雾',
    );
    expect(briefForSkill('活动海报：周年庆典', poster)).toBe('周年庆典');
  });

  it('keeps a request whose opening is already the content', () => {
    expect(briefForSkill('给山川绿茶做一套淘宝主图', ecommerce)).toBe('给山川绿茶做一套淘宝主图');
    expect(briefForSkill('周年庆典的活动海报，全场第二件半价', poster)).toBe(
      '周年庆典的活动海报，全场第二件半价',
    );
  });

  it('leaves nothing when the request only names the set, so the skill asks for its subject', () => {
    expect(briefForSkill('做一套活动海报', poster)).toBe('');
  });
});
