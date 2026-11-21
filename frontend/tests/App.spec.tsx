import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ImagesApi from '@/services/api/imagesApi';

const generation = vi.hoisted(() => ({
  generate: vi.fn(),
  cancel: vi.fn(),
}));

const quotaMocks = vi.hoisted(() => ({
  checkIn: vi.fn().mockResolvedValue({
    total: 25,
    remaining: 21,
    checkedInToday: true,
    dailyCheckInReward: 5,
    claimed: true,
  }),
}));

const historyMocks = vi.hoisted(() => ({
  batches: [] as unknown[],
}));

const authMocks = vi.hoisted(
  (): {
    user: {
      id: string;
      email: string;
      username: string;
      isAdmin: boolean;
    } | null;
    isAuthenticated: boolean;
    isLoading: boolean;
  } => ({
    user: {
      id: 'admin',
      email: 'admin@example.com',
      username: 'admin',
      isAdmin: true,
    },
    isAuthenticated: true,
    isLoading: false,
  }),
);

// The server keeps no projects unless a test lists some, and takes whatever is saved.
const projectMocks = vi.hoisted(() => ({
  list: [] as unknown[],
  /** When set, the list is answered only once this resolves. */
  pending: null as Promise<unknown[]> | null,
}));
vi.mock('@/services/api/projectsApi', () => ({
  fetchProjects: () => projectMocks.pending ?? Promise.resolve(projectMocks.list),
  fetchProject: () => Promise.resolve(null),
  saveProject: () => Promise.resolve(),
  saveProjectTurn: () => Promise.resolve(),
  saveProjectNodes: () => Promise.resolve(),
  deleteProject: () => Promise.resolve(),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: authMocks.user,
    isAuthenticated: authMocks.isAuthenticated,
    isLoading: authMocks.isLoading,
    isAdmin: true,
    refreshProfile: vi.fn(),
    signInWithGoogle: vi.fn(),
    signInWithUsername: vi.fn(),
    signUpWithUsername: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock('@/hooks/useImageQuota', () => ({
  useImageQuota: () => ({
    quota: {
      total: 20,
      remaining: 16,
      checkedInToday: false,
      dailyCheckInReward: 5,
    },
    isLoading: false,
    error: null,
    refresh: vi.fn(),
    checkIn: quotaMocks.checkIn,
  }),
}));

vi.mock('@/hooks/useImageApiKey', () => ({
  useImageApiKey: () => ({
    status: { configured: false },
    isLoading: false,
    isMutating: false,
    error: null,
    refresh: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}));

vi.mock('@/hooks/useImageGeneration', () => ({
  useImageGeneration: () => ({
    isLoading: false,
    error: null,
    statusMessage: '准备生成',
    generate: generation.generate,
    cancel: generation.cancel,
  }),
}));

const recommendationMocks = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock('@/hooks/useTeamRecommendations', () => ({
  useTeamRecommendations: () => ({ items: recommendationMocks.items }),
}));

const showcaseMocks = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock('@/hooks/useTeamShowcase', () => ({
  useTeamShowcase: () => showcaseMocks.items,
}));

const promptMocks = vi.hoisted(() => ({
  enhancePrompt: vi.fn((prompt: string) => Promise.resolve(`${prompt}，霓虹倒影，电影级广角构图`)),
}));

vi.mock('@/services/api/promptApi', () => ({ enhancePrompt: promptMocks.enhancePrompt }));

const skillMocks = vi.hoisted(() => ({
  fetchSkillForms: vi.fn(),
  planSkill: vi.fn(),
  selectSkillForBrief: vi.fn(),
  planFreely: vi.fn(),
}));
vi.mock('@/services/api/skillsApi', () => ({
  fetchSkillForms: skillMocks.fetchSkillForms,
  planSkill: skillMocks.planSkill,
  selectSkillForBrief: skillMocks.selectSkillForBrief,
  planFreely: skillMocks.planFreely,
}));

// A skill's pictures are uploaded once, before it is planned; each comes back with an id.
const imageMocks = vi.hoisted(() => ({ uploadReferenceImages: vi.fn() }));
vi.mock('@/services/api/imagesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof ImagesApi>()),
  uploadReferenceImages: imageMocks.uploadReferenceImages,
}));

vi.mock('@/hooks/useImageHistory', () => ({
  useImageHistory: () => ({
    records: [],
    entries: [],
    batches: historyMocks.batches,
    isHydrated: true,
    isHydrating: false,
    hydrateError: null,
    refresh: vi.fn(),
    add: vi.fn(),
    remove: vi.fn(),
    removeWithUndo: vi.fn(() => () => true),
    pendingRemovalIds: [],
    removeBatch: vi.fn(),
    getEntry: vi.fn(),
    getBatch: vi.fn(),
  }),
}));

vi.mock('@/hooks/useAdminUsers', () => ({
  useAdminUsers: () => ({
    users: [],
    isLoading: false,
    error: null,
    refresh: vi.fn().mockResolvedValue(undefined),
    createUser: vi.fn(),
    updateQuota: vi.fn(),
    removeUser: vi.fn(),
  }),
}));

import { App } from '@/App';
import { ToastProvider } from '@/components/common/ToastProvider';
import {
  CREATION_TEMPLATES,
  orderTemplatesWithAnimeLast,
  TEMPLATE_SHORTCUT_CATEGORIES,
} from '@/data/creationTemplates';
import { addAgentTurn, resetAgentConversationsForTests } from '@/hooks/useAgentConversation';
import { closeAuthModal } from '@/hooks/useAuthModal';
import {
  attachGenerationBatch,
  createGenerationSession,
  getGenerationSessions,
  rememberGenerationSession,
  resetGenerationSessionsForTests,
} from '@/hooks/useGenerationSessions';
import { resetProjectSyncForTests } from '@/hooks/useProjectSync';
import { ImageApiError } from '@/services/api/httpClient';

/** Less common skills are not on the Discover page; they are picked by typing "/". */
async function pickSkillBySlash(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.type(await screen.findByRole('textbox', { name: '首页创作提示词' }), `/${label}`);
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${label}`) }));
}

const SKILL_FORMS = [
  {
    id: 'ecommerce',
    label: '电商主图',
    description: '填商品和卖点，一次出主图、场景图和卖点图',
    reference: 'optional',
    referenceLabel: '商品图（上传后保留商品原样）',
    fields: [
      { id: 'product', label: '商品名称', kind: 'text', required: true, maxLength: 30 },
      { id: 'points', label: '卖点', kind: 'list', maxItems: 3, maxLength: 16 },
      {
        id: 'style',
        label: '风格',
        kind: 'choice',
        options: ['简约白底', '节日促销'],
        defaultValue: '简约白底',
      },
    ],
    outputs: [
      { id: 'main', label: '主图' },
      { id: 'points', label: '卖点图' },
    ],
  },
  {
    id: 'poster',
    label: '活动海报',
    description: '填活动信息，一次出竖版海报、朋友圈方图和横幅',
    reference: 'optional',
    fields: [{ id: 'title', label: '主标题', kind: 'text', required: true, maxLength: 12 }],
    outputs: [{ id: 'portrait', label: '竖版海报' }],
  },
  {
    id: 'background',
    label: '商品换背景',
    description: '上传商品图，商品原样不动，一次出三种构图的新背景',
    reference: 'required',
    referenceLabel: '商品图',
    fields: [{ id: 'scene', label: '新背景', kind: 'text', required: true, maxLength: 40 }],
    outputs: [{ id: 'front', label: '原角度' }],
  },
  {
    // Two things it must be told: the home page checks only that something is written, and
    // the server reads the brief for both.
    id: 'report',
    label: '汇报封面',
    description: '填主题和章节，一次出封面、目录页和章节过渡页',
    reference: 'none',
    fields: [
      {
        id: 'title',
        label: '汇报主题',
        kind: 'text',
        required: true,
        maxLength: 20,
        placeholder: '如：2026 年度经营汇报',
      },
      {
        id: 'sections',
        label: '章节',
        kind: 'list',
        required: true,
        maxItems: 5,
        maxLength: 12,
        placeholder: '如：市场拓展',
      },
      {
        id: 'owner',
        label: '部门或汇报人',
        kind: 'text',
        maxLength: 16,
        placeholder: '如：战略策划团队',
      },
      {
        id: 'style',
        label: '风格',
        kind: 'choice',
        options: ['科技蓝', '商务深色', '简约白'],
        defaultValue: '科技蓝',
      },
    ],
    outputs: [
      { id: 'cover', label: '封面' },
      { id: 'contents', label: '目录页' },
      { id: 'divider', label: '章节过渡页' },
    ],
  },
];

type TestRouteEntry =
  | string
  | { pathname: string; search?: string; state?: Record<string, unknown> | null };

function LocationProbe() {
  const location = useLocation();
  return (
    <output aria-label="当前路由" data-has-state={location.state === null ? 'false' : 'true'}>
      {`${location.pathname}${location.search}`}
    </output>
  );
}

function mockHistoryBatch(batchId: string, prompt: string) {
  return {
    batchId,
    createdAt: '2026-08-29T08:00:00.000Z',
    prompt,
    model: 'gpt-image-2',
    entries: [
      {
        record: {
          id: `${batchId}.png`,
          batchId,
          createdAt: '2026-08-29T08:00:00.000Z',
          prompt,
          model: 'gpt-image-2',
          aspectRatio: '16:9',
          width: 1792,
          height: 1024,
          count: 1,
          resolution: 'standard',
          isPublic: false,
          isFavorite: false,
        },
        imageUrl: `/${batchId}.png`,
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
  };
}

function renderRoute(entry: TestRouteEntry) {
  return render(<RouteFixture entry={entry} />);
}

function RouteFixture({ entry }: { entry: TestRouteEntry }) {
  return (
    <MemoryRouter initialEntries={[entry]}>
      <LocationProbe />
      <ToastProvider>
        <App />
      </ToastProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  projectMocks.list = [];
  projectMocks.pending = null;
  resetProjectSyncForTests();
  resetGenerationSessionsForTests();
  resetAgentConversationsForTests();
  authMocks.user = {
    id: 'admin',
    email: 'admin@example.com',
    username: 'admin',
    isAdmin: true,
  };
  authMocks.isAuthenticated = true;
  authMocks.isLoading = false;
  historyMocks.batches = [];
  skillMocks.fetchSkillForms.mockResolvedValue(SKILL_FORMS);
  imageMocks.uploadReferenceImages.mockImplementation((files: File[]) =>
    Promise.resolve(
      files.map((file, index) => ({
        id: `ref-${index}`,
        filename: file.name,
        mime: file.type,
        size: file.size,
      })),
    ),
  );
  recommendationMocks.items = [];
  showcaseMocks.items = [];
  generation.generate.mockResolvedValue({
    batchId: 'landing-batch',
    aspectRatio: '16:9',
    generationMode: 'text-to-image',
    entries: [
      {
        record: {
          id: 'landing-result.png',
          batchId: 'landing-batch',
          createdAt: '2026-08-03T08:00:00.000Z',
          prompt: '雨夜的未来城市',
          model: 'gpt-image-2',
          aspectRatio: '16:9',
          width: 1792,
          height: 1024,
          count: 2,
          resolution: 'standard',
          isPublic: true,
          isFavorite: false,
        },
        imageUrl: '/landing-result.png',
      },
    ],
  });
});

describe('React application routes', () => {
  it('shows template cards as small thumbnails and falls back to the original', async () => {
    renderRoute('/templates');

    const [image] = await screen.findAllByRole('img', { name: /示例$/ });
    const original = image?.getAttribute('src')?.replace('/thumbs/', '/') ?? '';
    expect(image).toHaveAttribute('src', expect.stringMatching(/\/thumbs\/[^/]+\.webp$/));
    // Every card is one column wide, which the thumbnail covers: no card asks for the original.
    expect(image).not.toHaveAttribute('srcset');

    if (image) fireEvent.error(image);
    expect(image?.getAttribute('src')).toMatch(/\/media\/templates\/[^/]+\/[^/]+\.\w+$/);
    expect(image?.getAttribute('src')).not.toContain('/thumbs/');
    expect(original).toContain('/media/templates/');
  });

  it('names templates in Chinese only, while their English titles still find them', async () => {
    const user = userEvent.setup();
    renderRoute('/templates');

    const card = await screen.findByRole('button', { name: '预览模板：亲自然生物科技实验室' });
    expect(card).not.toHaveTextContent('Biophilic Biotech Lab');

    // The English title still finds the template.
    await user.type(screen.getByRole('searchbox', { name: '搜索创作模板' }), 'Biophilic');
    expect(screen.getAllByRole('button', { name: /预览模板：/ })).toHaveLength(1);
  });

  it('places creation templates between generation and assets in the landing navigation', async () => {
    const { container } = renderRoute('/');
    const navigation = within(await screen.findByRole('navigation', { name: '首页导航' }));
    const productLinks = navigation
      .getAllByRole('link')
      .map((link) => link.textContent)
      .filter((label) => ['发现', '生图', '创作模板', '资产'].includes(label ?? ''));

    expect(productLinks).toEqual(['发现', '生图', '创作模板', '资产']);
    expect(navigation.getByRole('link', { name: '创作模板' })).toHaveAttribute(
      'href',
      '/templates',
    );
    expect(container.querySelector('.landing-navigation-shell')).toHaveStyle({
      '--sidebar-width': '15.625rem',
      '--sidebar-width-icon': '6.875rem',
    });
    expect(container.querySelector(".landing-sidebar [data-sidebar='separator']")).toBeNull();
  });

  it('carries the 贝尔灵画 wordmark in the sidebar and the phone header', async () => {
    renderRoute('/');
    const brandLinks = await screen.findAllByRole('link', { name: '贝尔灵画首页' });

    expect(brandLinks.length).toBeGreaterThan(0);
    for (const link of brandLinks) expect(link).toHaveTextContent('贝尔灵画');
    expect(screen.queryByText('Nebulens')).toBeNull();
  });

  it('turns the composer into skill mode from a capsule and leaves it again', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    await pickSkillBySlash(user, '电商主图');
    const bar = await screen.findByRole('group', { name: '技能：电商主图' });

    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).toHaveTextContent('电商主图');
    expect(within(bar).getByLabelText('将生成')).toHaveTextContent('主图');
    await user.click(within(bar).getByRole('button', { name: /试试：山川明前绿茶/u }));
    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).toHaveTextContent(
      '山川明前绿茶',
    );
    expect(within(bar).queryByRole('button', { name: /试试：/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '电商主图' })).not.toBeInTheDocument();

    await user.click(within(bar).getByRole('button', { name: '退出技能：电商主图' }));

    expect(screen.queryByRole('group', { name: '技能：电商主图' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).not.toHaveTextContent(
      '电商主图',
    );
  });

  it('starts a skill from its chip under the composer, with no second row inside the input', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    const chips = await screen.findByRole('navigation', { name: '快捷技能' });
    await user.click(within(chips).getByRole('button', { name: '分镜脚本' }));

    expect(await screen.findByRole('group', { name: '技能：分镜脚本' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).toHaveTextContent('分镜脚本');
    expect(screen.queryByRole('group', { name: '常用技能' })).not.toBeInTheDocument();
  });

  it('asks for the image a reference-based skill works from before handing it to the canvas', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    await pickSkillBySlash(user, '商品换背景');
    const bar = await screen.findByRole('group', { name: '技能：商品换背景' });
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '海边礁石');

    expect(within(bar).getByText('需附商品图')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '用「商品换背景」开始规划' }));

    expect(await screen.findByText('请先上传商品图。')).toBeInTheDocument();
    // Nothing is handed over: the page stays, and no empty project is made.
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/$/);
    expect(getGenerationSessions()).toEqual([]);
    expect(skillMocks.planSkill).not.toHaveBeenCalled();
  });

  it('asks for what a skill must be told before handing it to the canvas', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    await pickSkillBySlash(user, '电商主图');
    const bar = await screen.findByRole('group', { name: '技能：电商主图' });
    // The skill's form is in, so what it must be told is known.
    expect(await within(bar).findByLabelText('将生成')).toHaveTextContent('主图');
    await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

    expect(await screen.findByText('请在描述里写上商品名称。')).toBeInTheDocument();
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/$/);
    expect(getGenerationSessions()).toEqual([]);
    expect(skillMocks.planSkill).not.toHaveBeenCalled();
  });

  it('has a signed-out visitor sign in before anything else, and keeps the skill and its words', async () => {
    authMocks.user = null;
    authMocks.isAuthenticated = false;
    const user = userEvent.setup();
    renderRoute('/');

    await pickSkillBySlash(user, '商品换背景');
    const bar = await screen.findByRole('group', { name: '技能：商品换背景' });
    const editor = screen.getByRole('textbox', { name: '首页创作提示词' });
    await user.type(editor, '海边礁石');
    expect(within(bar).getByText('需附商品图')).toBeInTheDocument();
    try {
      await user.click(screen.getByRole('button', { name: '用「商品换背景」开始规划' }));

      // Signing in comes first; what the skill still needs is told when it is sent again.
      expect(await screen.findByRole('dialog', { name: '欢迎回来' })).toBeInTheDocument();
      expect(screen.queryByText('请先上传商品图。')).not.toBeInTheDocument();
      expect(editor).toHaveTextContent('商品换背景');
      expect(editor).toHaveTextContent('海边礁石');
      expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/$/);
      expect(getGenerationSessions()).toEqual([]);
    } finally {
      act(() => closeAuthModal());
    }
  });

  it('hands a skill and the options picked for it to the Agent canvas, which plans it and asks first', async () => {
    const user = userEvent.setup();
    skillMocks.planSkill.mockResolvedValue({
      title: '电商主图 · 山川绿茶',
      outputs: [
        { id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图，右下角写着“¥199”' },
        { id: 'points', label: '卖点图', aspect: '3:4', prompt: '山川绿茶卖点图，列出“高山云雾”' },
      ],
    });
    generation.generate.mockImplementation((options: { prompt: string; aspectRatio: string }) => {
      const batchId = `skill-${options.aspectRatio}`;
      return Promise.resolve({
        batchId,
        aspectRatio: options.aspectRatio,
        generationMode: 'text-to-image',
        entries: [
          {
            record: {
              id: `${batchId}.png`,
              batchId,
              createdAt: '2026-10-29T08:00:00.000Z',
              prompt: options.prompt,
              model: 'gpt-image-2',
              aspectRatio: options.aspectRatio,
              width: 1024,
              height: 1024,
              count: 1,
              resolution: 'standard',
              isPublic: false,
            },
            imageUrl: `/${batchId}.png`,
          },
        ],
      });
    });
    renderRoute('/');

    await pickSkillBySlash(user, '电商主图');
    const bar = await screen.findByRole('group', { name: '技能：电商主图' });
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '山川绿茶，高山云雾');
    await user.click(within(bar).getByRole('button', { name: '风格' }));
    await user.click(screen.getByRole('menuitemradio', { name: '节日促销' }));
    await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

    // The canvas plans the set with that skill and its options, in a new project, and asks
    // before it spends any credits.
    const plan = await screen.findByRole('region', { name: '待确认的方案' });
    await waitFor(() =>
      expect(screen.getByLabelText('当前路由')).toHaveTextContent('/agent?session='),
    );
    expect(skillMocks.planSkill).toHaveBeenCalledWith('ecommerce', {
      brief: '山川绿茶，高山云雾',
      values: { style: '节日促销' },
      hasReference: false,
    });
    expect(skillMocks.selectSkillForBrief).not.toHaveBeenCalled();
    expect(screen.getByText('使用技能「电商主图」')).toBeInTheDocument();
    expect(plan).toHaveTextContent('2 张 · 预计 2 积分');
    expect(generation.generate).not.toHaveBeenCalled();

    await user.click(within(plan).getByRole('button', { name: '开始生成' }));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
    expect(
      generation.generate.mock.calls.map(([options]) => [
        (options as { prompt: string }).prompt,
        (options as { aspectRatio: string }).aspectRatio,
        (options as { count: number }).count,
      ]),
    ).toEqual([
      ['山川绿茶主图，右下角写着“¥199”', '1:1', 1],
      ['山川绿茶卖点图，列出“高山云雾”', '3:4', 1],
    ]);
    // The set is laid out on the canvas, and nothing goes to the generate page.
    expect(await screen.findAllByRole('button', { name: /^画布图片：/ })).toHaveLength(2);
    expect(screen.getByLabelText('当前路由')).not.toHaveTextContent('/generate');
  });

  it('hands a skill over with the product photo, model, sharpness and quality picked on the home page', async () => {
    const user = userEvent.setup();
    skillMocks.planSkill.mockResolvedValueOnce({
      title: '电商主图 · 山川绿茶',
      outputs: [
        { id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图，商品保持原样' },
        { id: 'points', label: '卖点图', aspect: '3:4', prompt: '山川绿茶卖点图，列出“高山云雾”' },
      ],
    });
    generation.generate.mockImplementation((options: { prompt: string; aspectRatio: string }) => {
      const batchId = `photo-${options.aspectRatio}`;
      return Promise.resolve({
        batchId,
        aspectRatio: options.aspectRatio,
        generationMode: 'image-to-image',
        entries: [
          {
            record: {
              id: `${batchId}.png`,
              batchId,
              createdAt: '2026-11-21T08:00:00.000Z',
              prompt: options.prompt,
              model: 'gpt-image-2.5-sunburst',
              aspectRatio: options.aspectRatio,
              width: 1024,
              height: 1024,
              count: 1,
              resolution: '2k',
              isPublic: false,
            },
            imageUrl: `/${batchId}.png`,
          },
        ],
      });
    });
    const photo = new File(['tea'], 'tea.png', { type: 'image/png' });
    const { container } = renderRoute('/');

    await user.click(await screen.findByRole('button', { name: '添加参考图' }));
    await user.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, photo);
    await pickSkillBySlash(user, '电商主图');
    await screen.findByRole('group', { name: '技能：电商主图' });
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '山川绿茶，高山云雾');
    await user.click(screen.getByRole('button', { name: '选择模型' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' }));
    await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
    await user.click(
      within(screen.getByRole('group', { name: '质量' })).getByRole('menuitemradio', {
        name: '精细',
      }),
    );
    await user.click(
      within(screen.getByRole('group', { name: '清晰度' })).getByRole('menuitemradio', {
        name: '2K',
      }),
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

    // The photo goes with the skill: uploaded once, and the plan is made knowing of it.
    const plan = await screen.findByRole('region', { name: '待确认的方案' });
    expect(imageMocks.uploadReferenceImages).toHaveBeenCalledWith([photo]);
    expect(skillMocks.planSkill).toHaveBeenCalledWith('ecommerce', {
      brief: '山川绿茶，高山云雾',
      values: {},
      hasReference: true,
    });
    // Priced with the settings picked there: two pictures at 2K on sunburst, 4 credits each.
    expect(plan).toHaveTextContent('2 张 · 预计 8 积分');
    await user.click(within(plan).getByRole('button', { name: '开始生成' }));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
    expect(
      generation.generate.mock.calls.map(([options]) => {
        const { model, resolution, quality, referenceIds } = options as {
          model: string;
          resolution: string;
          quality: string;
          referenceIds: string[];
        };
        return [model, resolution, quality, referenceIds];
      }),
    ).toEqual([
      ['gpt-image-2.5-sunburst', '2k', 'high', ['ref-0']],
      ['gpt-image-2.5-sunburst', '2k', 'high', ['ref-0']],
    ]);
  });

  it('puts a skill that cannot be planned back into the canvas composer, so the brief can be finished and sent again', async () => {
    const user = userEvent.setup();
    // The server reads the brief for both things the skill must be told; only one is there.
    skillMocks.planSkill
      .mockRejectedValueOnce(new ImageApiError(400, 'BAD_REQUEST', '请在描述里写上章节。'))
      .mockResolvedValueOnce({
        title: '汇报封面 · 2026 年度经营汇报',
        outputs: [
          { id: 'cover', label: '封面', aspect: '16:9', prompt: '2026 年度经营汇报封面' },
          { id: 'contents', label: '目录页', aspect: '16:9', prompt: '目录页，列出“市场拓展”' },
        ],
      });
    renderRoute('/');

    await pickSkillBySlash(user, '汇报封面');
    const homeBar = await screen.findByRole('group', { name: '技能：汇报封面' });
    await user.click(await within(homeBar).findByRole('button', { name: '风格' }));
    await user.click(screen.getByRole('menuitemradio', { name: '商务深色' }));
    // Only the subject: something is written, so the home page hands it over.
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '2026 年度经营汇报');
    await user.click(screen.getByRole('button', { name: '用「汇报封面」开始规划' }));

    // The canvas tells why in the conversation...
    const error = await screen.findByText('请在描述里写上章节。');
    expect(error.closest('.agent-step')).toHaveAttribute('data-state', 'error');
    await waitFor(() =>
      expect(screen.getByLabelText('当前路由')).toHaveTextContent('/agent?session='),
    );
    expect(skillMocks.planSkill).toHaveBeenCalledWith('report', {
      brief: '2026 年度经营汇报',
      values: { style: '商务深色' },
      hasReference: false,
    });
    // ...and the request is back in its composer as it was sent, its style still picked.
    const editor = screen.getByRole('textbox', { name: 'Agent 提示词' });
    await waitFor(() => expect(editor).toHaveTextContent('2026 年度经营汇报'));
    expect(editor).toHaveTextContent('汇报封面');
    const bar = screen.getByRole('group', { name: '技能：汇报封面' });
    expect(within(bar).getByRole('button', { name: '风格' })).toHaveTextContent('商务深色');

    // Written after the subject, where a click on the composer's empty space puts the caret.
    await user.click(document.querySelector('.agent-composer .agent-chat-input__surface')!);
    await user.keyboard('，市场拓展、产品进展');
    await user.click(screen.getByRole('button', { name: '用「汇报封面」开始规划' }));

    expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
    expect(skillMocks.planSkill).toHaveBeenCalledTimes(2);
    expect(skillMocks.planSkill).toHaveBeenLastCalledWith('report', {
      brief: '2026 年度经营汇报，市场拓展、产品进展',
      values: { style: '商务深色' },
      hasReference: false,
    });
  });

  it('starts in Agent mode: the server picks the skill, then its images are planned and made', async () => {
    const user = userEvent.setup();
    skillMocks.selectSkillForBrief.mockResolvedValue({
      skillId: 'ecommerce',
      modelUnavailable: false,
    });
    skillMocks.planSkill.mockResolvedValue({
      title: '电商主图 · 山川绿茶',
      outputs: [{ id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图' }],
    });
    renderRoute('/');

    // The home composer starts in Agent mode, with nothing to pick first.
    expect(await screen.findByRole('button', { name: 'Agent 模式' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('按实际用量计费')).toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: '首页创作提示词' }),
      '给山川绿茶做一套淘宝主图',
    );
    await user.click(screen.getByRole('button', { name: '交给 Agent 开始创作' }));

    // The request carries on in the Agent's workspace, which asks before it spends credits.
    const plan = await screen.findByRole('region', { name: '待确认的方案' });
    await waitFor(() =>
      expect(screen.getByLabelText('当前路由')).toHaveTextContent('/agent?session='),
    );
    expect(skillMocks.selectSkillForBrief).toHaveBeenCalledWith('给山川绿茶做一套淘宝主图', false);
    expect(skillMocks.planSkill).toHaveBeenCalledWith('ecommerce', {
      brief: '给山川绿茶做一套淘宝主图',
      values: {},
      hasReference: false,
    });
    expect(screen.getByText('选用技能「电商主图」')).toBeInTheDocument();
    expect(within(plan).getByText('山川绿茶主图')).toBeInTheDocument();
    expect(generation.generate).not.toHaveBeenCalled();

    await user.click(within(plan).getByRole('button', { name: '开始生成' }));
    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '山川绿茶主图', aspectRatio: '1:1', isShared: true }),
    );
  });

  it('has the text model plan the images when no skill fits an Agent mode request', async () => {
    const user = userEvent.setup();
    skillMocks.selectSkillForBrief.mockResolvedValue({ skillId: null, modelUnavailable: false });
    skillMocks.planFreely.mockResolvedValue({
      title: '雨夜城市',
      outputs: [
        {
          id: 'image-1',
          label: '主视觉',
          aspect: '3:4',
          prompt: '雨夜的未来城市，霓虹倒影，竖版构图',
        },
        {
          id: 'image-2',
          label: '方图',
          aspect: '1:1',
          prompt: '雨夜的未来城市，霓虹倒影，方图构图',
        },
      ],
    });
    generation.generate.mockImplementation((options: { prompt: string; aspectRatio: string }) => {
      const batchId = `agent-${options.aspectRatio}`;
      return Promise.resolve({
        batchId,
        aspectRatio: options.aspectRatio,
        generationMode: 'text-to-image',
        entries: [
          {
            record: {
              id: `${batchId}.png`,
              batchId,
              createdAt: '2026-11-10T08:00:00.000Z',
              prompt: options.prompt,
              model: 'gpt-image-2',
              aspectRatio: options.aspectRatio,
              width: 1024,
              height: 1024,
              count: 1,
              resolution: 'standard',
              isPublic: false,
            },
            imageUrl: `/${batchId}.png`,
          },
        ],
      });
    });
    renderRoute('/');

    await user.click(await screen.findByRole('button', { name: 'Agent 模式' }));
    await user.type(
      screen.getByRole('textbox', { name: '首页创作提示词' }),
      '雨夜的未来城市，做两张',
    );
    await user.click(screen.getByRole('button', { name: '交给 Agent 开始创作' }));

    const plan = await screen.findByRole('region', { name: '待确认的方案' });
    expect(screen.getByText('按需求自己规划画面')).toBeInTheDocument();
    expect(skillMocks.planFreely).toHaveBeenCalledWith('雨夜的未来城市，做两张', false);
    expect(skillMocks.planSkill).not.toHaveBeenCalled();
    await user.click(within(plan).getByRole('button', { name: '开始生成' }));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
    expect(
      generation.generate.mock.calls.map(([options]) => (options as { prompt: string }).prompt),
    ).toEqual(['雨夜的未来城市，霓虹倒影，竖版构图', '雨夜的未来城市，霓虹倒影，方图构图']);
    // Both pictures are laid out on the canvas, and the request says what it made.
    expect(await screen.findAllByRole('button', { name: /^画布图片：/ })).toHaveLength(2);
    expect(await screen.findByText('生成了 2 张图')).toBeInTheDocument();
    expect(screen.getByLabelText('当前路由')).toHaveTextContent('/agent?session=');
  });

  it('takes the home composer’s model, quality and sharpness along to the Agent canvas', async () => {
    const user = userEvent.setup();
    skillMocks.selectSkillForBrief.mockResolvedValue({ skillId: null, modelUnavailable: false });
    skillMocks.planFreely.mockResolvedValue({
      title: '雨夜城市',
      outputs: [
        { id: 'image-1', label: '主视觉', aspect: '3:4', prompt: '雨夜的未来城市，竖版构图' },
      ],
    });
    renderRoute('/');

    await user.type(
      await screen.findByRole('textbox', { name: '首页创作提示词' }),
      '雨夜的未来城市',
    );
    await user.click(screen.getByRole('button', { name: '选择模型' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' }));
    await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
    await user.click(
      within(screen.getByRole('group', { name: '质量' })).getByRole('menuitemradio', {
        name: '精细',
      }),
    );
    await user.click(
      within(screen.getByRole('group', { name: '清晰度' })).getByRole('menuitemradio', {
        name: '2K',
      }),
    );
    await user.click(screen.getByRole('button', { name: '交给 Agent 开始创作' }));

    // The plan is priced with them: one picture at 2K on sunburst.
    const plan = await screen.findByRole('region', { name: '待确认的方案' });
    expect(plan).toHaveTextContent('1 张 · 预计 4 积分');
    await user.click(within(plan).getByRole('button', { name: '开始生成' }));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '雨夜的未来城市，竖版构图',
        model: 'gpt-image-2.5-sunburst',
        resolution: '2k',
        quality: 'high',
      }),
    );
  });

  it('says plainly when Agent mode has no text model, and makes nothing', async () => {
    const user = userEvent.setup();
    skillMocks.selectSkillForBrief.mockResolvedValue({ skillId: null, modelUnavailable: true });
    skillMocks.planFreely.mockRejectedValue(
      new Error(
        'Agent 需要文本模型来规划画面，当前没有配置。可以先用图片生成，或从技能库选一个技能。',
      ),
    );
    renderRoute('/');

    await user.click(await screen.findByRole('button', { name: 'Agent 模式' }));
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '雨夜的未来城市');
    await user.click(screen.getByRole('button', { name: '交给 Agent 开始创作' }));

    // Told in the conversation, under the request, rather than in a passing toast.
    const step = await screen.findByText(/Agent 需要文本模型/);
    expect(step.closest('.agent-step')).toHaveAttribute('data-state', 'error');
    expect(screen.getByRole('list', { name: 'Agent 的步骤' })).not.toHaveTextContent(
      '按需求自己规划画面',
    );
    expect(generation.generate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '重新发送' })).toBeInTheDocument();
    expect(screen.getByLabelText('当前路由')).not.toHaveTextContent('/generate');
  });

  it('keeps the billing note beside the send button in Agent mode, and the credits there for single pictures', async () => {
    const user = userEvent.setup();
    const { container } = renderRoute('/');

    // Agent mode comes first, and it bills what the plan uses rather than a fixed count.
    expect(await screen.findByRole('button', { name: '交给 Agent 开始创作' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: /剩余积分/ })).toBeNull();
    expect(container.querySelector('.agent-chat-input__submit-note')).toHaveTextContent(
      '按实际用量计费',
    );

    await user.click(screen.getByRole('button', { name: '图片生成' }));

    const quota = await screen.findByRole('status', { name: '剩余积分 16，总积分 20' });
    expect(quota.closest('.agent-chat-input__submit-note')).not.toBeNull();
    // The settings no longer carry a tail of their own: the toolbar is one row.
    expect(container.querySelector('.generation-controls-tail')).toBeNull();
  });

  it('offers only the modes that ship: the Agent and single pictures', async () => {
    renderRoute('/');

    const modes = await screen.findByRole('group', { name: '创作模式' });
    // Video used to be listed as coming soon; the product makes no video, so nothing hints it.
    expect(
      within(modes)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Agent 模式', '图片生成']);
    expect(screen.queryByRole('button', { name: /视频生成/u })).not.toBeInTheDocument();
  });

  it('starts skill mode from the skill library', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    await user.click(await screen.findByRole('button', { name: '技能库' }));
    await user.click(await screen.findByRole('menuitem', { name: /活动海报/ }));

    expect(await screen.findByRole('group', { name: '技能：活动海报' })).toBeInTheDocument();
  });

  it('leaves the way to the canvas to the navigation, with no second switch under the title', async () => {
    const user = userEvent.setup();
    renderRoute('/');
    await screen.findByRole('heading', { level: 1, name: '今天，要出什么物料？' });
    const navigation = within(screen.getByRole('navigation', { name: '首页导航' }));

    // "生成 | 画布" under the title repeated the navigation, and marked 生成 as the current
    // page while the composer starts in Agent mode.
    expect(screen.queryByRole('group', { name: '创作方式' })).not.toBeInTheDocument();
    await user.click(navigation.getByRole('link', { name: 'Agent 画布' }));

    expect(await screen.findByRole('region', { name: '画布' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Agent 对话' })).toBeInTheDocument();
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/agent$/);
  });

  it('keeps the skill chips while typing, the AI strip under them, and a chip takes what is written', async () => {
    const user = userEvent.setup();
    renderRoute('/');
    expect(await screen.findByRole('navigation', { name: '快捷技能' })).toBeInTheDocument();
    const editor = screen.getByRole('textbox', { name: '首页创作提示词' });

    await user.type(editor, '周年庆海报，标题“店庆”');

    // Typing changes nothing about the chips: they stay where they were, the strip below.
    const chips = screen.getByRole('navigation', { name: '快捷技能' });
    const strip = screen.getByRole('status', { name: 'AI 理解' });
    expect(chips.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Picking one keeps what is written, as that skill's brief.
    await user.click(within(chips).getByRole('button', { name: '活动海报' }));
    expect(await screen.findByRole('group', { name: '技能：活动海报' })).toBeInTheDocument();
    expect(editor).toHaveTextContent('活动海报');
    expect(editor).toHaveTextContent('周年庆海报，标题“店庆”');
  });

  it('lights the home hero with a faint brand glow, and draws nothing behind it', async () => {
    const { container, unmount } = renderRoute('/');
    await screen.findByRole('heading', { level: 1, name: '今天，要出什么物料？' });

    expect(container.querySelector('.home-backdrop .home-backdrop__glow')).not.toBeNull();
    expect(container.querySelector('.home-backdrop canvas')).toBeNull();
    unmount();

    // The night sky it replaced is gone, and so is the address that brought it back.
    const asked = renderRoute('/?backdrop=stars');
    await screen.findByRole('heading', { level: 1, name: '今天，要出什么物料？' });
    expect(asked.container.querySelector('.home-backdrop .home-backdrop__glow')).not.toBeNull();
    expect(asked.container.querySelector('.home-backdrop canvas')).toBeNull();
  });

  it('greets visitors with a Chinese headline', async () => {
    renderRoute('/');

    expect(
      await screen.findByRole('heading', { level: 1, name: '今天，要出什么物料？' }),
    ).toBeInTheDocument();
  });

  it('keeps one row of skill chips as the only skill entry under the composer', async () => {
    renderRoute('/');
    const chips = await screen.findByRole('navigation', { name: '快捷技能' });

    expect(within(chips).getByRole('button', { name: '社媒封面' })).toBeInTheDocument();
    // The same skills used to follow as two rows of tool cards beside a banner. The
    // composer's own skill library shows them with their examples, so the page says it once.
    expect(screen.queryByRole('region', { name: '技能' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '推荐' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^使用技能：/u })).not.toBeInTheDocument();
  });

  const teaRecommendation = {
    record: {
      id: 'team-tea.png',
      createdAt: '2026-10-28T00:00:00.000Z',
      prompt: '奶茶新品上市海报，清新绿色',
      model: 'gpt-image-2',
      aspectRatio: '3:4',
      width: 1024,
      height: 1360,
      isPublic: false,
      isShared: true,
    },
    ownerName: 'alice',
    reason: '同为海报',
  };

  it('keeps similar teammate work behind the strip’s count, and reuses its prompt', async () => {
    const user = userEvent.setup();
    recommendationMocks.items = [teaRecommendation];
    renderRoute('/');
    await user.type(await screen.findByRole('textbox', { name: '首页创作提示词' }), '奶茶新品海报');

    // Results alone open nothing: a panel coming and going with each search moved the page
    // under the composer while typing.
    expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();
    const toggle = () => screen.getByRole('button', { name: '有 1 个相似作品' });
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    // The count is the only way to fold it here, so it folds it again.
    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();
    await user.click(toggle());
    const panel = screen.getByRole('region', { name: '大家做过的相似作品' });
    await user.click(within(panel).getByRole('button', { name: '用这个提示词' }));

    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).toHaveTextContent(
      '奶茶新品上市海报，清新绿色',
    );
    // The borrowed prompt is in the composer now, so the panel folds away.
    expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();
    // A finished picture's prompt makes that picture again, so the Agent steps aside.
    expect(screen.getByRole('button', { name: '图片生成' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('3:4');
  });

  it('folds similar work when its results run out, so new ones never reopen it', async () => {
    const user = userEvent.setup();
    recommendationMocks.items = [teaRecommendation];
    renderRoute('/');
    await user.type(await screen.findByRole('textbox', { name: '首页创作提示词' }), '奶茶新品海报');
    await user.click(screen.getByRole('button', { name: '有 1 个相似作品' }));
    expect(screen.getByRole('region', { name: '大家做过的相似作品' })).toBeInTheDocument();

    recommendationMocks.items = [];
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '，');
    expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();

    recommendationMocks.items = [teaRecommendation];
    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '绿');
    expect(screen.getByRole('button', { name: '有 1 个相似作品' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByRole('region', { name: '大家做过的相似作品' })).not.toBeInTheDocument();
  });

  it('makes a similar image from the library showcase', async () => {
    const user = userEvent.setup();
    showcaseMocks.items = [
      {
        id: 'team-tea.png',
        createdAt: '2026-10-29T00:00:00.000Z',
        prompt: '奶茶新品上市海报，清新绿色',
        model: 'gpt-image-2',
        aspectRatio: '3:4',
        width: 1024,
        height: 1360,
        isPublic: false,
        ownerName: 'alice',
      },
    ];
    renderRoute('/');

    const showcase = await screen.findByRole('region', { name: '灵感' });
    await user.click(
      within(showcase).getByRole('button', { name: '做同款：奶茶新品上市海报，清新绿色' }),
    );

    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).toHaveTextContent(
      '奶茶新品上市海报，清新绿色',
    );
    expect(screen.getByRole('button', { name: '图片生成' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('3:4');
  });

  it('tops the inspiration feed up with templates and fills the composer from one', async () => {
    const user = userEvent.setup();
    const template = orderTemplatesWithAnimeLast(CREATION_TEMPLATES).find(
      (candidate) => candidate.category === TEMPLATE_SHORTCUT_CATEGORIES[0],
    );
    renderRoute('/');

    const feed = await screen.findByRole('region', { name: '灵感' });
    await user.click(within(feed).getByRole('button', { name: `做同款：${template!.title}` }));

    expect(screen.getByRole('textbox', { name: '首页创作提示词' })).toHaveTextContent(
      template!.prompt.slice(0, 24),
    );
    expect(screen.getByRole('button', { name: '图片生成' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('polishes the homepage prompt with AI and can undo it', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    const prompt = await screen.findByRole('textbox', { name: '首页创作提示词' });
    await user.type(prompt, '雨夜的未来城市');
    await user.click(screen.getByRole('button', { name: 'AI 润色提示词' }));

    expect(promptMocks.enhancePrompt).toHaveBeenCalledWith('雨夜的未来城市');
    expect(await screen.findByText('雨夜的未来城市，霓虹倒影，电影级广角构图')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '撤销润色' }));
    expect(prompt).toHaveTextContent('雨夜的未来城市');
    expect(prompt).not.toHaveTextContent('霓虹倒影');
  });

  it('suggests 2K on the homepage when the scene brief has a lot of text', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    const prompt = await screen.findByRole('textbox', { name: '首页创作提示词' });
    await user.type(
      prompt,
      '门店活动海报，主标题“周年庆典”，副标题“全场第二件半价”，底部写“活动时间 11月1日至11月7日”',
    );
    await user.click(screen.getByRole('button', { name: '切换到 2K' }));

    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('2K');
  });

  it('shows the functional homepage model selector', async () => {
    const user = userEvent.setup();
    renderRoute('/');
    expect(screen.queryByRole('button', { name: /选择模型和推理强度/ })).not.toBeInTheDocument();
    const trigger = await screen.findByRole('button', { name: '选择模型' });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('data-beui-pointer-focus');
    expect(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-flare' })).toBeInTheDocument();
    expect(
      screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitemradio', { name: 'Nano Banana Pro' }),
    ).not.toBeInTheDocument();
  });

  it('shows the current generation credit cost in the homepage submit action', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    // A single picture's cost shows on the send button.
    await user.click(await screen.findByRole('button', { name: '图片生成' }));
    const submit = screen.getByRole('button', { name: '带着提示词开始创作' });
    expect(submit).toHaveTextContent('1');
    expect(submit).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
    await user.click(
      within(screen.getByRole('group', { name: '生成张数' })).getByRole('menuitemradio', {
        name: '2 张',
      }),
    );
    expect(submit).toHaveTextContent('2');

    const resolutionGroup = screen.getByRole('group', { name: '清晰度' });
    await user.click(within(resolutionGroup).getByRole('menuitemradio', { name: '2K' }));
    expect(submit).toHaveTextContent('6');
    await user.click(within(resolutionGroup).getByRole('menuitemradio', { name: '4K' }));
    expect(submit).toHaveTextContent('6');
    await user.click(within(resolutionGroup).getByRole('menuitemradio', { name: '1K' }));
    expect(submit).toHaveTextContent('2');

    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '玻璃城市');
    expect(submit).toBeEnabled();
  });

  it('opens the daily check-in surface and claims the reward', async () => {
    const user = userEvent.setup();
    renderRoute('/');

    await user.click(screen.getByRole('button', { name: '个人积分 16，可签到' }));
    expect(screen.getByText('赢取每日灵感值！')).toBeInTheDocument();
    expect(screen.getByText('每日签到可得 5 积分')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '签到' }));

    await waitFor(() => expect(quotaMocks.checkIn).toHaveBeenCalledTimes(1));
    expect(quotaMocks.checkIn).toHaveReturned();
    expect(screen.queryByText(/签到成功/)).not.toBeInTheDocument();
    expect(screen.queryByText('今日已签到。')).not.toBeInTheDocument();
  });

  it('does not show a success toast when checking in from the mobile sidebar', async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const user = userEvent.setup();
    renderRoute('/');

    await user.click(screen.getByRole('button', { name: '打开首页菜单' }));
    await user.click(screen.getByRole('button', { name: '签到领 5 积分' }));

    await waitFor(() => expect(quotaMocks.checkIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/签到成功/)).not.toBeInTheDocument();
    expect(screen.queryByText('今日已签到。')).not.toBeInTheDocument();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  });

  it('keeps the React Bits border glow independent from homepage prompt focus', async () => {
    const user = userEvent.setup();
    const { container } = renderRoute('/');
    const prompt = screen.getByRole('textbox', { name: '首页创作提示词' });

    await user.click(prompt);

    expect(prompt).toHaveFocus();
    const borderGlow = container.querySelector<HTMLElement>('.border-glow-card');
    expect(borderGlow).not.toHaveAttribute('data-glow-active');
    expect(borderGlow?.style.getPropertyValue('--fill-opacity')).toBe('0');
  });

  it('ends the home page with a way back to the composer, then the footer', async () => {
    const user = userEvent.setup();
    const { container } = renderRoute('/');
    const hero = await screen.findByRole('textbox', { name: '首页创作提示词' });

    const closing = screen.getByRole('region', { name: '下一套物料，交给贝尔灵画' });
    const footer = screen.getByRole('contentinfo');
    // The quick composer rests between the two once the page has been scrolled to its end.
    const quick = container.querySelector('.home-quick-composer')!;
    expect(closing.compareDocumentPosition(quick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(quick.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(within(closing).getByRole('button', { name: '开始创作' }));
    expect(hero).toHaveFocus();
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('sends a prompt from the quick composer down the page, with the hero composer’s settings', async () => {
    // The browser reports the hero composer scrolling away through this observer.
    const watches: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    const originalObserver = globalThis.IntersectionObserver;
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      value: class {
        constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
          watches.push(callback);
        }
        disconnect(): void {}
        observe(): void {}
        unobserve(): void {}
      },
    });
    try {
      const user = userEvent.setup();
      renderRoute('/');

      const hero = await screen.findByRole('textbox', { name: '首页创作提示词' });
      expect(screen.queryByRole('textbox', { name: '快速创作提示词' })).toBeNull();
      await user.click(screen.getByRole('button', { name: '图片生成' }));
      await user.click(screen.getByRole('button', { name: '选择模型' }));
      await user.click(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' }));

      act(() => watches.forEach((watch) => watch([{ isIntersecting: false }])));
      await user.type(screen.getByRole('textbox', { name: '快速创作提示词' }), '雨夜的未来城市');
      // One prompt, two places to write it.
      expect(hero).toHaveTextContent('雨夜的未来城市');
      await user.click(screen.getByRole('button', { name: '发送提示词' }));

      expect(await screen.findByRole('region', { name: '图像生成工作区' })).toBeInTheDocument();
      await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
      expect(generation.generate).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: '雨夜的未来城市', model: 'gpt-image-2.5-sunburst' }),
      );
    } finally {
      Object.defineProperty(globalThis, 'IntersectionObserver', {
        configurable: true,
        value: originalObserver,
      });
    }
  });

  it('carries a homepage prompt into the generation workspace and starts generation', async () => {
    const user = userEvent.setup();
    const { container } = renderRoute('/');
    const referenceFiles = Array.from(
      { length: 15 },
      (_, index) =>
        new File([`reference-${index + 1}`], `reference-${index + 1}.png`, { type: 'image/png' }),
    );

    // Single pictures go straight to the generate page.
    await user.click(await screen.findByRole('button', { name: '图片生成' }));
    await user.click(screen.getByRole('button', { name: '添加参考图' }));
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
    await user.upload(fileInput!, referenceFiles);
    expect(screen.getByText('参考图最多支持 14 张，已保留前 14 张。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除参考图 reference-14.png' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '移除参考图 reference-15.png' }),
    ).not.toBeInTheDocument();
    // The add tile counts toward the limit and stops taking more once it is reached.
    expect(screen.getByText('参考图 14/14')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加参考图' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: '首页创作提示词' }), '雨夜的未来城市');
    await user.click(screen.getByRole('button', { name: '选择模型' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'gpt-image-2.5-sunburst' }));
    await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
    await user.click(
      within(screen.getByRole('group', { name: '质量' })).getByRole('menuitemradio', {
        name: '超精细',
      }),
    );
    await user.click(
      within(screen.getByRole('group', { name: '画面比例' })).getByRole('menuitemradio', {
        name: '16:9',
      }),
    );
    await user.click(
      within(screen.getByRole('group', { name: '生成张数' })).getByRole('menuitemradio', {
        name: '2 张',
      }),
    );
    await user.click(
      within(screen.getByRole('group', { name: '清晰度' })).getByRole('menuitemradio', {
        name: '2K',
      }),
    );
    expect(screen.queryByRole('switch', { name: '发布到发现页' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '带着提示词开始创作' }));

    expect(await screen.findByRole('region', { name: '图像生成工作区' })).toBeInTheDocument();
    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '雨夜的未来城市',
        model: 'gpt-image-2.5-sunburst',
        aspectRatio: '16:9',
        count: 2,
        resolution: '2k',
        quality: 'xhigh',
        referenceFiles: referenceFiles.slice(0, 14),
      }),
    );
    expect(generation.generate.mock.calls[0]?.[0]).not.toHaveProperty('isPublic');
    expect(screen.getByRole('region', { name: '本次创作结果' })).toHaveTextContent(
      '雨夜的未来城市',
    );
    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('16:9');
    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('2K');
    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('超精细');
    expect(screen.getByRole('status', { name: '2 张' })).toBeInTheDocument();
  });

  it('opens and closes the shadcn mobile sidebar', async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const user = userEvent.setup();
    renderRoute('/');

    const openMenu = screen.getByRole('button', { name: '打开首页菜单' });
    await user.click(openMenu);

    expect(screen.getByRole('navigation', { name: '首页导航' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭首页菜单' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '关闭首页菜单' }));
    await waitFor(() => {
      expect(screen.queryByRole('navigation', { name: '首页导航' })).not.toBeInTheDocument();
    });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  });

  it('keeps the generation route and its operational controls', async () => {
    renderRoute('/generate');
    const workspace = await screen.findByRole(
      'region',
      { name: '图像生成工作区' },
      { timeout: 5_000 },
    );
    const generate = within(workspace);
    expect(generate.getByRole('button', { name: '选择模型' })).toHaveTextContent('gpt-image-2');
    expect(generate.getByLabelText('积分')).toBeInTheDocument();
    expect(generate.getByRole('button', { name: '自定义生成参数' })).toBeInTheDocument();
    expect(generate.getByRole('button', { name: /生成图片/ })).toBeInTheDocument();
    expect(workspace).toHaveClass('is-empty');
    expect(generate.queryByRole('region', { name: '本次创作结果' })).not.toBeInTheDocument();
  });

  it('lists the creation history in the sidebar and opens a new creation from it', () => {
    const session = createGenerationSession('雾中的未来车站');
    attachGenerationBatch(session.id, 'sidebar-batch', '雾中的未来车站');
    historyMocks.batches = [mockHistoryBatch('sidebar-batch', '雾中的未来车站')];
    renderRoute(`/generate?session=${session.id}`);

    const navigation = screen.getByRole('navigation', { name: '首页导航' });
    expect(within(navigation).getByRole('link', { name: '生图' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const history = within(screen.getByRole('list', { name: '创作记录' }));
    expect(history.getByRole('link', { name: '雾中的未来车站' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: '新建创作' })).toHaveAttribute(
      'href',
      '/generate?prompt=',
    );
  });

  it('keeps an Agent conversation this account started in the history before it makes a picture', () => {
    const agentTurn = (id: string, userId: string) => ({
      id,
      createdAt: '2026-11-16T08:00:00.000Z',
      brief: '雨夜的未来城市',
      references: [],
      status: 'cancelled' as const,
      started: 0,
      failed: 0,
      batchIds: [],
      notes: [],
      userId,
    });
    const mine = createGenerationSession('雨夜的未来城市');
    addAgentTurn(mine.id, agentTurn('mine', 'admin'));
    const theirs = createGenerationSession('别人的 Agent 对话');
    addAgentTurn(theirs.id, agentTurn('theirs', 'someone-else'));
    renderRoute('/templates');

    const history = within(screen.getByRole('list', { name: '创作记录' }));
    expect(history.getByRole('link', { name: '雨夜的未来城市' })).toHaveAttribute(
      'href',
      `/agent?session=${mine.id}`,
    );
    expect(history.queryByRole('link', { name: '别人的 Agent 对话' })).not.toBeInTheDocument();
  });

  it('renames a creation in place: the old name is selected, typing replaces it, the order stays', async () => {
    const user = userEvent.setup();
    const older = createGenerationSession(
      '门店活动海报，喜庆明快的配色与彩带元素，主标题周年庆典，副标题写明活动时间',
    );
    attachGenerationBatch(older.id, 'older-batch', older.title);
    const newer = createGenerationSession('雾中的未来车站');
    attachGenerationBatch(newer.id, 'newer-batch', '雾中的未来车站');
    historyMocks.batches = [
      mockHistoryBatch('older-batch', older.title),
      mockHistoryBatch('newer-batch', '雾中的未来车站'),
    ];
    renderRoute('/templates');
    const history = within(screen.getByRole('list', { name: '创作记录' }));
    const titlesBefore = history.getAllByRole('link').map((link) => link.textContent);

    await user.click(history.getByRole('button', { name: `重命名：${older.title}` }));
    const input = screen.getByRole('textbox', { name: '重命名创作' });
    // The "…" that marks a cut-short prompt is not part of the name, and nothing is lost
    // to the 30-character limit after saving.
    expect(input).toHaveValue(older.title.slice(0, -1));
    expect(input).toHaveAttribute('maxLength', '30');
    expect((input as HTMLInputElement).selectionStart).toBe(0);
    expect((input as HTMLInputElement).selectionEnd).toBe(older.title.length - 1);
    // A browser replaces the selected name as you type; user-event will not type into a full
    // field, so the name is cleared first here.
    await user.clear(input);
    await user.type(input, '周年庆海报{Enter}');

    const titlesAfter = history.getAllByRole('link').map((link) => link.textContent);
    expect(titlesAfter).toEqual(
      titlesBefore.map((title) => (title === older.title ? '周年庆海报' : title)),
    );
  });

  it('leaves the title alone when a rename ends without a change', async () => {
    const user = userEvent.setup();
    const session = createGenerationSession('雾中的未来车站');
    attachGenerationBatch(session.id, 'sidebar-batch', '雾中的未来车站');
    historyMocks.batches = [mockHistoryBatch('sidebar-batch', '雾中的未来车站')];
    renderRoute('/templates');
    const history = within(screen.getByRole('list', { name: '创作记录' }));

    await user.click(history.getByRole('button', { name: '重命名：雾中的未来车站' }));
    await user.click(document.body);
    expect(history.getByRole('link', { name: '雾中的未来车站' })).toBeInTheDocument();

    await user.click(history.getByRole('button', { name: '重命名：雾中的未来车站' }));
    await user.keyboard('不该保存{Escape}');
    expect(history.getByRole('link', { name: '雾中的未来车站' })).toBeInTheDocument();
  });

  it('keeps the sidebar expanded with no way to fold it into a rail', async () => {
    const user = userEvent.setup();
    const { container } = renderRoute('/templates');

    expect(screen.queryByRole('button', { name: '收起侧栏' })).not.toBeInTheDocument();
    await user.keyboard('{Meta>}b{/Meta}');

    expect(container.querySelector('.group.peer')).toHaveAttribute('data-state', 'expanded');
  });

  it('offers signed-out visitors a sign-in in place of the creation history', () => {
    authMocks.user = null;
    authMocks.isAuthenticated = false;
    renderRoute('/');

    expect(screen.queryByRole('link', { name: '新建创作' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: '创作记录' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登录，开启创作' })).toBeInTheDocument();
  });

  it('keeps generated results when submitting multiple prompts in the active session', async () => {
    generation.generate
      .mockResolvedValueOnce({
        batchId: 'session-a-batch',
        aspectRatio: '1:1',
        generationMode: 'text-to-image',
        entries: [
          {
            record: {
              id: 'session-a.png',
              batchId: 'session-a-batch',
              createdAt: '2026-08-04T09:00:00.000Z',
              prompt: '橙色机械城市',
              model: 'gpt-image-2',
              aspectRatio: '1:1',
              width: 1024,
              height: 1024,
              count: 1,
              resolution: 'standard',
              isPublic: false,
              isFavorite: false,
            },
            imageUrl: '/session-a.png',
          },
        ],
      })
      .mockResolvedValueOnce({
        batchId: 'session-b-batch',
        aspectRatio: '1:1',
        generationMode: 'text-to-image',
        entries: [
          {
            record: {
              id: 'session-b.png',
              batchId: 'session-b-batch',
              createdAt: '2026-08-04T09:01:00.000Z',
              prompt: '蓝色玻璃森林',
              model: 'gpt-image-2',
              aspectRatio: '1:1',
              width: 1024,
              height: 1024,
              count: 1,
              resolution: 'standard',
              isPublic: false,
              isFavorite: false,
            },
            imageUrl: '/session-b.png',
          },
        ],
      });
    const user = userEvent.setup();
    renderRoute('/generate');

    await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '橙色机械城市');
    await user.click(screen.getByRole('button', { name: '生成图片' }));
    expect(await screen.findByRole('button', { name: '查看图片：橙色机械城市' })).toBeVisible();

    const promptInput = screen.getByRole('textbox', { name: '图像提示词' });
    await user.clear(promptInput);
    await user.type(promptInput, '蓝色玻璃森林');
    await user.click(screen.getByRole('button', { name: '生成图片' }));
    expect(await screen.findByRole('button', { name: '查看图片：蓝色玻璃森林' })).toBeVisible();
    expect(screen.getByRole('button', { name: '查看图片：橙色机械城市' })).toBeVisible();
  });

  it('puts the sidebar beneath the image detail while it is open', async () => {
    const session = createGenerationSession('雾中的未来车站');
    attachGenerationBatch(session.id, 'detail-batch', '雾中的未来车站');
    historyMocks.batches = [mockHistoryBatch('detail-batch', '雾中的未来车站')];
    const user = userEvent.setup();
    const { container } = renderRoute(`/generate?session=${session.id}`);
    const shell = container.querySelector('.app-shell');
    expect(shell).not.toHaveClass('app-shell--detail-open');

    await user.click(await screen.findByRole('button', { name: '查看图片：雾中的未来车站' }));
    // The dialog lives in the page's stacking context; the shell class lets the sidebar step
    // down beneath its backdrop.
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(shell).toHaveClass('app-shell--detail-open');

    await user.click(screen.getByRole('button', { name: '关闭图片详情' }));
    await waitFor(() => expect(shell).not.toHaveClass('app-shell--detail-open'));
  });

  it('restores the last viewed generation session after navigating away and back', async () => {
    const session = createGenerationSession('雾中的未来车站');
    attachGenerationBatch(session.id, 'route-return-batch', '雾中的未来车站');
    createGenerationSession('另一个更晚创建的会话');
    historyMocks.batches = [mockHistoryBatch('route-return-batch', '雾中的未来车站')];
    const user = userEvent.setup();
    renderRoute(`/generate?session=${session.id}`);

    expect(await screen.findByRole('button', { name: '查看图片：雾中的未来车站' })).toBeVisible();

    await user.click(
      within(screen.getByRole('navigation', { name: '首页导航' })).getByRole('link', {
        name: '创作模板',
      }),
    );
    expect(await screen.findByRole('region', { name: '创作模板' })).toBeVisible();

    await user.click(
      within(screen.getByRole('navigation', { name: '首页导航' })).getByRole('link', {
        name: '生图',
      }),
    );

    expect(await screen.findByRole('button', { name: '查看图片：雾中的未来车站' })).toBeVisible();
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(`/generate?session=${session.id}`);
  });

  it('keeps the remembered generation session across browser tabs', async () => {
    const session = createGenerationSession('跨标签页保留的会话');
    attachGenerationBatch(session.id, 'cross-tab-batch', '跨标签页保留的会话');
    rememberGenerationSession('admin', session.id);
    window.sessionStorage.clear();
    historyMocks.batches = [mockHistoryBatch('cross-tab-batch', '跨标签页保留的会话')];

    renderRoute('/generate');

    expect(
      await screen.findByRole('button', { name: '查看图片：跨标签页保留的会话' }),
    ).toBeVisible();
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(`/generate?session=${session.id}`);
  });

  it('migrates a legacy tab-scoped remembered session to persistent storage', async () => {
    const session = createGenerationSession('旧版标签页会话');
    attachGenerationBatch(session.id, 'legacy-tab-batch', '旧版标签页会话');
    window.sessionStorage.setItem(
      'nebulens-active-generation-session-by-user-v1',
      JSON.stringify({ admin: session.id }),
    );
    historyMocks.batches = [mockHistoryBatch('legacy-tab-batch', '旧版标签页会话')];

    renderRoute('/generate');

    expect(await screen.findByRole('button', { name: '查看图片：旧版标签页会话' })).toBeVisible();
    expect(
      JSON.parse(
        window.localStorage.getItem('nebulens-active-generation-session-by-user-v1') ?? '{}',
      ),
    ).toMatchObject({ admin: session.id });
    expect(
      window.sessionStorage.getItem('nebulens-active-generation-session-by-user-v1'),
    ).toBeNull();
  });

  it('rebuilds a generation session from server history when browser indexes are missing', async () => {
    historyMocks.batches = [mockHistoryBatch('server-history-batch', '服务端保留的历史')];

    renderRoute('/generate');

    expect(await screen.findByRole('button', { name: '查看图片：服务端保留的历史' })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByLabelText('当前路由').textContent).toMatch(/^\/generate\?session=/),
    );
    const stored = JSON.parse(
      window.localStorage.getItem('nebulens-generation-sessions-v1') ?? '[]',
    ) as Array<{ batchIds?: string[] }>;
    expect(stored[0]?.batchIds).toEqual(['server-history-batch']);
  });

  it('restores server history after the same account logs out and back in', async () => {
    const view = renderRoute('/generate');
    expect(
      await screen.findByRole('region', { name: '图像生成工作区' }, { timeout: 3000 }),
    ).toBeVisible();

    act(() => {
      authMocks.user = null;
      authMocks.isAuthenticated = false;
    });
    view.rerender(<RouteFixture entry="/generate" />);

    act(() => {
      authMocks.user = {
        id: 'admin',
        email: 'admin@example.com',
        username: 'admin',
        isAdmin: true,
      };
      authMocks.isAuthenticated = true;
      historyMocks.batches = [mockHistoryBatch('relogin-batch', '重新登录后的历史')];
    });
    view.rerender(<RouteFixture entry="/generate" />);

    expect(await screen.findByRole('button', { name: '查看图片：重新登录后的历史' })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByLabelText('当前路由').textContent).toMatch(/^\/generate\?session=/),
    );
  });

  it('does not replace a prompt handoff with a remembered session', () => {
    const session = createGenerationSession('旧会话');
    attachGenerationBatch(session.id, 'old-batch', '旧会话');
    rememberGenerationSession('admin', session.id);
    historyMocks.batches = [mockHistoryBatch('old-batch', '旧会话')];

    renderRoute('/generate?prompt=%E6%96%B0%E7%9A%84%E5%88%9B%E4%BD%9C');

    expect(screen.getByLabelText('当前路由')).toHaveTextContent(
      '/generate?prompt=%E6%96%B0%E7%9A%84%E5%88%9B%E4%BD%9C',
    );
    expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent('新的创作');
    expect(screen.queryByRole('button', { name: '查看图片：旧会话' })).not.toBeInTheDocument();
  });

  it('starts a real automatic generation entry instead of restoring a remembered session', async () => {
    const session = createGenerationSession('旧会话');
    attachGenerationBatch(session.id, 'old-batch', '旧会话');
    rememberGenerationSession('admin', session.id);
    historyMocks.batches = [mockHistoryBatch('old-batch', '旧会话')];

    renderRoute({
      pathname: '/generate',
      search:
        '?prompt=%E8%87%AA%E5%8A%A8%E7%94%9F%E6%88%90%E7%9A%84%E6%96%B0%E7%94%BB%E9%9D%A2&aspect=16%3A9&count=1&isPublic=false',
      state: { autoGenerate: true },
    });

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    expect(generation.generate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '自动生成的新画面' }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('当前路由').textContent).toMatch(/^\/generate\?session=/),
    );
    expect(screen.getByLabelText('当前路由')).not.toHaveTextContent(session.id);
    // The new session only shows its own batches; the old one stays in history.
    expect(screen.queryByRole('button', { name: '查看图片：旧会话' })).not.toBeInTheDocument();
  });

  it('does not restore a remembered session for a state-only automatic entry', async () => {
    const session = createGenerationSession('旧会话');
    attachGenerationBatch(session.id, 'old-batch', '旧会话');
    rememberGenerationSession('admin', session.id);
    historyMocks.batches = [mockHistoryBatch('old-batch', '旧会话')];

    renderRoute({ pathname: '/generate', state: { autoGenerate: true } });

    await waitFor(() =>
      expect(screen.getByLabelText('当前路由')).toHaveAttribute('data-has-state', 'false'),
    );
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/generate$/);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '查看图片：旧会话' })).not.toBeInTheDocument();
  });

  it('does not restore after the bare route has already been initialized', async () => {
    renderRoute('/generate');
    // The page settles on the bare route once the account's projects have been read.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    act(() => {
      historyMocks.batches = [mockHistoryBatch('late-batch', '另一标签页的会话')];
      const session = createGenerationSession('另一标签页的会话');
      attachGenerationBatch(session.id, 'late-batch', '另一标签页的会话');
      rememberGenerationSession('admin', session.id);
    });

    await waitFor(() =>
      expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/generate$/),
    );
    expect(
      screen.queryByRole('button', { name: '查看图片：另一标签页的会话' }),
    ).not.toBeInTheDocument();
  });

  it('recovers current history instead of a session remembered by another account', async () => {
    const session = createGenerationSession('账号 A 的会话');
    attachGenerationBatch(session.id, 'account-a-batch', '账号 A 的会话');
    rememberGenerationSession('account-a', session.id);
    historyMocks.batches = [mockHistoryBatch('admin-batch', '当前账号的历史')];

    renderRoute('/generate');

    expect(await screen.findByRole('button', { name: '查看图片：当前账号的历史' })).toBeVisible();
    expect(screen.getByLabelText('当前路由')).not.toHaveTextContent(session.id);
    expect(
      screen.queryByRole('button', { name: '查看图片：账号 A 的会话' }),
    ).not.toBeInTheDocument();
  });

  it('goes back to a project kept on the server instead of gathering its pictures anew', async () => {
    historyMocks.batches = [mockHistoryBatch('server-batch', '服务器上的项目')];
    let answer: (projects: unknown[]) => void = () => undefined;
    projectMocks.pending = new Promise((resolve) => {
      answer = resolve;
    });

    renderRoute('/generate');
    await screen.findByRole('textbox', { name: '图像提示词' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Until the account's projects are known, its pictures are not gathered into a new session.
    expect(getGenerationSessions()).toEqual([]);
    expect(screen.getByLabelText('当前路由')).toHaveTextContent(/^\/generate$/);

    await act(async () => {
      answer([
        {
          id: 'server-project',
          title: '服务器上的项目',
          createdAt: '2026-11-16T08:00:00.000Z',
          updatedAt: '2026-11-16T08:05:00.000Z',
          batchIds: ['server-batch'],
          tasks: [],
          turnCount: 0,
        },
      ]);
      await Promise.resolve();
    });

    expect(await screen.findByRole('button', { name: '查看图片：服务器上的项目' })).toBeVisible();
    expect(screen.getByLabelText('当前路由')).toHaveTextContent('/generate?session=server-project');
    expect(getGenerationSessions().map((session) => session.id)).toEqual(['server-project']);
  });

  it('says in the sidebar when changes cannot reach the server', async () => {
    projectMocks.pending = Promise.reject(new Error('offline'));

    renderRoute('/generate');

    expect(
      await screen.findByText('暂时连不上服务器，改动先保存在这台设备上，连上后会自动同步。'),
    ).toHaveAttribute('role', 'status');
  });

  it('keeps session management hidden while preserving the generation workspace', () => {
    renderRoute('/generate');

    expect(screen.queryByRole('alertdialog', { name: '删除历史会话' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '最近会话' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '新建生成' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '图像生成工作区' })).toHaveClass('is-empty');
  });

  it('automatically names a new session from its first generation prompt', async () => {
    const user = userEvent.setup();
    renderRoute('/generate');

    await user.type(screen.getByRole('textbox', { name: '图像提示词' }), '薄雾中的未来海港');
    await user.click(screen.getByRole('button', { name: '生成图片' }));

    await screen.findByRole('button', { name: '生成图片' });
    expect(generation.generate).toHaveBeenCalledTimes(1);
  });

  it('opens the creation template library and carries a template into generation', async () => {
    const user = userEvent.setup();
    renderRoute('/templates');

    expect(await screen.findByRole('region', { name: '创作模板' })).toHaveClass('workspace-page');
    const templatesTitle = screen.getByRole('heading', { level: 1, name: '创作模板' });
    expect(templatesTitle.closest('header')).toHaveClass('operational-page-header');
    expect(within(templatesTitle.closest('header')!).getByText('163 个模板')).toHaveClass(
      'operational-page-header__meta',
    );
    expect(screen.queryByText('NEBULENS / LIBRARY')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索创作模板' })).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(24);
    while (screen.queryByRole('button', { name: '加载更多' })) {
      await user.click(screen.getByRole('button', { name: '加载更多' }));
    }
    expect(screen.getAllByRole('article')).toHaveLength(163);
    const templateImages = within(screen.getByRole('region', { name: '创作模板' })).getAllByRole(
      'img',
    );
    expect(templateImages).toHaveLength(163);
    expect(new Set(templateImages.map((image) => image.getAttribute('src'))).size).toBe(163);
    templateImages.forEach((image) => {
      expect(image).toHaveAttribute(
        'src',
        expect.stringMatching(/^\/media\/templates\/gpt-image2\//),
      );
    });
    const templateCategories = screen
      .getAllByRole('article')
      .map((card) => card.querySelector('small')?.textContent);
    expect(templateCategories.slice(0, 12).every((value) => value !== '动漫漫画')).toBe(true);
    expect(templateCategories.slice(-12).every((value) => value === '动漫漫画')).toBe(true);

    await user.click(screen.getByRole('button', { name: '模板排序' }));
    await user.click(screen.getByRole('menuitemradio', { name: '名称排序' }));
    expect(screen.getAllByRole('button', { name: /预览模板：/ })[0]).toHaveAccessibleName(
      '预览模板：《潮汐兄弟》19 页漫画样张',
    );
    await user.click(screen.getByRole('button', { name: '模板排序' }));
    await user.click(screen.getByRole('menuitemradio', { name: '精选排序' }));

    await user.click(screen.getAllByRole('button', { name: /预览模板：/ })[0]!);
    const preview = await screen.findByRole('dialog');
    expect(screen.getByRole('region', { name: '创作模板' })).not.toContainElement(preview);
    const previewImage = within(preview).getByRole('img');
    const width = Number(previewImage.getAttribute('width'));
    const height = Number(previewImage.getAttribute('height'));
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    expect(preview.style.getPropertyValue('--template-image-ratio')).toBe(String(width / height));
    await waitFor(() =>
      expect(within(preview).getByRole('button', { name: '关闭模板预览' })).toHaveFocus(),
    );
    await user.click(within(preview).getByRole('button', { name: '使用模板' }));
    // The generate route loads lazily, so wait for it rather than assuming it is cached.
    expect(await screen.findByRole('region', { name: '图像生成工作区' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '图像提示词' })).toHaveTextContent(
      '生成一张高端写实渲染图，呈现融合亲自然设计的未来生物科技实验室',
    );
    expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('16:9');
    expect(screen.getByRole('status', { name: '1 张' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: '发布到发现页' })).not.toBeInTheDocument();
    expect(generation.generate).not.toHaveBeenCalled();
  }, 10_000);

  it('keeps history and admin routes', async () => {
    const history = renderRoute('/history');
    expect(await screen.findByRole('region', { name: '个人资产' })).toHaveClass('workspace-page');
    expect(screen.getByRole('heading', { level: 1, name: '资产' }).closest('header')).toHaveClass(
      'operational-page-header',
    );
    history.unmount();
    renderRoute('/admin/users');
    await screen.findByRole('region', { name: '用户管理' });
    expect(
      screen.getByRole('heading', { level: 1, name: '用户管理' }).closest('header'),
    ).toHaveClass('operational-page-header');
    expect(screen.getByRole('region', { name: '用户管理' })).toHaveClass('workspace-page');
    expect(screen.getByRole('button', { name: '创建用户' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByRole('form', { name: '创建新用户' })).not.toBeInTheDocument();
  });
});
