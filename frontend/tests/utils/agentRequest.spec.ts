import { describe, expect, it } from 'vitest';

import {
  type AgentRequestSettings,
  agentRequestState,
  readAgentRequest,
} from '@/utils/agentRequest';

describe('a request handed to the Agent canvas from another page', () => {
  it('carries the brief, the pictures and the settings it was written with', () => {
    const file = new File(['reference'], 'reference.png', { type: 'image/png' });
    const settings: AgentRequestSettings = {
      model: 'gpt-image-2.5-sunburst',
      resolution: '2k',
      quality: 'high',
    };

    expect(readAgentRequest(agentRequestState('晨雾里的灯塔', [file], settings))).toEqual({
      brief: '晨雾里的灯塔',
      files: [file],
      settings,
    });
  });

  it('leaves the settings out when none were sent', () => {
    expect(readAgentRequest(agentRequestState('晨雾里的灯塔', []))).toEqual({
      brief: '晨雾里的灯塔',
      files: [],
    });
  });

  it('drops settings it does not know, and keeps the request', () => {
    const withSettings = (settings: unknown) => ({
      agentRequest: { brief: '晨雾', files: [], settings },
    });

    for (const settings of [
      { model: 'dall-e-9', resolution: '2k', quality: 'high' },
      { model: 'gpt-image-2', resolution: '8k', quality: 'high' },
      { model: 'gpt-image-2', resolution: '2k', quality: 'ultra' },
      'fast',
    ]) {
      expect(readAgentRequest(withSettings(settings))).toEqual({ brief: '晨雾', files: [] });
    }
  });

  it('carries a skill and the options picked for it', () => {
    expect(
      readAgentRequest(
        agentRequestState('山川绿茶', [], undefined, {
          id: 'ecommerce',
          choices: { style: '节日促销' },
        }),
      ),
    ).toEqual({
      brief: '山川绿茶',
      files: [],
      skill: { id: 'ecommerce', choices: { style: '节日促销' } },
    });
  });

  it('keeps a request with no words when a skill comes with it', () => {
    // A skill such as 风格重绘 needs only the picture it redraws.
    const photo = new File(['photo'], 'photo.png', { type: 'image/png' });

    expect(
      readAgentRequest(agentRequestState('', [photo], undefined, { id: 'restyle', choices: {} })),
    ).toEqual({ brief: '', files: [photo], skill: { id: 'restyle', choices: {} } });
  });

  it('drops a malformed skill and keeps the request', () => {
    const withSkill = (brief: string, skill: unknown) => ({
      agentRequest: { brief, files: [], skill },
    });

    for (const skill of [{ id: 3 }, { id: '' }, 'ecommerce', null]) {
      expect(readAgentRequest(withSkill('晨雾', skill))).toEqual({ brief: '晨雾', files: [] });
      // With no skill it can read, a request with no words is no request.
      expect(readAgentRequest(withSkill('', skill))).toBeNull();
    }
    expect(
      readAgentRequest(withSkill('晨雾', { id: 'ecommerce', choices: { style: 1, mood: '晴' } })),
    ).toEqual({ brief: '晨雾', files: [], skill: { id: 'ecommerce', choices: { mood: '晴' } } });
    expect(readAgentRequest(withSkill('晨雾', { id: 'restyle' }))).toEqual({
      brief: '晨雾',
      files: [],
      skill: { id: 'restyle', choices: {} },
    });
  });

  it('ignores anything that is not a request', () => {
    expect(readAgentRequest(null)).toBeNull();
    expect(readAgentRequest({ agentRequest: { brief: '   ', files: [] } })).toBeNull();
  });
});
