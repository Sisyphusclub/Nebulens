import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const skillsApiMocks = vi.hoisted(() => ({
  fetchSkillForms: vi.fn(),
  planSkill: vi.fn(),
  selectSkillForBrief: vi.fn(),
  planFreely: vi.fn(),
}));

vi.mock('@/services/api/skillsApi', () => skillsApiMocks);

const generation = vi.hoisted(() => ({
  generate: vi.fn(),
  cancel: vi.fn(),
  error: null as Error | null,
  isLoading: false,
}));

const authMocks = vi.hoisted(() => ({
  user: { id: 'user-a', username: 'user-a' },
  isAuthenticated: true,
  isLoading: false,
  isAdmin: true,
}));

const imageApiKeyMocks = vi.hoisted(
  (): {
    status: {
      configured: boolean;
      keySuffix?: string;
      highResConfigured?: boolean;
      highResKeySuffix?: string;
    };
    isLoading: boolean;
  } => ({
    status: { configured: false },
    isLoading: false,
  }),
);

const historyMocks = vi.hoisted(() => ({
  batches: [] as Array<{
    batchId: string;
    createdAt: string;
    prompt: string;
    model: string;
    entries: Array<{
      record: {
        id: string;
        batchId: string;
        createdAt: string;
        prompt: string;
        model: string;
        aspectRatio: '16:9';
        width: number;
        height: number;
        count: number;
        resolution: 'standard';
        isPublic: boolean;
        textCheck?: {
          status: 'passed' | 'issues';
          segments: Array<{ text: string; found: string | null; ok: boolean }>;
        };
      };
      imageUrl: string;
    }>;
    settings: {
      prompt: string;
      model: string;
      count: number;
      aspectRatio: '16:9';
      resolution: 'standard';
      isPublic: boolean;
      referenceIds: string[];
    };
  }>,
  isHydrated: true,
  removeBatch: vi.fn(),
  remove: vi.fn(),
  removeWithUndo: vi.fn(),
  pendingRemovalIds: [] as string[],
  update: vi.fn(),
}));

// The server keeps no projects unless a test lists some, and takes whatever is saved.
const projectsApiMocks = vi.hoisted(() => ({
  projects: [] as unknown[],
  fetchProject: vi.fn(),
  saveProjectTurn: vi.fn(),
  saveProjectNodes: vi.fn(),
}));
vi.mock('@/services/api/projectsApi', () => ({
  fetchProjects: () => Promise.resolve(projectsApiMocks.projects),
  fetchProject: projectsApiMocks.fetchProject,
  saveProject: () => Promise.resolve(),
  saveProjectTurn: projectsApiMocks.saveProjectTurn,
  saveProjectNodes: projectsApiMocks.saveProjectNodes,
  deleteProject: () => Promise.resolve(),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => authMocks,
}));

vi.mock('@/hooks/useImageQuota', () => ({
  useImageQuota: () => ({
    quota: { total: 20, remaining: 18, checkedInToday: false, dailyCheckInReward: 5 },
    isLoading: false,
    refresh: vi.fn(),
    checkIn: vi.fn(),
  }),
}));

vi.mock('@/hooks/useImageApiKey', () => ({
  useImageApiKey: () => ({
    status: imageApiKeyMocks.status,
    isLoading: imageApiKeyMocks.isLoading,
    isMutating: false,
    error: null,
    refresh: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}));

vi.mock('@/hooks/useImageGeneration', () => ({
  useImageGeneration: () => ({
    isLoading: generation.isLoading,
    error: generation.error,
    statusMessage: '准备生成',
    generate: generation.generate,
    cancel: generation.cancel,
  }),
}));

const recommendationMocks = vi.hoisted(() => ({
  items: [] as unknown[],
  calls: [] as Array<{ query: string; enabled: boolean }>,
}));

vi.mock('@/hooks/useTeamRecommendations', () => ({
  useTeamRecommendations: (query: string, enabled: boolean) => {
    recommendationMocks.calls.push({ query, enabled });
    return { items: enabled ? recommendationMocks.items : [] };
  },
}));

vi.mock('@/hooks/useImageHistory', () => ({
  useImageHistory: () => ({
    batches: historyMocks.batches,
    isHydrated: historyMocks.isHydrated,
    isHydrating: false,
    hydrateError: null,
    removeBatch: historyMocks.removeBatch,
    remove: historyMocks.remove,
    removeWithUndo: historyMocks.removeWithUndo,
    pendingRemovalIds: historyMocks.pendingRemovalIds,
    update: historyMocks.update,
  }),
}));

import { ToastProvider } from '@/components/common/ToastProvider';
import {
  addAgentTurn,
  getAgentConversations,
  resetAgentConversationsForTests,
  type AgentTurn,
} from '@/hooks/useAgentConversation';
import {
  attachGenerationBatch,
  createGenerationSession,
  getRememberedGenerationSession,
  rememberGenerationSession,
  resetGenerationSessionsForTests,
  upsertGenerationTask,
} from '@/hooks/useGenerationSessions';
import { replaceCanvasLayout } from '@/hooks/useCanvasLayout';
import { resetProjectSyncForTests } from '@/hooks/useProjectSync';
import type { GenerationSettingsSnapshot } from '@/types/image';
import { agentSets } from '@/utils/agentSets';
import type { FeedItem } from '@/utils/generationFeed';
import { GenerateView } from '@/views/GenerateView';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  projectsApiMocks.projects = [];
  projectsApiMocks.fetchProject.mockResolvedValue(null);
  projectsApiMocks.saveProjectTurn.mockResolvedValue(undefined);
  projectsApiMocks.saveProjectNodes.mockResolvedValue(undefined);
  resetProjectSyncForTests();
  resetGenerationSessionsForTests();
  resetAgentConversationsForTests();
  authMocks.isAuthenticated = true;
  authMocks.isLoading = false;
  authMocks.isAdmin = true;
  authMocks.user = { id: 'user-a', username: 'user-a' };
  historyMocks.removeBatch.mockResolvedValue(undefined);
  historyMocks.remove.mockResolvedValue(undefined);
  historyMocks.batches = [];
  historyMocks.isHydrated = true;
  recommendationMocks.items = [];
  recommendationMocks.calls = [];
  generation.error = null;
  generation.isLoading = false;
  imageApiKeyMocks.status = { configured: false };
  imageApiKeyMocks.isLoading = false;
  generation.generate.mockResolvedValue({
    batchId: 'batch-one',
    aspectRatio: '16:9',
    generationMode: 'image-to-image',
    entries: [
      {
        record: {
          id: 'result-one.png',
          batchId: 'batch-one',
          createdAt: '2026-07-30T08:00:00.000Z',
          prompt: '雨夜建筑',
          model: 'gpt-image-2',
          referenceId: 'uploaded-reference.png',
          referenceIds: ['uploaded-reference.png'],
          aspectRatio: '16:9',
          width: 1792,
          height: 1024,
          count: 2,
          resolution: '2k',
          isPublic: true,
          isFavorite: false,
        },
        imageUrl: '/result-one.png',
      },
    ],
  });
});

it('shows personal Key routing instead of site quota when configured', () => {
  imageApiKeyMocks.status = { configured: true, keySuffix: '4321' };
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(screen.getByLabelText('当前使用个人 API Key')).toHaveTextContent('调用：个人 Key · 4321');
  expect(screen.queryByLabelText('积分')).not.toBeInTheDocument();
});

it('uses the Key status for the currently selected resolution group', () => {
  imageApiKeyMocks.status = {
    configured: true,
    keySuffix: '1111',
    highResConfigured: true,
    highResKeySuffix: '4444',
  };
  const { rerender } = render(
    <MemoryRouter initialEntries={['/generate?resolution=2k']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(screen.getByLabelText('当前使用个人 API Key')).toHaveTextContent('调用：个人 Key · 4444');

  imageApiKeyMocks.status = { configured: true, keySuffix: '1111' };
  rerender(
    <MemoryRouter initialEntries={['/generate?resolution=2k']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(screen.getByLabelText('积分')).toHaveTextContent('积分：18 / 20');
});

it('keeps the generation workspace prompt plain and focused', () => {
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(
    document.querySelector('.agent-chat-input__streaming-placeholder'),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '开始你的创作' })).toBeInTheDocument();
  expect(
    screen.getByText('在下方输入描述，或提供参考图，让 AI 帮你生成想象中的画面'),
  ).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveAttribute(
    'data-placeholder',
    '描述你想生成的画面…',
  );
  expect(screen.queryByText('描述你想生成的画面…')).not.toBeInTheDocument();
  // Generate shares Discover's liquid glass composer.
  expect(
    screen.getByRole('textbox', { name: '图像提示词' }).closest('.liquid-glass-frame'),
  ).toContainElement(document.querySelector('.studio-agent-input'));
  expect(document.querySelectorAll('.generation-history-track__mark')).toHaveLength(0);
});

it('offers the default model and all upstream models', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const trigger = screen.getByRole('button', { name: '选择模型' });
  expect(trigger).toHaveTextContent('gpt-image-2.5-flare');

  await user.click(trigger);
  expect(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-flare' })).toHaveAttribute(
    'data-state',
    'checked',
  );
  expect(screen.getByRole('menuitemradio', { name: 'gpt-image-2' })).toBeInTheDocument();
  expect(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-flare' })).toBeInTheDocument();
  expect(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' })).toBeInTheDocument();
  expect(screen.queryByRole('menuitemradio', { name: 'Nano Banana Pro' })).not.toBeInTheDocument();
});

it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const)(
  'offers all quality levels and submits the selected quality for %s',
  async (model) => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/generate?prompt=雨夜建筑']}>
        <ToastProvider>
          <GenerateView />
        </ToastProvider>
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: '选择模型' });
    await user.click(trigger);
    await user.click(screen.getByRole('menuitemradio', { name: model }));
    expect(trigger).toHaveTextContent(model);

    const customTrigger = screen.getByRole('button', { name: '自定义生成参数' });
    await user.click(customTrigger);
    const qualityGroup = screen.getByRole('group', { name: '质量' });
    expect(
      within(qualityGroup)
        .getAllByRole('menuitemradio')
        .map((option) => option.textContent),
    ).toEqual(['草稿', '标准', '精细', '超精细', '极致']);
    expect(within(qualityGroup).getByRole('menuitemradio', { name: '标准' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(within(qualityGroup).getByRole('menuitemradio', { name: '极致' }));
    expect(customTrigger).toHaveTextContent('极致');
    expect(customTrigger).not.toHaveTextContent('max');

    await user.click(screen.getByRole('button', { name: '生成图片' }));
    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ model, quality: 'max' }),
    );
  },
);

it.each([['gpt-image-2', 'gpt-image-2']] as const)(
  'does not expose or submit quality for %s',
  async (model, label) => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/generate?prompt=雨夜建筑&quality=max&model=${model}`]}>
        <ToastProvider>
          <GenerateView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: '选择模型' })).toHaveTextContent(label);
    await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
    expect(screen.queryByRole('group', { name: '质量' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '生成图片' }));
    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    expect(generation.generate).toHaveBeenCalledWith(expect.objectContaining({ model }));
    expect(generation.generate.mock.calls[0]?.[0]).not.toHaveProperty('quality');
  },
);

it('opens the generation settings panel above its trigger', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  expect(screen.getByRole('menu', { name: '自定义生成参数' })).toHaveAttribute('data-side', 'top');
});

it('shows the requested custom aspect ratios in order and preserves a selection', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const customTrigger = screen.getByRole('button', { name: '自定义生成参数' });
  await user.click(customTrigger);
  const aspectGroup = screen.getByRole('group', { name: '画面比例' });
  expect(
    within(aspectGroup)
      .getAllByRole('menuitemradio')
      .map((option) => option.textContent),
  ).toEqual([
    '智能',
    '1:1',
    '3:4',
    '4:3',
    '16:9',
    '9:16',
    '2:3',
    '3:2',
    '1:3',
    '3:1',
    '4:5',
    '5:4',
  ]);

  await user.click(within(aspectGroup).getByRole('menuitemradio', { name: '4:3' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('group', { name: '画面比例' })).not.toBeInTheDocument();
  expect(customTrigger).toHaveTextContent('4:3');

  await user.click(customTrigger);
  expect(
    within(screen.getByRole('group', { name: '画面比例' })).getByRole('menuitemradio', {
      name: '4:3',
    }),
  ).toHaveAttribute('aria-checked', 'true');
});

it('resolves the smart aspect from the first discovery reference image', async () => {
  const close = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ width: 750, height: 1000, close }),
  );
  const reference = new File(['portrait'], 'portrait.png', { type: 'image/png' });

  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/generate',
          search: '?prompt=%E7%AB%96%E7%89%88%E6%B5%B7%E6%8A%A5&aspect=auto',
          state: {
            autoGenerate: true,
            attachments: [{ id: 'portrait', name: reference.name, file: reference }],
          },
        },
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      aspectRatio: '3:4',
      referenceFiles: [reference],
    }),
  );
  expect(close).toHaveBeenCalledTimes(1);
});

it('restores a generated batch model when reusing its complete settings', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=雨夜建筑']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const trigger = screen.getByRole('button', { name: '选择模型' });
  await user.click(trigger);
  await user.click(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' }));
  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));

  await user.click(trigger);
  await user.click(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-flare' }));
  await user.click(screen.getByRole('button', { name: '复用完整设置' }));
  expect(trigger).toHaveTextContent('gpt-image-2.5-sunburst');

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(generation.generate).toHaveBeenLastCalledWith(
    expect.objectContaining({ model: 'gpt-image-2.5-sunburst' }),
  );
});

it('keeps the composer neutral when a retryable result error is present', () => {
  generation.error = new Error('请求内容无效，请检查提示词和参考图。（请求编号：req-123）');
  const { container } = render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(container.querySelector('.studio-create-bar__error')).not.toBeInTheDocument();
  expect(container.querySelector('[data-slot="agent-chat-input"]')).toHaveAttribute(
    'data-status',
    'ready',
  );
});

it('restores a failed generation task after the workspace remounts', async () => {
  generation.generate.mockRejectedValueOnce(
    new Error('上游生成服务响应超时，请稍后重试。（请求编号：timeout-request）'),
  );
  const user = userEvent.setup();
  const firstRender = render(
    <MemoryRouter initialEntries={['/generate?prompt=未来实验室&aspect=16%3A9&count=4']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('上游生成服务响应超时');

  const stored = JSON.parse(
    window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
  ) as Array<{ id?: string; transientTasks?: Array<{ error?: string }> }>;
  const sessionId = stored[0]?.id;
  expect(sessionId).toBeTruthy();
  expect(stored[0]?.transientTasks?.[0]?.error).toContain('timeout-request');
  firstRender.unmount();
  window.dispatchEvent(new StorageEvent('storage', { key: 'nebulens-generation-sessions-v1' }));

  render(
    <MemoryRouter initialEntries={[`/generate?session=${sessionId}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const restoredError = await screen.findByRole('alert');
  expect(restoredError.closest('[data-generation-batch]')).toHaveTextContent('未来实验室');
  expect(restoredError).toHaveTextContent('timeout-request');
  await user.click(screen.getByRole('button', { name: '展开生成历史' }));
  const historyPanel = await screen.findByRole('complementary', { name: '生成历史' });
  expect(within(historyPanel).getByText('未来实验室')).toBeVisible();
  expect(within(historyPanel).getByText(/生成失败/)).toBeVisible();
});

it('recovers a legacy pending task that was saved without feed details', async () => {
  const session = createGenerationSession('旧失败任务');
  attachGenerationBatch(session.id, 'pending-legacy-task', '旧失败任务');
  const legacyStored = JSON.parse(
    window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
  ) as Array<Record<string, unknown>>;
  delete legacyStored[0]?.transientTasks;
  window.localStorage.setItem('nebulens-generation-sessions-v1', JSON.stringify(legacyStored));
  window.dispatchEvent(new StorageEvent('storage', { key: 'nebulens-generation-sessions-v1' }));

  render(
    <MemoryRouter
      initialEntries={[`/generate?session=${session.id}&aspect=16%3A9&count=4&isPublic=false`]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const restoredError = await screen.findByRole('alert');
  expect(restoredError.closest('[data-generation-batch]')).toHaveTextContent('旧失败任务');
  expect(restoredError).toHaveTextContent('上一条生成任务未能完成，请重试。');
  expect(restoredError.closest('[data-generation-batch]')).toHaveAttribute('data-count', '4');
});

it('keeps failed tasks in chronological position among restored results', async () => {
  const makeBatch = (batchId: string, createdAt: string, prompt: string) => ({
    batchId,
    createdAt,
    prompt,
    model: 'gpt-image-2',
    entries: [
      {
        record: {
          id: `${batchId}.png`,
          batchId,
          createdAt,
          prompt,
          model: 'gpt-image-2',
          aspectRatio: '16:9' as const,
          width: 1792,
          height: 1024,
          count: 1,
          resolution: 'standard' as const,
          isPublic: false,
        },
        imageUrl: `/${batchId}.png`,
      },
    ],
    settings: {
      prompt,
      model: 'gpt-image-2',
      count: 1,
      aspectRatio: '16:9' as const,
      resolution: 'standard' as const,
      isPublic: false,
      referenceIds: [],
    },
  });

  historyMocks.batches = [
    makeBatch('new-result', '2026-09-11T10:00:00.000Z', '新结果'),
    makeBatch('old-result', '2026-09-11T08:00:00.000Z', '旧结果'),
  ];
  const session = createGenerationSession('时间顺序');
  attachGenerationBatch(session.id, 'old-result', '旧结果');
  attachGenerationBatch(session.id, 'failed-result', '失败结果');
  attachGenerationBatch(session.id, 'new-result', '新结果');
  upsertGenerationTask(session.id, {
    id: 'failed-result',
    createdAt: '2026-09-11T09:00:00.000Z',
    settings: makeBatch('failed-result', '2026-09-11T09:00:00.000Z', '失败结果').settings,
    error: '上游生成服务异常',
  });

  const { container } = render(
    <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() =>
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('[data-generation-batch]')).map(
        (element) => element.dataset.generationBatch,
      ),
    ).toEqual(['old-result', 'failed-result', 'new-result']),
  );
});

it('supports up to four images per generation', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter
      initialEntries={[
        '/generate?prompt=%E5%9B%9B%E5%BC%A0%E6%A6%82%E5%BF%B5%E5%9B%BE&model=gpt-image-2.5-sunburst',
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(screen.getByRole('button', { name: '生成图片' })).toHaveTextContent('1');
  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  const countGroup = screen.getByRole('group', { name: '生成张数' });
  await user.click(within(countGroup).getByRole('menuitemradio', { name: '4 张' }));

  expect(screen.getByRole('status', { name: '4 张' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '生成图片' })).toHaveTextContent('4');
  expect(within(countGroup).getByRole('menuitemradio', { name: '4 张' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await user.click(
    within(screen.getByRole('group', { name: '清晰度' })).getByRole('menuitemradio', {
      name: '2K',
    }),
  );
  expect(screen.getByRole('button', { name: '生成图片' })).toHaveTextContent('16');
  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() =>
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ count: 4, model: 'gpt-image-2.5-sunburst', resolution: '2k' }),
    ),
  );
});

it('adds a dropped reference image to the next generation', async () => {
  const user = userEvent.setup();
  const file = new File(['dropped-image'], 'dropped-reference.png', { type: 'image/png' });
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=拖拽参考图']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  const surface = container.querySelector('.studio-agent-input .agent-chat-input__surface');
  expect(surface).toBeInTheDocument();

  fireEvent.drop(surface!, {
    dataTransfer: { files: [file], types: ['Files'], dropEffect: 'none' },
  });

  expect(
    await screen.findByRole('button', { name: '移除参考图 dropped-reference.png' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() =>
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ referenceFiles: [file] }),
    ),
  );
});

it('adds a pasted image to the next generation exactly once', async () => {
  const user = userEvent.setup();
  const file = new File(['pasted-image'], 'pasted-reference.png', { type: 'image/png' });
  render(
    <MemoryRouter initialEntries={['/generate?prompt=粘贴参考图']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  fireEvent.paste(screen.getByRole('textbox', { name: '图像提示词' }), {
    clipboardData: {
      files: [file],
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
      types: ['Files'],
      getData: vi.fn(() => ''),
    },
  });

  expect(
    await screen.findAllByRole('button', { name: '移除参考图 pasted-reference.png' }),
  ).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() =>
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ referenceFiles: [file] }),
    ),
  );
});

it('uses the compact beUI stop action while generation is pending', async () => {
  generation.isLoading = true;
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const stop = screen.getByRole('button', { name: '停止生成' });
  expect(stop).toBeEnabled();
  expect(stop).toHaveClass('agent-chat-input__submit--stop');
  expect(stop).not.toHaveTextContent('1');
  expect(stop.querySelector('svg')).toHaveClass('lucide-square', 'size-3.5', 'fill-current');
  expect(container.querySelector('.generation-submit-cost')).not.toBeInTheDocument();

  await user.click(stop);
  expect(generation.cancel).toHaveBeenCalledTimes(1);
});

it('discards a completed response when the authenticated account changes', async () => {
  const pending = deferred<Awaited<ReturnType<typeof generation.generate>>>();
  generation.generate.mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  const { container, rerender } = render(
    <MemoryRouter initialEntries={['/generate?prompt=account-a-result&isPublic=true']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());

  authMocks.user = { id: 'user-b', username: 'user-b' };
  rerender(
    <MemoryRouter initialEntries={['/generate?prompt=account-a-result&isPublic=true']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  await act(async () => {
    pending.resolve({
      batchId: 'account-a-batch',
      aspectRatio: '1:1',
      generationMode: 'text-to-image',
      entries: [
        {
          record: {
            id: 'account-a.png',
            batchId: 'account-a-batch',
            createdAt: '2026-08-28T00:00:00.000Z',
            prompt: 'account-a-result',
            model: 'gpt-image-2',
            aspectRatio: '1:1',
            width: 1024,
            height: 1024,
            count: 1,
            resolution: 'standard',
            isPublic: true,
            isFavorite: false,
          },
          imageUrl: '/account-a.png',
        },
      ],
    });
    await pending.promise;
  });

  await waitFor(() => expect(container.querySelectorAll('.session-batch')).toHaveLength(0));
});

it('keeps earlier batches above a newly submitted generation', async () => {
  const pending = deferred<Awaited<ReturnType<typeof generation.generate>>>();
  generation.generate.mockResolvedValueOnce({
    batchId: 'first-batch',
    aspectRatio: '16:9',
    generationMode: 'text-to-image',
    entries: [
      {
        record: {
          id: 'first-result.png',
          batchId: 'first-batch',
          createdAt: '2026-08-05T08:00:00.000Z',
          prompt: '第一幅提示',
          model: 'gpt-image-2',
          aspectRatio: '16:9',
          width: 1792,
          height: 1024,
          count: 1,
          resolution: '2k',
          isPublic: false,
          isFavorite: false,
        },
        imageUrl: '/first-result.png',
      },
    ],
  });
  generation.generate.mockImplementationOnce(() => {
    generation.isLoading = true;
    return pending.promise;
  });
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const promptInput = screen.getByRole('textbox', { name: '图像提示词' });
  await user.type(promptInput, '第一幅提示');
  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await screen.findByRole('button', { name: '查看图片：第一幅提示' });

  await user.type(promptInput, '第二幅提示');
  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() => {
    expect(
      Array.from(container.querySelectorAll('.session-batch__prompt p')).map(
        (element) => element.textContent,
      ),
    ).toEqual(['第一幅提示', '第二幅提示']);
  });

  const pendingBatch = container.querySelector('.session-batch[data-state="generating"]');
  const pendingBubble = pendingBatch?.querySelector('.session-batch__prompt--editable');
  const pendingToolbar = within(pendingBatch as HTMLElement).getByRole('toolbar', {
    name: '提示词操作',
  });
  expect(pendingBubble?.children).toHaveLength(1);
  expect(pendingBubble).toHaveTextContent('第二幅提示');
  expect(pendingBubble?.querySelector('.session-batch__meta')).toBeNull();
  expect(pendingBubble).not.toContainElement(pendingToolbar);
  expect(within(pendingToolbar).getByRole('button', { name: '复制提示词' })).toBeEnabled();
  expect(within(pendingToolbar).getByRole('button', { name: '编辑提示词' })).toBeDisabled();
  expect(within(pendingToolbar).queryByRole('button', { name: /分享/ })).not.toBeInTheDocument();

  await act(async () => {
    pending.resolve({
      batchId: 'second-batch',
      aspectRatio: '16:9',
      generationMode: 'text-to-image',
      entries: [],
    });
    await pending.promise;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('starts generation once when discovery navigation requests it', async () => {
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/generate',
          search:
            '?prompt=%E9%9B%A8%E5%A4%9C%E5%9F%8E%E5%B8%82&aspect=16%3A9&count=2&isPublic=true',
          state: { autoGenerate: true },
        },
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      prompt: '雨夜城市',
      aspectRatio: '16:9',
      count: 2,
    }),
  );
  expect(generation.generate.mock.calls[0]?.[0]).not.toHaveProperty('isPublic');
});

it('opens the right history flyout, searches, and loads a selected batch', async () => {
  const resizeObserve = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserverMock {
      constructor() {}
      observe(target: Element): void {
        resizeObserve(target);
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  historyMocks.batches = [
    {
      batchId: 'history-batch',
      createdAt: new Date().toISOString(),
      prompt: '海边灯塔',
      model: 'gpt-image-2',
      entries: [
        {
          record: {
            id: 'history-result.png',
            batchId: 'history-batch',
            createdAt: new Date().toISOString(),
            prompt: '海边灯塔',
            model: 'gpt-image-2',
            aspectRatio: '16:9',
            width: 1792,
            height: 1024,
            count: 1,
            resolution: 'standard',
            isPublic: false,
          },
          imageUrl: '/history-result.png',
        },
      ],
      settings: {
        prompt: '海边灯塔',
        model: 'gpt-image-2',
        count: 1,
        aspectRatio: '16:9',
        resolution: 'standard',
        isPublic: false,
        referenceIds: [],
      },
    },
    {
      batchId: 'older-history-batch',
      createdAt: '2026-07-29T08:00:00.000Z',
      prompt: '山间木屋',
      model: 'gpt-image-2',
      entries: [
        {
          record: {
            id: 'older-history-result.png',
            batchId: 'older-history-batch',
            createdAt: '2026-07-29T08:00:00.000Z',
            prompt: '山间木屋',
            model: 'gpt-image-2',
            aspectRatio: '16:9',
            width: 1792,
            height: 1024,
            count: 1,
            resolution: 'standard',
            isPublic: false,
          },
          imageUrl: '/older-history-result.png',
        },
      ],
      settings: {
        prompt: '山间木屋',
        model: 'gpt-image-2',
        count: 1,
        aspectRatio: '16:9',
        resolution: 'standard',
        isPublic: false,
        referenceIds: [],
      },
    },
  ];
  const session = createGenerationSession('海边灯塔');
  attachGenerationBatch(session.id, 'history-batch', '海边灯塔');
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const rail = screen.getByRole('button', { name: '展开生成历史' });
  await waitFor(() =>
    expect(document.querySelectorAll('.generation-history-track__mark')).toHaveLength(1),
  );
  const generationResults = screen.getByRole('region', { name: '本次创作结果' });
  expect(generationResults).toHaveTextContent('海边灯塔');
  // Batches outside this session stay in the history panel only: a mark for one would have
  // nothing on the page to jump to.
  expect(generationResults).not.toHaveTextContent('山间木屋');
  expect(screen.queryByRole('button', { name: '查看生成记录：山间木屋' })).not.toBeInTheDocument();
  await user.click(rail);
  const panel = await screen.findByRole('complementary', { name: '生成历史' });
  expect(panel).toBeVisible();
  expect(within(panel).getByRole('button', { name: /山间木屋/ })).toBeVisible();
  await user.type(within(panel).getByRole('searchbox'), '灯塔');
  expect(within(panel).getByRole('button', { name: /海边灯塔/ })).toBeVisible();
  await user.click(within(panel).getByRole('button', { name: /海边灯塔/ }));

  expect(screen.queryByRole('complementary', { name: '生成历史' })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: '本次创作结果' })).toHaveTextContent('海边灯塔');
  const resultBatch = document.querySelector<HTMLElement>(
    '[data-generation-batch="history-batch"]',
  );
  const resultOrderBefore = Array.from(document.querySelectorAll('[data-generation-batch]'));
  const scrollIntoView = vi.fn();
  Object.defineProperty(resultBatch, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  });
  const historyTick = screen.getByRole('button', { name: '查看生成记录：海边灯塔' });
  expect(historyTick).toHaveClass('is-current');

  await user.click(historyTick);

  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  expect(Array.from(document.querySelectorAll('[data-generation-batch]'))).toEqual(
    resultOrderBefore,
  );

  fireEvent.mouseLeave(document.querySelector('.generation-history-dock')!);
  // Leaving the rail drops the jump target; the tick stays marked as the batch being read.
  expect(historyTick).toHaveClass('is-current');
  fireEvent.mouseEnter(resultBatch!);
  expect(historyTick).toHaveClass('is-hovered');
  fireEvent.mouseLeave(resultBatch!);

  const composer = document.querySelector<HTMLElement>('.studio-create-bar');
  const sessionFeed = document.querySelector<HTMLElement>('.session-feed');
  expect(resizeObserve).toHaveBeenCalledWith(sessionFeed);
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300);
  const batchRect = vi
    .spyOn(resultBatch!, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 700, 620, 320));
  vi.spyOn(composer!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 560, 1060, 160));
  fireEvent.scroll(window);

  const jumpToLatest = await screen.findByRole('button', { name: '回到最新图片' });
  await user.click(jumpToLatest);
  expect(window.scrollTo).toHaveBeenLastCalledWith({ behavior: 'smooth', top: 784 });
  expect(Array.from(document.querySelectorAll('[data-generation-batch]'))).toEqual(
    resultOrderBefore,
  );

  batchRect.mockReturnValue(new DOMRect(0, 240, 620, 320));
  fireEvent.scroll(window);
  expect(screen.getByRole('button', { name: '回到最新图片' })).toBeInTheDocument();

  batchRect.mockReturnValue(new DOMRect(0, -240, 620, 320));
  fireEvent.scroll(window);
  expect(screen.getByRole('button', { name: '回到最新图片' })).toBeInTheDocument();

  batchRect.mockReturnValue(new DOMRect(0, 180, 620, 320));
  fireEvent.scroll(window);
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '回到最新图片' })).not.toBeInTheDocument(),
  );

  vi.mocked(window.matchMedia).mockImplementation((query) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  batchRect.mockReturnValue(new DOMRect(0, 700, 620, 320));
  fireEvent.scroll(window);
  await user.click(await screen.findByRole('button', { name: '回到最新图片' }));
  expect(window.scrollTo).toHaveBeenLastCalledWith({ behavior: 'auto', top: 784 });
});

it('matches pending skeleton count and aspect ratio to the requested results', async () => {
  const pendingGeneration = deferred<Awaited<ReturnType<typeof generation.generate>>>();
  generation.generate.mockReturnValueOnce(pendingGeneration.promise);
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=%E6%99%A8%E9%9B%BE&aspect=16%3A9&count=2']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() =>
    expect(container.querySelectorAll('.generation-skeleton__card')).toHaveLength(2),
  );
  container.querySelectorAll<HTMLElement>('.generation-skeleton__card').forEach((card) => {
    expect(card).toHaveStyle({ aspectRatio: '16 / 9' });
    expect(card).toHaveAttribute('data-orientation', 'landscape');
    expect(card).toHaveTextContent('16:9 · 1K');
    expect(card).toHaveTextContent('正在生成图片');
  });

  await act(async () => {
    pendingGeneration.resolve({
      batchId: 'pending-batch',
      aspectRatio: '16:9',
      generationMode: 'text-to-image',
      entries: [],
    });
    await pendingGeneration.promise;
  });
});

it('reveals a completed image only after its load event', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=%E9%9B%A8%E5%A4%9C%E5%BB%BA%E7%AD%91']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  const preview = await screen.findByRole('button', { name: '查看图片：雨夜建筑' });
  const image = within(preview).getByRole('img', { name: '雨夜建筑' });
  const batch = preview.closest<HTMLElement>('.session-batch');

  expect(batch).not.toBeNull();
  expect(batch).toHaveAttribute('data-count', '1');
  expect(within(batch!).getByRole('status')).toHaveTextContent('生成完成');
  expect(screen.queryByText('图片生成完成。')).not.toBeInTheDocument();
  expect(batch?.querySelector('.session-batch__prompt')).toHaveTextContent('雨夜建筑');
  const batchActions = within(batch!).getByRole('toolbar', { name: '整组操作' });
  expect(within(batchActions).getByRole('button', { name: '复用完整设置' })).toBeInTheDocument();
  expect(within(batchActions).getByRole('button', { name: '再次生成' })).toBeInTheDocument();
  expect(
    within(batchActions).queryByRole('button', { name: '下载整组图片' }),
  ).not.toBeInTheDocument();
  expect(within(batchActions).queryByRole('button', { name: '删除整组' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '查看图片' })).not.toBeInTheDocument();
  expect(within(batch!).getByRole('button', { name: '用作参考图' })).toBeInTheDocument();
  expect(within(batch!).getByRole('button', { name: '下载图片' })).toBeInTheDocument();
  expect(within(batch!).queryByRole('button', { name: /发现页/ })).not.toBeInTheDocument();
  expect(within(batch!).getByRole('button', { name: '删除图片' })).toBeInTheDocument();
  expect(batch?.querySelector('.session-batch__header .session-batch__actions')).toBeNull();
  // One image: the toolbar shares the row right under it rather than trailing further down.
  expect(batchActions.parentElement).toHaveClass('session-result__footer');
  expect(batchActions.closest('.session-result')).toContainElement(image);
  expect(preview).toHaveStyle({ aspectRatio: '1792 / 1024' });
  expect(preview).not.toHaveClass('is-loaded');
  expect(preview.querySelector('.session-result__loading')).toBeInTheDocument();
  fireEvent.load(image);
  expect(preview).toHaveClass('is-loaded');
  await user.click(preview);
  expect(screen.getByRole('dialog', { name: '图片详情' })).toBeInTheDocument();
});

it('keeps the page backdrop plain, with no wash tinted by the latest image', async () => {
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=%E9%9B%A8%E5%A4%9C%E5%BB%BA%E7%AD%91']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await screen.findByRole('button', { name: '查看图片：雨夜建筑' });
  // Behind an opaque sidebar the wash only coloured part of the window.
  expect(container.querySelector('.studio-ambient')).toBeNull();
});

it('empties the composer as soon as a prompt is sent and refills it if the run is stopped', async () => {
  const pending = deferred<Awaited<ReturnType<typeof generation.generate>>>();
  generation.generate.mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=%E9%9B%A8%E5%A4%9C%E5%BB%BA%E7%AD%91']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());

  // A long prompt left in the composer made it tall enough to cover the result.
  expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent('');
  expect(container.querySelector('.session-batch')).toHaveTextContent('雨夜建筑');
  expect(screen.queryByRole('status', { name: 'AI 理解' })).not.toBeInTheDocument();

  // Stopping the run brings the text back, ready to edit and send again.
  await act(async () => {
    pending.reject(new Error('生成已停止。'));
    await pending.promise.catch(() => undefined);
  });
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent('雨夜建筑'),
  );
});

it('puts the prompt back in the composer when the generation fails', async () => {
  generation.generate.mockRejectedValueOnce(new Error('上游生成失败'));
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=%E6%99%A8%E9%9B%BE']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent('晨雾'),
  );
});

it('edits a completed prompt and replaces the original generation batch', async () => {
  const replacement = deferred<Awaited<ReturnType<typeof generation.generate>>>();
  generation.generate.mockReturnValueOnce(
    Promise.resolve({
      batchId: 'batch-one',
      aspectRatio: '16:9',
      generationMode: 'text-to-image',
      entries: [
        {
          record: {
            id: 'original-result.png',
            batchId: 'batch-one',
            createdAt: '2026-08-04T08:00:00.000Z',
            prompt: '雨夜建筑',
            model: 'gpt-image-2',
            referenceIds: ['reference-one.png'],
            aspectRatio: '16:9',
            width: 1792,
            height: 1024,
            count: 1,
            resolution: '2k',
            isPublic: true,
            isFavorite: false,
          },
          imageUrl: '/original-result.png',
        },
      ],
    }),
  );
  generation.generate.mockReturnValueOnce(replacement.promise);
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter
      initialEntries={[
        '/generate?prompt=%E9%9B%A8%E5%A4%9C%E5%BB%BA%E7%AD%91&aspect=16%3A9&count=1&resolution=2k&isPublic=true',
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await screen.findByRole('button', { name: '查看图片：雨夜建筑' });
  const clipboardWrite = vi.spyOn(navigator.clipboard, 'writeText');
  const promptShell = container.querySelector<HTMLElement>('.session-batch__prompt-shell');
  const promptBubble = container.querySelector<HTMLElement>('.session-batch__prompt--editable');
  const promptActions = screen.getByRole('toolbar', { name: '提示词操作' });
  const copyTrigger = within(promptActions).getByRole('button', { name: '复制提示词' });
  const editTrigger = within(promptActions).getByRole('button', { name: '编辑提示词' });
  expect(promptBubble?.children).toHaveLength(1);
  expect(promptBubble).toHaveTextContent('雨夜建筑');
  expect(promptBubble?.querySelector('.session-batch__meta')).toBeNull();
  expect(promptBubble).not.toContainElement(promptActions);
  expect(promptShell).toContainElement(promptBubble);
  expect(promptShell).toContainElement(promptActions);
  expect(within(promptActions).queryByRole('button', { name: /分享/ })).not.toBeInTheDocument();
  await user.click(copyTrigger);
  expect(clipboardWrite).toHaveBeenCalledWith('雨夜建筑');
  expect(await screen.findByText('提示词已复制。')).toBeInTheDocument();
  await user.hover(editTrigger);
  expect(await screen.findByText('编辑提示词')).toBeInTheDocument();
  await user.click(editTrigger);
  await waitFor(() => expect(screen.queryByText('编辑提示词')).not.toBeInTheDocument());

  const editor = screen.getByRole('textbox', { name: '编辑生成提示词' });
  expect(editor).toHaveValue('雨夜建筑');
  expect(editor).toHaveAttribute('rows', '1');
  expect(editor).toHaveStyle({ height: '56px', overflowY: 'hidden' });
  let editorScrollHeight = 96;
  Object.defineProperty(editor, 'scrollHeight', {
    configurable: true,
    get: () => editorScrollHeight,
  });
  fireEvent.change(editor, { target: { value: '两行提示词\n继续补充画面细节' } });
  expect(editor).toHaveStyle({ height: '96px', overflowY: 'hidden' });
  editorScrollHeight = 220;
  fireEvent.change(editor, {
    target: { value: '很长的提示词\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行' },
  });
  expect(editor).toHaveStyle({ height: '120px', overflowY: 'auto' });
  const editActions = screen.getByRole('group', { name: '提示词编辑操作' });
  expect(editActions).toContainElement(screen.getByRole('button', { name: '取消' }));
  expect(editActions).toContainElement(screen.getByRole('button', { name: '修改' }));
  expect(screen.getByRole('button', { name: '取消' })).toHaveClass(
    'button',
    'button--secondary',
    'button--compact',
    'session-batch__prompt-cancel',
  );
  expect(screen.getByRole('button', { name: '修改' })).toHaveClass(
    'button',
    'button--primary',
    'button--compact',
    'session-batch__prompt-regenerate',
  );
  expect(screen.queryByRole('button', { name: '取消编辑' })).not.toBeInTheDocument();
  editorScrollHeight = 56;
  await user.clear(editor);
  await user.type(editor, '霓虹雨夜建筑');
  await user.click(screen.getByRole('button', { name: '修改' }));

  await waitFor(() =>
    expect(container.querySelectorAll('.generation-skeleton__card')).toHaveLength(1),
  );
  expect(screen.queryByRole('img', { name: '雨夜建筑' })).not.toBeInTheDocument();
  expect(generation.generate).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      prompt: '霓虹雨夜建筑',
      aspectRatio: '16:9',
      count: 1,
      referenceIds: ['reference-one.png'],
    }),
  );
  expect(generation.generate.mock.calls[1]?.[0]).toHaveProperty('resolution', '2k');

  await act(async () => {
    replacement.resolve({
      batchId: 'batch-two',
      aspectRatio: '16:9',
      generationMode: 'image-to-image',
      entries: [
        {
          record: {
            id: 'replacement-result.png',
            batchId: 'batch-two',
            createdAt: '2026-08-04T08:01:00.000Z',
            prompt: '霓虹雨夜建筑',
            model: 'gpt-image-2',
            referenceIds: ['reference-one.png'],
            aspectRatio: '16:9',
            width: 1792,
            height: 1024,
            count: 1,
            resolution: '2k',
            isPublic: true,
            isFavorite: false,
          },
          imageUrl: '/replacement-result.png',
        },
      ],
    });
    await replacement.promise;
  });

  expect(await screen.findByRole('button', { name: '查看图片：霓虹雨夜建筑' })).toBeInTheDocument();
  await waitFor(() => expect(historyMocks.removeBatch).toHaveBeenCalledWith('batch-one'));
  expect(screen.queryByRole('button', { name: '查看图片：雨夜建筑' })).not.toBeInTheDocument();
});

it('restores the original generation when an edited prompt fails', async () => {
  generation.generate
    .mockResolvedValueOnce({
      batchId: 'batch-one',
      aspectRatio: '16:9',
      generationMode: 'text-to-image',
      entries: [
        {
          record: {
            id: 'original-result.png',
            batchId: 'batch-one',
            createdAt: '2026-08-04T08:00:00.000Z',
            prompt: '雨夜建筑',
            model: 'gpt-image-2',
            referenceIds: [],
            aspectRatio: '16:9',
            width: 1792,
            height: 1024,
            count: 1,
            resolution: '2k',
            isPublic: false,
            isFavorite: false,
          },
          imageUrl: '/original-result.png',
        },
      ],
    })
    .mockRejectedValueOnce(new Error('重新生成失败'));
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter
      initialEntries={[
        '/generate?prompt=%E9%9B%A8%E5%A4%9C%E5%BB%BA%E7%AD%91&aspect=16%3A9&count=1&resolution=2k',
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await screen.findByRole('button', { name: '查看图片：雨夜建筑' });
  await user.click(screen.getByRole('button', { name: '编辑提示词' }));
  const editor = screen.getByRole('textbox', { name: '编辑生成提示词' });
  await user.clear(editor);
  await user.type(editor, '失败的替换提示词');
  await user.click(screen.getByRole('button', { name: '修改' }));

  expect(await screen.findByText('重新生成失败')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '查看图片：雨夜建筑' })).toBeInTheDocument();
  expect(container.querySelector('.generation-skeleton')).not.toBeInTheDocument();
  expect(historyMocks.removeBatch).not.toHaveBeenCalled();
});

it('shows the sent reference images with the prompt while generating', async () => {
  generation.generate.mockImplementationOnce(() => new Promise(() => undefined));
  const user = userEvent.setup();
  const file = new File(['reference'], 'device.png', { type: 'image/png' });
  const { container } = render(
    <MemoryRouter
      initialEntries={['/generate?prompt=%E4%BC%98%E5%8C%96%E8%AE%BE%E5%A4%87%E5%9B%BE']}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  const surface = container.querySelector('.studio-agent-input .agent-chat-input__surface');
  fireEvent.drop(surface!, {
    dataTransfer: { files: [file], types: ['Files'], dropEffect: 'none' },
  });
  expect(await screen.findByRole('button', { name: '移除参考图 device.png' })).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '生成图片' }));

  const batch = await waitFor(() => {
    const element = container.querySelector<HTMLElement>('[data-generation-batch]');
    expect(element).toBeInTheDocument();
    return element!;
  });
  expect(within(batch).getByRole('img', { name: '参考图 1' })).toBeInTheDocument();
  expect(within(batch).getByText('优化设备图')).toBeInTheDocument();
});

it('replaces pending skeletons with a retryable error card on failure', async () => {
  generation.generate.mockRejectedValueOnce(new Error('上游生成失败'));
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=%E6%99%A8%E9%9B%BE&aspect=2%3A3&count=2']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  const errorCard = await waitFor(() => {
    const card = container.querySelector<HTMLElement>('.generation-error-card');
    expect(card).toBeInTheDocument();
    return card!;
  });

  expect(container.querySelector('.generation-skeleton')).not.toBeInTheDocument();
  expect(errorCard).toHaveStyle({ aspectRatio: '2 / 3' });
  expect(errorCard).toHaveTextContent('上游生成失败');
  expect(container.querySelector('.toast')).not.toBeInTheDocument();
  expect(within(errorCard).getByRole('button', { name: '重试' })).toBeEnabled();
});

it('keeps the uploaded reference images when a failed generation is retried', async () => {
  generation.generate.mockImplementationOnce(
    (options: { onReferencesUploaded?: (ids: string[]) => void }) => {
      options.onReferencesUploaded?.(['ref-up-1']);
      return Promise.reject(new Error('上游生成失败'));
    },
  );
  const user = userEvent.setup();
  const file = new File(['reference'], 'retry-reference.png', { type: 'image/png' });
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=%E6%99%A8%E9%9B%BE']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  const surface = container.querySelector('.studio-agent-input .agent-chat-input__surface');
  fireEvent.drop(surface!, {
    dataTransfer: { files: [file], types: ['Files'], dropEffect: 'none' },
  });
  expect(
    await screen.findByRole('button', { name: '移除参考图 retry-reference.png' }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  const errorCard = await waitFor(() => {
    const card = container.querySelector<HTMLElement>('.generation-error-card');
    expect(card).toBeInTheDocument();
    return card!;
  });
  await user.click(within(errorCard).getByRole('button', { name: '重试' }));

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(generation.generate).toHaveBeenLastCalledWith(
    expect.objectContaining({ referenceIds: ['ref-up-1'] }),
  );
});

it('retries a failed generation in place of its error card', async () => {
  generation.generate.mockRejectedValueOnce(new Error('上游生成失败'));
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/generate?prompt=%E6%99%A8%E9%9B%BE']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  const errorCard = await waitFor(() => {
    const card = container.querySelector<HTMLElement>('.generation-error-card');
    expect(card).toBeInTheDocument();
    return card!;
  });
  const failedBatchId =
    errorCard.closest<HTMLElement>('[data-generation-batch]')?.dataset.generationBatch;

  await user.click(within(errorCard).getByRole('button', { name: '重试' }));

  await waitFor(() =>
    expect(container.querySelector('.generation-error-card')).not.toBeInTheDocument(),
  );
  const batchIds = Array.from(
    container.querySelectorAll<HTMLElement>('[data-generation-batch]'),
    (element) => element.dataset.generationBatch,
  );
  expect(batchIds).toEqual(['batch-one']);
  expect(batchIds).not.toContain(failedBatchId);
  expect(generation.generate).toHaveBeenCalledTimes(2);
  expect(historyMocks.removeBatch).not.toHaveBeenCalled();
  const retriedBatch = container.querySelector<HTMLElement>('[data-generation-batch="batch-one"]');
  expect(within(retriedBatch!).getByRole('status')).toHaveTextContent('生成完成');
  expect(screen.queryByText('已重新生成并替换原结果。')).not.toBeInTheDocument();
});

it('preserves and submits every ratio at 4K resolution', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=夜空&aspect=2%3A3&resolution=4k']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('2:3');
  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('4K');
  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  const aspectGroup = screen.getByRole('group', { name: '画面比例' });
  expect(within(aspectGroup).getByRole('menuitemradio', { name: '2:3' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  for (const option of within(aspectGroup).getAllByRole('menuitemradio')) {
    expect(option).not.toHaveAttribute('data-disabled');
  }
  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
  expect(generation.generate.mock.calls[0]?.[0]).toEqual(
    expect.objectContaining({ aspectRatio: '2:3', resolution: '4k' }),
  );
});

it('lets non-admin users select and submit high-resolution settings', async () => {
  authMocks.isAdmin = false;
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=晨雾']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  await user.click(
    within(screen.getByRole('group', { name: '清晰度' })).getByRole('menuitemradio', {
      name: '2K',
    }),
  );
  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
  expect(generation.generate.mock.calls[0]?.[0]).toHaveProperty('resolution', '2k');
});

it('restores supported settings and preserves high-resolution snapshots', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter
      initialEntries={[
        '/generate?prompt=%E9%9B%A8%E5%A4%9C%E5%BB%BA%E7%AD%91&aspect=16%3A9&count=2&resolution=2k&isPublic=true',
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '复用完整设置' })).toBeInTheDocument(),
  );

  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      prompt: '雨夜建筑',
      aspectRatio: '16:9',
      count: 2,
      resolution: '2k',
    }),
  );

  await user.click(screen.getByRole('button', { name: '复用完整设置' }));
  expect(screen.getByText('沿用 1 张历史参考图')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('16:9');
  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('2K');
  expect(screen.getByRole('status', { name: '2 张' })).toBeInTheDocument();
  expect(screen.queryByRole('switch', { name: '发布到发现页' })).not.toBeInTheDocument();
});

it('deletes a single image at once and lets the user undo it from the toast', async () => {
  const undo = vi.fn(() => true);
  historyMocks.removeWithUndo.mockReturnValueOnce(undo);
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=雨夜建筑']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await user.click(await screen.findByRole('button', { name: '删除图片' }));

  // No confirmation step for one image: the toast's undo is the safety net instead.
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(historyMocks.removeWithUndo).toHaveBeenCalledWith('result-one.png', expect.any(Object));
  expect(historyMocks.remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '撤销' }));
  expect(undo).toHaveBeenCalledOnce();
});

it('keeps a failed batch confirmation open and supports retry', async () => {
  generation.generate.mockResolvedValueOnce({
    batchId: 'batch-one',
    aspectRatio: '16:9',
    generationMode: 'text-to-image',
    entries: [
      {
        record: {
          id: 'result-one.png',
          batchId: 'batch-one',
          createdAt: '2026-08-04T08:00:00.000Z',
          prompt: '雨夜建筑',
          model: 'gpt-image-2',
          aspectRatio: '16:9',
          width: 1792,
          height: 1024,
          count: 2,
          resolution: 'standard',
          isPublic: false,
          isFavorite: false,
        },
        imageUrl: '/result-one.png',
      },
      {
        record: {
          id: 'result-two.png',
          batchId: 'batch-one',
          createdAt: '2026-08-04T08:00:00.000Z',
          prompt: '雨夜建筑',
          model: 'gpt-image-2',
          aspectRatio: '16:9',
          width: 1792,
          height: 1024,
          count: 2,
          resolution: 'standard',
          isPublic: false,
          isFavorite: false,
        },
        imageUrl: '/result-two.png',
      },
    ],
  });
  historyMocks.removeBatch.mockRejectedValueOnce(new Error('整组删除失败'));
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate?prompt=雨夜建筑']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  const batchActions = await screen.findByRole('toolbar', { name: '整组操作' });
  // Several images: the batch toolbar follows the whole grid, not one image.
  expect(batchActions.closest('.session-result')).toBeNull();
  expect(within(batchActions).getByRole('button', { name: '复用完整设置' })).toBeInTheDocument();
  expect(within(batchActions).getByRole('button', { name: '再次生成' })).toBeInTheDocument();
  expect(within(batchActions).getByRole('button', { name: '下载整组图片' })).toBeInTheDocument();
  expect(within(batchActions).getByRole('button', { name: '删除整组' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '查看图片' })).not.toBeInTheDocument();
  await user.click(within(batchActions).getByRole('button', { name: '删除整组' }));

  let dialog = screen.getByRole('alertdialog', { name: '删除整组图片' });
  expect(dialog).toHaveTextContent('将永久删除这组中的 2 张图片。');
  await user.click(within(dialog).getByRole('button', { name: '删除整组' }));

  await waitFor(() => expect(historyMocks.removeBatch).toHaveBeenNthCalledWith(1, 'batch-one'));
  expect(await screen.findByText('整组删除失败')).toBeInTheDocument();
  dialog = screen.getByRole('alertdialog', { name: '删除整组图片' });
  expect(within(dialog).getByRole('button', { name: '删除整组' })).toBeEnabled();

  await user.click(within(dialog).getByRole('button', { name: '删除整组' }));
  await waitFor(() => expect(historyMocks.removeBatch).toHaveBeenNthCalledWith(2, 'batch-one'));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  expect(screen.getByRole('region', { name: '图像生成工作区' })).toHaveClass('is-empty');
});

/**
 * Tells which batch each composer-aware scroll lands on: every batch reports a bottom edge of
 * its own and the create bar starts at 600px, so a scroll top names the batch it aligns.
 */
function trackBatchScrolls() {
  const scrolled: string[] = [];
  const behaviors: Array<ScrollBehavior | undefined> = [];
  const bottoms = new Map<string, number>();
  const rect = (top: number, bottom: number) =>
    ({ top, bottom, left: 0, right: 0, x: 0, y: top, width: 0, height: bottom - top }) as DOMRect;
  const rects = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const id = this.dataset.generationBatch;
      if (id !== undefined) {
        if (!bottoms.has(id)) bottoms.set(id, 1000 + bottoms.size * 100);
        const bottom = bottoms.get(id)!;
        return rect(bottom - 80, bottom);
      }
      if (this.classList.contains('studio-create-bar')) return rect(600, 760);
      return rect(0, 0);
    });
  const scrollTo = vi
    .spyOn(window, 'scrollTo')
    .mockImplementation((options?: ScrollToOptions | number) => {
      if (typeof options !== 'object') return;
      // The batch ends 24px above the bar: top = bottom - (600 - 24).
      const bottom = (options.top ?? 0) + 576;
      for (const [id, batchBottom] of bottoms) {
        if (batchBottom === bottom) {
          scrolled.push(id);
          behaviors.push(options.behavior);
        }
      }
    });
  return {
    scrolled,
    behaviors,
    restore: () => {
      rects.mockRestore();
      scrollTo.mockRestore();
    },
  };
}

it('puts the latest batch above the create bar once when entering a session with history', async () => {
  const scrolls = trackBatchScrolls();
  const batch = (batchId: string, prompt: string, createdAt: string) => ({
    batchId,
    createdAt,
    prompt,
    model: 'gpt-image-2',
    entries: [
      {
        record: {
          id: `${batchId}.png`,
          batchId,
          createdAt,
          prompt,
          model: 'gpt-image-2',
          aspectRatio: '16:9' as const,
          width: 1792,
          height: 1024,
          count: 1,
          resolution: 'standard' as const,
          isPublic: false,
        },
        imageUrl: `/${batchId}.png`,
      },
    ],
    settings: {
      prompt,
      model: 'gpt-image-2',
      count: 1,
      aspectRatio: '16:9' as const,
      resolution: 'standard' as const,
      isPublic: false,
      referenceIds: [],
    },
  });
  historyMocks.batches = [
    batch('newer-batch', '海边灯塔', '2026-07-30T08:00:00.000Z'),
    batch('older-batch', '山间木屋', '2026-07-29T08:00:00.000Z'),
  ];
  const session = createGenerationSession('海边灯塔');
  attachGenerationBatch(session.id, 'older-batch', '山间木屋');
  attachGenerationBatch(session.id, 'newer-batch', '海边灯塔');

  try {
    render(
      <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
        <ToastProvider>
          <GenerateView />
        </ToastProvider>
      </MemoryRouter>,
    );

    // Centred, a tall create bar (a saved draft, the AI strip) covered the batch's image.
    await waitFor(() => expect(scrolls.scrolled.length).toBeGreaterThan(0));
    expect(new Set(scrolls.scrolled)).toEqual(new Set(['newer-batch']));
    expect(new Set(scrolls.behaviors)).toEqual(new Set(['auto']));
  } finally {
    scrolls.restore();
  }
});

it('shows the newest history batch after a refresh restores a session with failed tasks', async () => {
  const scrolls = trackBatchScrolls();
  const session = createGenerationSession('海边灯塔');
  attachGenerationBatch(session.id, 'older-batch', '山间木屋');
  attachGenerationBatch(session.id, 'pending-failed', '失败任务');
  attachGenerationBatch(session.id, 'newer-batch', '海边灯塔');
  upsertGenerationTask(session.id, {
    id: 'pending-failed',
    createdAt: '2026-07-29T12:00:00.000Z',
    settings: {
      prompt: '失败任务',
      model: 'gpt-image-2',
      count: 1,
      aspectRatio: '16:9',
      resolution: 'standard',
      isPublic: false,
      referenceIds: [],
    },
    error: '上游失败',
  });
  // Before history hydrates, only the locally persisted failed task is known.
  historyMocks.isHydrated = false;
  const view = () => (
    <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>
  );

  try {
    const { rerender } = render(view());
    await waitFor(() =>
      expect(document.querySelector('[data-generation-batch="pending-failed"]')).not.toBeNull(),
    );
    expect(scrolls.scrolled).toEqual([]);

    const batch = (batchId: string, prompt: string, createdAt: string) => ({
      batchId,
      createdAt,
      prompt,
      model: 'gpt-image-2',
      entries: [
        {
          record: {
            id: `${batchId}.png`,
            batchId,
            createdAt,
            prompt,
            model: 'gpt-image-2',
            aspectRatio: '16:9' as const,
            width: 1792,
            height: 1024,
            count: 1,
            resolution: 'standard' as const,
            isPublic: false,
          },
          imageUrl: `/${batchId}.png`,
        },
      ],
      settings: {
        prompt,
        model: 'gpt-image-2',
        count: 1,
        aspectRatio: '16:9' as const,
        resolution: 'standard' as const,
        isPublic: false,
        referenceIds: [],
      },
    });
    historyMocks.batches = [
      batch('newer-batch', '海边灯塔', '2026-07-30T08:00:00.000Z'),
      batch('older-batch', '山间木屋', '2026-07-29T08:00:00.000Z'),
    ];
    historyMocks.isHydrated = true;
    rerender(view());

    await waitFor(() => expect(scrolls.scrolled).toContain('newer-batch'));
    expect(scrolls.scrolled).toEqual(['newer-batch']);
  } finally {
    scrolls.restore();
  }
});

function makeHistoryBatch(batchId: string, prompt: string, createdAt: string) {
  return {
    batchId,
    createdAt,
    prompt,
    model: 'gpt-image-2',
    entries: [
      {
        record: {
          id: `${batchId}.png`,
          batchId,
          createdAt,
          prompt,
          model: 'gpt-image-2',
          aspectRatio: '16:9' as const,
          width: 1792,
          height: 1024,
          count: 1,
          resolution: 'standard' as const,
          isPublic: false,
        },
        imageUrl: `/${batchId}.png`,
      },
    ],
    settings: {
      prompt,
      model: 'gpt-image-2',
      count: 1,
      aspectRatio: '16:9' as const,
      resolution: 'standard' as const,
      isPublic: false,
      referenceIds: [],
    },
  };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

async function openHistoryBatch(prompt: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '展开生成历史' }));
  const panel = await screen.findByRole('complementary', { name: '生成历史' });
  await user.click(within(panel).getByRole('button', { name: new RegExp(prompt) }));
}

it('switches to the owning session when a history batch from another session is opened', async () => {
  const scrolls = trackBatchScrolls();
  historyMocks.batches = [
    makeHistoryBatch('other-batch', '雪山日出', '2026-07-30T08:00:00.000Z'),
    makeHistoryBatch('mine-batch', '海边灯塔', '2026-07-29T08:00:00.000Z'),
  ];
  const otherSession = createGenerationSession('雪山日出');
  attachGenerationBatch(otherSession.id, 'other-batch', '雪山日出');
  const currentSession = createGenerationSession('海边灯塔');
  attachGenerationBatch(currentSession.id, 'mine-batch', '海边灯塔');

  try {
    render(
      <MemoryRouter initialEntries={[`/generate?session=${currentSession.id}`]}>
        <ToastProvider>
          <GenerateView />
          <LocationProbe />
        </ToastProvider>
      </MemoryRouter>,
    );
    const results = () => screen.getByRole('region', { name: '本次创作结果' });
    await waitFor(() => expect(results()).toHaveTextContent('海边灯塔'));
    expect(results()).not.toHaveTextContent('雪山日出');
    scrolls.scrolled.length = 0;

    await openHistoryBatch('雪山日出');

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(`session=${otherSession.id}`),
    );
    await waitFor(() => expect(results()).toHaveTextContent('雪山日出'));
    expect(results()).not.toHaveTextContent('海边灯塔');
    await waitFor(() => expect(scrolls.scrolled).toContain('other-batch'));
    expect(scrolls.scrolled.every((batchId) => batchId === 'other-batch')).toBe(true);
  } finally {
    scrolls.restore();
  }
});

it('adds an orphan history batch to the current session when it is opened', async () => {
  const rect = (top: number, bottom: number) =>
    ({ top, bottom, left: 0, right: 0, x: 0, y: top, width: 0, height: bottom - top }) as DOMRect;
  // The opened batch ends at 900px and the create bar starts at 600px.
  const rects = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset.generationBatch === 'orphan-batch') return rect(700, 900);
      if (this.classList.contains('studio-create-bar')) return rect(600, 760);
      return rect(0, 0);
    });
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  historyMocks.batches = [
    makeHistoryBatch('mine-batch', '海边灯塔', '2026-07-30T08:00:00.000Z'),
    makeHistoryBatch('orphan-batch', '旧设备作品', '2026-07-01T08:00:00.000Z'),
  ];
  const currentSession = createGenerationSession('海边灯塔');
  attachGenerationBatch(currentSession.id, 'mine-batch', '海边灯塔');

  try {
    render(
      <MemoryRouter initialEntries={[`/generate?session=${currentSession.id}`]}>
        <ToastProvider>
          <GenerateView />
          <LocationProbe />
        </ToastProvider>
      </MemoryRouter>,
    );
    const results = () => screen.getByRole('region', { name: '本次创作结果' });
    await waitFor(() => expect(results()).toHaveTextContent('海边灯塔'));
    expect(results()).not.toHaveTextContent('旧设备作品');
    scrollTo.mockClear();

    await openHistoryBatch('旧设备作品');

    await waitFor(() => expect(results()).toHaveTextContent('旧设备作品'));
    expect(screen.getByTestId('location')).toHaveTextContent(`session=${currentSession.id}`);
    const stored = JSON.parse(
      window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
    ) as Array<{ id: string; batchIds: string[] }>;
    expect(stored.find((item) => item.id === currentSession.id)?.batchIds).toContain(
      'orphan-batch',
    );
    // It is scrolled to end 24px above the create bar: 900 - (600 - 24).
    await waitFor(() =>
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 324 })),
    );
  } finally {
    rects.mockRestore();
    scrollTo.mockRestore();
  }
});

it('restores an owning session on a bare visit without collecting unowned batches into it', async () => {
  historyMocks.batches = [
    makeHistoryBatch('owned-batch', '海边灯塔', '2026-07-30T08:00:00.000Z'),
    makeHistoryBatch('orphan-batch', '旧设备作品', '2026-07-01T08:00:00.000Z'),
  ];
  const owningSession = createGenerationSession('海边灯塔');
  attachGenerationBatch(owningSession.id, 'owned-batch', '海边灯塔');

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() =>
    expect(screen.getByTestId('location')).toHaveTextContent(`session=${owningSession.id}`),
  );
  // The restore waits for the account's projects, so the results follow a moment later.
  const results = await screen.findByRole('region', { name: '本次创作结果' });
  await waitFor(() => expect(results).toHaveTextContent('海边灯塔'));
  expect(results).not.toHaveTextContent('旧设备作品');
  const stored = JSON.parse(
    window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
  ) as Array<{ id: string; batchIds: string[] }>;
  expect(stored).toHaveLength(1);
  expect(stored[0]?.batchIds).toEqual(['owned-batch']);
});

it('collects only unowned batches into a recovery session when none can be restored', async () => {
  historyMocks.batches = [
    makeHistoryBatch('orphan-new', '雪山日出', '2026-07-30T08:00:00.000Z'),
    makeHistoryBatch('orphan-old', '旧设备作品', '2026-07-01T08:00:00.000Z'),
  ];
  // An unrelated session with no history batches cannot be restored.
  createGenerationSession('空会话');

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('session='));
  const stored = JSON.parse(
    window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
  ) as Array<{ id: string; title: string; batchIds: string[] }>;
  const recovered = stored.find((item) => item.batchIds.length > 0);
  expect(recovered?.batchIds).toEqual(['orphan-old', 'orphan-new']);
  expect(stored.find((item) => item.title === '空会话')?.batchIds).toEqual([]);
  expect(screen.getByTestId('location')).toHaveTextContent(`session=${recovered?.id}`);
});

it('names a recovery session after its newest creation rather than a text fix', async () => {
  historyMocks.batches = [
    makeHistoryBatch(
      'fix',
      '请只修改图中的文字，画面保持不变：把“雪山”重写一遍。',
      '2026-07-30T09:00:00.000Z',
    ),
    makeHistoryBatch('orphan', '雪山日出', '2026-07-30T08:00:00.000Z'),
  ];

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('session='));
  const stored = JSON.parse(
    window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
  ) as Array<{ title: string; batchIds: string[] }>;
  expect(stored.find((item) => item.batchIds.length > 0)?.title).toBe('雪山日出');
});

const SET_POSTER = '竖版主海报，标题“山柚观音”';
const SET_SQUARE = '方图，写“冷泡上新”';

function setSettings(prompt: string): GenerationSettingsSnapshot {
  return {
    prompt,
    model: 'gpt-image-2',
    count: 1,
    aspectRatio: '16:9',
    resolution: 'standard',
    isPublic: false,
    referenceIds: [],
  };
}

/** A request the Agent made into a set on its canvas: a poster, then a square. */
function setTurn(overrides: Partial<AgentTurn> = {}): AgentTurn {
  return {
    id: 'set-turn',
    createdAt: '2026-11-20T08:00:00.000Z',
    brief: '山柚观音上新，出一套物料',
    references: [],
    status: 'done',
    planTitle: '山柚观音上新',
    plan: {
      skillLabel: '活动海报',
      steps: [
        { label: '主海报', settings: setSettings(SET_POSTER) },
        { label: '方图', settings: setSettings(SET_SQUARE) },
      ],
    },
    started: 2,
    failed: 0,
    batchIds: ['set-poster'],
    batchLabels: { 'set-poster': '主海报' },
    notes: [],
    userId: 'user-a',
    ...overrides,
  };
}

function sessionsStored() {
  return JSON.parse(
    window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
  ) as Array<{ id: string; title: string; batchIds: string[] }>;
}

it('goes back to a project made on this page, never a canvas project, on a bare visit', async () => {
  historyMocks.batches = [
    makeHistoryBatch('canvas-batch', SET_POSTER, '2026-07-30T09:00:00.000Z'),
    makeHistoryBatch('plain-batch', '海边灯塔', '2026-07-30T08:00:00.000Z'),
  ];
  const plain = createGenerationSession('海边灯塔');
  attachGenerationBatch(plain.id, 'plain-batch', '海边灯塔');
  const canvas = createGenerationSession('山柚观音上新');
  attachGenerationBatch(canvas.id, 'canvas-batch', SET_POSTER);
  addAgentTurn(
    canvas.id,
    setTurn({ batchIds: ['canvas-batch'], batchLabels: { 'canvas-batch': '主海报' } }),
  );
  // The canvas made the last picture, so its project is the one remembered.
  rememberGenerationSession('user-a', canvas.id);

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() =>
    expect(screen.getByTestId('location')).toHaveTextContent(`session=${plain.id}`),
  );
  const results = await screen.findByRole('region', { name: '本次创作结果' });
  await waitFor(() => expect(results).toHaveTextContent('海边灯塔'));
  expect(results).not.toHaveTextContent('山柚观音');
});

it('passes over a project the server keeps as a canvas project on a bare visit', async () => {
  historyMocks.batches = [
    makeHistoryBatch('canvas-batch', SET_POSTER, '2026-07-30T09:00:00.000Z'),
    makeHistoryBatch('plain-batch', '海边灯塔', '2026-07-30T08:00:00.000Z'),
  ];
  const plain = createGenerationSession('海边灯塔');
  attachGenerationBatch(plain.id, 'plain-batch', '海边灯塔');
  // Its conversation is on the server only, not yet fetched into this browser.
  projectsApiMocks.projects = [
    {
      id: 'server-canvas',
      title: '山柚观音上新',
      createdAt: '2026-07-30T09:00:00.000Z',
      updatedAt: '2026-07-30T09:30:00.000Z',
      batchIds: ['canvas-batch'],
      tasks: [],
      turnCount: 2,
    },
  ];
  rememberGenerationSession('user-a', 'server-canvas');

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() =>
    expect(screen.getByTestId('location')).toHaveTextContent(`session=${plain.id}`),
  );
});

it('gathers only pictures no project holds into a recovery session, never a canvas project’s', async () => {
  historyMocks.batches = [
    makeHistoryBatch('canvas-batch', SET_POSTER, '2026-07-30T09:00:00.000Z'),
    makeHistoryBatch('orphan-batch', '旧设备作品', '2026-07-01T08:00:00.000Z'),
  ];
  const canvas = createGenerationSession('山柚观音上新');
  attachGenerationBatch(canvas.id, 'canvas-batch', SET_POSTER);
  addAgentTurn(
    canvas.id,
    setTurn({ batchIds: ['canvas-batch'], batchLabels: { 'canvas-batch': '主海报' } }),
  );

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('session='));
  const recovered = sessionsStored().find((item) => item.id !== canvas.id);
  expect(recovered?.batchIds).toEqual(['orphan-batch']);
  expect(screen.getByTestId('location')).toHaveTextContent(`session=${recovered?.id}`);
  expect(sessionsStored().find((item) => item.id === canvas.id)?.batchIds).toEqual([
    'canvas-batch',
  ]);
});

it('stays on an empty page on a bare visit when only canvas projects hold pictures', async () => {
  historyMocks.batches = [makeHistoryBatch('canvas-batch', SET_POSTER, '2026-07-30T09:00:00.000Z')];
  const canvas = createGenerationSession('山柚观音上新');
  attachGenerationBatch(canvas.id, 'canvas-batch', SET_POSTER);
  addAgentTurn(
    canvas.id,
    setTurn({ batchIds: ['canvas-batch'], batchLabels: { 'canvas-batch': '主海报' } }),
  );
  rememberGenerationSession('user-a', canvas.id);

  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
        <LocationProbe />
      </ToastProvider>
    </MemoryRouter>,
  );

  // The canvas project is no longer the one to go back to.
  await waitFor(() => expect(getRememberedGenerationSession('user-a')).toBeNull());
  expect(screen.getByTestId('location').textContent).toBe('');
  expect(screen.getByRole('heading', { name: '开始你的创作' })).toBeInTheDocument();
  expect(sessionsStored().map((item) => item.id)).toEqual([canvas.id]);
});

it('fixes wrong text by regenerating from the image with an edit prompt', async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 })),
    ),
  );
  try {
    const prompt = '奶茶价目牌，写“中杯16元”';
    historyMocks.batches = [
      {
        batchId: 'text-batch',
        createdAt: '2026-10-28T08:00:00.000Z',
        prompt,
        model: 'gpt-image-2',
        entries: [
          {
            record: {
              id: 'text-result.png',
              batchId: 'text-batch',
              createdAt: '2026-10-28T08:00:00.000Z',
              prompt,
              model: 'gpt-image-2',
              aspectRatio: '16:9',
              width: 1792,
              height: 1024,
              count: 1,
              resolution: 'standard',
              isPublic: false,
              textCheck: {
                status: 'issues',
                segments: [{ text: '中杯16元', found: '中杯15元', ok: false }],
              },
            },
            imageUrl: '/text-result.png',
          },
        ],
        settings: {
          prompt,
          model: 'gpt-image-2',
          count: 1,
          aspectRatio: '16:9',
          resolution: 'standard',
          isPublic: false,
          referenceIds: [],
        },
      },
    ];
    const session = createGenerationSession('文字修正');
    attachGenerationBatch(session.id, 'text-batch', prompt);
    render(
      <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
        <ToastProvider>
          <GenerateView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('“中杯16元”被写成了“中杯15元”')).toBeInTheDocument();
    // The hover actions belong to the image, so they never cover the text check below it.
    const media = screen
      .getByRole('button', { name: '下载图片' })
      .closest('.session-result__media');
    expect(media).not.toBeNull();
    expect(media).not.toContainElement(screen.getByRole('button', { name: '修正文字' }));
    await user.click(screen.getByRole('button', { name: '修正文字' }));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    const request = generation.generate.mock.calls[0]?.[0] as {
      prompt: string;
      count: number;
      aspectRatio: string;
      model: string;
      referenceFiles?: File[];
    };
    expect(request.prompt).toContain('把“中杯15元”改为“中杯16元”');
    expect(request).toMatchObject({ count: 1, aspectRatio: '16:9', model: 'gpt-image-2' });
    expect(request.referenceFiles).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

/** What the generate endpoint gives back for one picture. */
function generatedBatch(batchId: string, prompt: string) {
  return {
    batchId,
    aspectRatio: '16:9' as const,
    generationMode: 'text-to-image' as const,
    entries: [
      {
        record: {
          id: `${batchId}.png`,
          batchId,
          createdAt: '2026-11-20T09:00:00.000Z',
          prompt,
          model: 'gpt-image-2',
          aspectRatio: '16:9' as const,
          width: 1792,
          height: 1024,
          count: 1,
          resolution: 'standard' as const,
          isPublic: false,
          isFavorite: false,
        },
        imageUrl: `/${batchId}.png`,
      },
    ],
  };
}

/** The set the Agent canvas frames for a project, made of these batches. */
function canvasSet(
  sessionId: string,
  batches: ReadonlyArray<{ batchId: string; createdAt?: string; entries: FeedItem['entries'] }>,
) {
  const feed = batches.map(
    (batch): FeedItem => ({
      id: batch.batchId,
      createdAt: batch.createdAt ?? '2026-11-20T09:00:00.000Z',
      entries: batch.entries,
      settings: setSettings(batch.entries[0]?.record.prompt ?? ''),
    }),
  );
  return agentSets(getAgentConversations()[sessionId] ?? [], feed)[0];
}

function withWrongText(batch: ReturnType<typeof makeHistoryBatch>) {
  return {
    ...batch,
    entries: batch.entries.map((entry) => ({
      ...entry,
      record: {
        ...entry.record,
        textCheck: {
          status: 'issues' as const,
          segments: [{ text: '山柚观音', found: '山柚现音', ok: false }],
        },
      },
    })),
  };
}

it('makes a text fix of a canvas set’s picture the picture its set delivers', async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 })),
    ),
  );
  historyMocks.batches = [
    withWrongText(makeHistoryBatch('set-poster', SET_POSTER, '2026-11-20T08:01:00.000Z')),
  ];
  const session = createGenerationSession('山柚观音上新');
  attachGenerationBatch(session.id, 'set-poster', SET_POSTER);
  addAgentTurn(session.id, setTurn());
  const fix = generatedBatch('set-poster-fix', '请只修改图中的文字');
  generation.generate.mockResolvedValueOnce(fix);
  render(
    <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  // The tools wait until the project is known to be ready.
  const fixButton = await screen.findByRole('button', { name: '修正文字' });
  await waitFor(() => expect(fixButton).toBeEnabled());
  await user.click(fixButton);

  await waitFor(() =>
    expect(getAgentConversations()[session.id]?.[0]?.redraws).toEqual({
      'set-poster-fix': 'set-poster.png',
    }),
  );
  const set = canvasSet(session.id, [...historyMocks.batches, fix]);
  expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
    ['set-poster-fix.png', '主海报'],
  ]);
});

it('keeps a canvas set’s piece in its set when its prompt is edited here', async () => {
  const user = userEvent.setup();
  historyMocks.batches = [makeHistoryBatch('set-poster', SET_POSTER, '2026-11-20T08:01:00.000Z')];
  const session = createGenerationSession('山柚观音上新');
  attachGenerationBatch(session.id, 'set-poster', SET_POSTER);
  addAgentTurn(session.id, setTurn());
  const editedPrompt = '竖版主海报，标题“山柚观音”，背景换成雪山';
  const edited = generatedBatch('set-poster-edited', editedPrompt);
  generation.generate.mockResolvedValueOnce(edited);
  const { container } = render(
    <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  const batch = await waitFor(() => {
    const element = container.querySelector<HTMLElement>('[data-generation-batch="set-poster"]');
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });

  const edit = within(batch).getByRole('button', { name: '编辑提示词' });
  await waitFor(() => expect(edit).toBeEnabled());
  await user.click(edit);
  const draft = within(batch).getByRole('textbox', { name: '编辑生成提示词' });
  await user.clear(draft);
  await user.type(draft, editedPrompt);
  await user.click(within(batch).getByRole('button', { name: '修改' }));

  await waitFor(() =>
    expect(getAgentConversations()[session.id]?.[0]).toMatchObject({
      batchIds: ['set-poster-edited'],
      batchLabels: { 'set-poster-edited': '主海报' },
    }),
  );
  // The edited batch replaced the old one on the server.
  expect(historyMocks.removeBatch).toHaveBeenCalledWith('set-poster');
  const set = canvasSet(session.id, [edited]);
  expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
    ['set-poster-edited.png', '主海报'],
  ]);
});

it('adds a canvas set’s failed piece to its set once it is retried here', async () => {
  const user = userEvent.setup();
  historyMocks.batches = [makeHistoryBatch('set-poster', SET_POSTER, '2026-11-20T08:01:00.000Z')];
  const session = createGenerationSession('山柚观音上新');
  attachGenerationBatch(session.id, 'set-poster', SET_POSTER);
  attachGenerationBatch(session.id, 'pending-square', SET_SQUARE);
  upsertGenerationTask(session.id, {
    id: 'pending-square',
    createdAt: '2026-11-20T08:02:00.000Z',
    settings: setSettings(SET_SQUARE),
    error: '上游超时',
  });
  addAgentTurn(session.id, setTurn({ failed: 1 }));
  const square = generatedBatch('set-square', SET_SQUARE);
  generation.generate.mockResolvedValueOnce(square);
  render(
    <MemoryRouter initialEntries={[`/generate?session=${session.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const retry = await screen.findByRole('button', { name: '重试' });
  await waitFor(() => expect(retry).toBeEnabled());
  await user.click(retry);

  await waitFor(() =>
    expect(getAgentConversations()[session.id]?.[0]).toMatchObject({
      batchIds: ['set-poster', 'set-square'],
      batchLabels: { 'set-poster': '主海报', 'set-square': '方图' },
      failed: 0,
    }),
  );
  const set = canvasSet(session.id, [...historyMocks.batches, square]);
  expect(set?.finals.map(({ key, label }) => [key, label])).toEqual([
    ['set-poster.png', '主海报'],
    ['set-square.png', '方图'],
  ]);
});

it('reads a canvas project from the server before its pictures’ tools change its set', async () => {
  const user = userEvent.setup();
  historyMocks.batches = [makeHistoryBatch('set-poster', SET_POSTER, '2026-11-20T08:01:00.000Z')];
  const project = {
    id: 'canvas-project',
    title: '山柚观音上新',
    createdAt: '2026-11-20T08:00:00.000Z',
    updatedAt: '2026-11-20T08:30:00.000Z',
    batchIds: ['set-poster'],
    tasks: [],
    turnCount: 1,
  };
  projectsApiMocks.projects = [project];
  // What this browser kept from an earlier visit, before the project was worked on elsewhere.
  addAgentTurn(project.id, setTurn());
  replaceCanvasLayout(project.id, { 'set-poster.png': { x: 0, y: 0 } });
  const detail = deferred<unknown>();
  projectsApiMocks.fetchProject.mockReturnValueOnce(detail.promise);
  const editedPrompt = '竖版主海报，标题“山柚观音”，背景换成雪山';
  generation.generate.mockResolvedValueOnce(generatedBatch('set-poster-edited', editedPrompt));
  const { container } = render(
    <MemoryRouter initialEntries={[`/generate?session=${project.id}`]}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  const batch = await waitFor(() => {
    const element = container.querySelector<HTMLElement>('[data-generation-batch="set-poster"]');
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });

  // Until the server's copy is in, the tools that would change the set wait.
  expect(within(batch).getByRole('button', { name: '编辑提示词' })).toBeDisabled();
  expect(projectsApiMocks.fetchProject).toHaveBeenCalledWith(project.id);
  await act(async () => {
    detail.resolve({
      project,
      turns: [setTurn({ notes: ['在另一台设备上调整过'] })],
      positions: { 'set-poster.png': { x: 480, y: 260 } },
    });
    await detail.promise;
  });
  const edit = within(batch).getByRole('button', { name: '编辑提示词' });
  await waitFor(() => expect(edit).toBeEnabled());
  await user.click(edit);
  const draft = within(batch).getByRole('textbox', { name: '编辑生成提示词' });
  await user.clear(draft);
  await user.type(draft, editedPrompt);
  await user.click(within(batch).getByRole('button', { name: '修改' }));

  // What is saved is the server's copy with the change, not the one this browser kept.
  await waitFor(
    () =>
      expect(projectsApiMocks.saveProjectTurn).toHaveBeenLastCalledWith(
        project.id,
        expect.objectContaining({
          batchIds: ['set-poster-edited'],
          notes: ['在另一台设备上调整过'],
        }),
      ),
    { timeout: 3000 },
  );
  await waitFor(
    () =>
      expect(projectsApiMocks.saveProjectNodes).toHaveBeenLastCalledWith(
        project.id,
        expect.objectContaining({ 'set-poster-edited.png': { x: 480, y: 260 } }),
      ),
    { timeout: 3000 },
  );
});

const teamRecommendation = {
  record: {
    id: 'team-poster.png',
    createdAt: '2026-10-28T00:00:00.000Z',
    prompt: '周年庆海报，红金配色',
    model: 'gpt-image-2',
    aspectRatio: '3:4' as const,
    width: 1024,
    height: 1360,
    isPublic: false,
    isShared: true,
  },
  ownerName: 'alice',
  reason: '同为海报',
};

it('offers similar teammate work above the composer and reuses its prompt', async () => {
  const user = userEvent.setup();
  recommendationMocks.items = [teamRecommendation];
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '周年庆海报');
  await user.click(await screen.findByRole('button', { name: '有 1 个相似作品' }));
  const panel = await screen.findByRole('region', { name: '大家做过的相似作品' });
  await user.click(within(panel).getByRole('button', { name: '用这个提示词' }));

  expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent(
    '周年庆海报，红金配色',
  );
  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('3:4');
});

it('keeps similar work folded behind its count until asked for, and hides it while generating', async () => {
  const user = userEvent.setup();
  recommendationMocks.items = [teamRecommendation];
  const { rerender } = render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '周年庆海报');

  // Folded, it only takes the count in the AI strip, so the dock stays short.
  const toggle = await screen.findByRole('button', { name: '有 1 个相似作品' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();

  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('region', { name: '大家做过的相似作品' })).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '关闭相似作品' }));
  expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();
  expect(toggle).toHaveAttribute('aria-expanded', 'false');

  generation.isLoading = true;
  rerender(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );
  expect(recommendationMocks.calls.at(-1)?.enabled).toBe(false);
});

it('suggests 2K for a text-heavy prompt and switches the resolution', async () => {
  const user = userEvent.setup();
  imageApiKeyMocks.status = { configured: false, highResConfigured: true };
  render(
    <MemoryRouter
      initialEntries={[
        `/generate?prompt=${encodeURIComponent('主标题“周年庆典”，副标题“全场第二件半价”，底部写“活动时间 11月1日至11月7日”')}`,
      ]}
    >
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(await screen.findByRole('button', { name: '切换到 2K' }));

  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('2K');
  expect(screen.queryByRole('button', { name: '切换到 2K' })).not.toBeInTheDocument();
});

it('keeps an unsent prompt through a remount and forgets it once it is generated', async () => {
  const user = userEvent.setup();
  const renderWorkspace = () =>
    render(
      <MemoryRouter initialEntries={['/generate']}>
        <ToastProvider>
          <GenerateView />
        </ToastProvider>
      </MemoryRouter>,
    );

  const first = renderWorkspace();
  await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '雨夜建筑');
  first.unmount();

  const second = renderWorkspace();
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent('雨夜建筑'),
  );

  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await screen.findByRole('button', { name: '查看图片：雨夜建筑' });
  second.unmount();

  renderWorkspace();
  expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent('');
});

it('makes single pictures only: no modes to switch, and a prompt stays on this page', async () => {
  const user = userEvent.setup();
  const seen: { pathname: string | null } = { pathname: null };
  function PathProbe() {
    seen.pathname = useLocation().pathname;
    return null;
  }
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <PathProbe />
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  // The Agent plans whole sets on its own canvas, which the sidebar opens.
  expect(screen.queryByRole('group', { name: '创作模式' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Agent 模式' })).not.toBeInTheDocument();
  await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '晨雾里的灯塔');
  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() =>
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '晨雾里的灯塔' }),
    ),
  );
  expect(seen.pathname).toBe('/generate');
});

it('makes single pictures only: no skill library, and "/" offers no skills', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  // Skills make whole sets, which the Agent canvas plans; this page has none to pick.
  expect(screen.queryByRole('button', { name: '技能库' })).not.toBeInTheDocument();
  const composer = screen.getByRole('textbox', { name: '图像提示词' });
  await user.type(composer, '/');
  expect(screen.queryByText('Skills')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^电商主图/ })).not.toBeInTheDocument();
  // Nor the composer's own demo skills, which it falls back to without a list.
  expect(screen.queryByRole('button', { name: /^Ads Explorer/ })).not.toBeInTheDocument();

  // A skill typed by hand is words like any other, for one picture.
  await user.type(composer, '电商主图 山川绿茶');
  await user.click(screen.getByRole('button', { name: '生成图片' }));
  await waitFor(() =>
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '/电商主图 山川绿茶' }),
    ),
  );
  expect(generation.generate).toHaveBeenCalledTimes(1);
  expect(skillsApiMocks.fetchSkillForms).not.toHaveBeenCalled();
  expect(skillsApiMocks.planSkill).not.toHaveBeenCalled();
});

it('makes images only their maker can see once that is chosen', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  await user.click(
    within(screen.getByRole('group', { name: '可见范围' })).getByRole('menuitemradio', {
      name: '仅自己可见',
    }),
  );
  await user.keyboard('{Escape}');
  await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '私密草图');
  await user.click(screen.getByRole('button', { name: '生成图片' }));

  await waitFor(() =>
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '私密草图', isShared: false }),
    ),
  );
});

it('keeps the quota beside the send button', () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  expect(screen.getByLabelText('积分').closest('.agent-chat-input__submit-note')).not.toBeNull();
  expect(container.querySelector('.generation-controls-tail')).toBeNull();
});

it('shows only the progress beside the send button while a generation runs', () => {
  generation.isLoading = true;
  const { container } = render(
    <MemoryRouter initialEntries={['/generate']}>
      <ToastProvider>
        <GenerateView />
      </ToastProvider>
    </MemoryRouter>,
  );

  const note = container.querySelector('.agent-chat-input__submit-note');
  expect(note?.querySelector('.studio-toolbar-status')).toHaveAttribute('data-active', 'true');
  // The quota comes back when the run ends, so the toolbar keeps its width meanwhile.
  expect(screen.queryByLabelText('积分')).not.toBeInTheDocument();
});
