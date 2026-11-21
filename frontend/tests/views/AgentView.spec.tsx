import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

import type * as ImagesApi from '@/services/api/imagesApi';

// jsdom has no PointerEvent; a mouse event carries the button, position and keys a canvas reads.
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}
Object.defineProperty(window, 'PointerEvent', { configurable: true, value: TestPointerEvent });

const skills = vi.hoisted(() => ({
  fetchSkillForms: vi.fn(),
  planSkill: vi.fn(),
  selectSkillForBrief: vi.fn(),
  planFreely: vi.fn(),
}));
vi.mock('@/services/api/skillsApi', () => skills);

const images = vi.hoisted(() => ({ fetchOutputBlob: vi.fn(), uploadReferenceImages: vi.fn() }));
vi.mock('@/services/api/imagesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof ImagesApi>()),
  fetchOutputBlob: images.fetchOutputBlob,
  uploadReferenceImages: images.uploadReferenceImages,
}));

const downloads = vi.hoisted(() => ({ downloadUrl: vi.fn() }));
vi.mock('@/utils/download', () => downloads);

const projects = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  fetchProject: vi.fn(),
  saveProject: vi.fn(),
  saveProjectTurn: vi.fn(),
  saveProjectNodes: vi.fn(),
  deleteProject: vi.fn(),
}));
vi.mock('@/services/api/projectsApi', () => projects);

const generation = vi.hoisted(() => ({ generate: vi.fn(), cancel: vi.fn() }));
vi.mock('@/hooks/useImageGeneration', () => ({
  useImageGeneration: () => ({
    isLoading: false,
    error: null,
    statusMessage: '',
    generate: generation.generate,
    cancel: generation.cancel,
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-a', username: 'user-a' },
    isAuthenticated: true,
    isLoading: false,
    isAdmin: false,
    logout: vi.fn(),
  }),
}));
const quotaMocks = vi.hoisted(() => ({ remaining: 18 }));
vi.mock('@/hooks/useImageQuota', () => ({
  useImageQuota: () => ({
    quota: {
      total: 20,
      remaining: quotaMocks.remaining,
      checkedInToday: false,
      dailyCheckInReward: 5,
    },
    isLoading: false,
    refresh: vi.fn().mockResolvedValue(undefined),
    checkIn: vi.fn(),
  }),
}));
vi.mock('@/hooks/useImageApiKey', () => ({
  useImageApiKey: () => ({ status: { configured: false }, isLoading: false }),
}));

const historyMocks = vi.hoisted(() => ({ batches: [] as unknown[] }));
vi.mock('@/hooks/useImageHistory', () => ({
  useImageHistory: () => ({
    batches: historyMocks.batches,
    isHydrated: true,
    isHydrating: false,
    hydrateError: null,
    removeWithUndo: vi.fn(() => () => true),
    pendingRemovalIds: [],
    removeBatch: vi.fn(),
  }),
}));

import { ToastProvider } from '@/components/common/ToastProvider';
import {
  addAgentTurn,
  AGENT_CONVERSATIONS_STORAGE_KEY,
  resetAgentConversationsForTests,
} from '@/hooks/useAgentConversation';
import { getCanvasLayout, markBoardSpread, replaceCanvasLayout } from '@/hooks/useCanvasLayout';
import {
  attachGenerationBatch,
  createGenerationSession,
  resetGenerationSessionsForTests,
  upsertGenerationTask,
} from '@/hooks/useGenerationSessions';
import { resetProjectSyncForTests } from '@/hooks/useProjectSync';
import { agentRequestState } from '@/utils/agentRequest';
import { AgentView } from '@/views/AgentView';

const PLAN = {
  title: '雨夜城市',
  outputs: [
    { id: 'image-1', label: '主视觉', aspect: '3:4', prompt: '雨夜的未来城市，竖版构图' },
    { id: 'image-2', label: '方图', aspect: '1:1', prompt: '雨夜的未来城市，方图构图' },
  ],
};

const ECOMMERCE_FORM = {
  id: 'ecommerce',
  label: '电商主图',
  description: '填商品和卖点，一次出主图、场景图和卖点图',
  reference: 'optional',
  referenceLabel: '商品图',
  fields: [
    { id: 'product', label: '商品名称', kind: 'text', required: true, maxLength: 30 },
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
};

/** A skill that needs only a picture: what it is told is optional. */
const RESTYLE_FORM = {
  id: 'restyle',
  label: '风格重绘',
  description: '上传一张图，构图不变，一次出水彩、动漫、油画三种画风',
  reference: 'required',
  referenceLabel: '要重绘的图片',
  fields: [{ id: 'extra', label: '补充要求', kind: 'text', maxLength: 40 }],
  outputs: [
    { id: 'watercolor', label: '水彩' },
    { id: 'anime', label: '日系动漫' },
  ],
};

function Probe() {
  const location = useLocation();
  return (
    <output aria-label="当前路由" data-state={location.state === null ? 'none' : 'some'}>
      {`${location.pathname}${location.search}`}
    </output>
  );
}

type Entry = string | { pathname: string; search?: string; state?: unknown };

/** A project listed in the sidebar, whose link opens it while the page stays on screen. */
interface SidebarProject {
  id: string;
  title: string;
}

function renderAgent(entry: Entry = '/agent', sidebar: readonly SidebarProject[] = []) {
  const tree = () => (
    <MemoryRouter initialEntries={[entry]}>
      <ToastProvider>
        <Probe />
        {sidebar.map((project) => (
          <Link key={project.id} to={`/agent?session=${project.id}`}>
            {project.title}
          </Link>
        ))}
        <Routes>
          <Route path="/agent" element={<AgentView />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>
  );
  const view = render(tree());
  // Rendered again in place, the page reads what the mocked hooks hold now, such as history.
  return { ...view, refresh: () => view.rerender(tree()) };
}

async function send(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByRole('textbox', { name: 'Agent 提示词' }), text);
  await user.click(screen.getByRole('button', { name: '发送给 Agent' }));
}

/** Types after what the composer holds, where a click on its empty space puts the caret. */
async function typeAtEnd(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(document.querySelector('.agent-composer .agent-chat-input__surface')!);
  await user.keyboard(text);
}

/** Picks a skill from the composer's skill library; its card heads the composer. */
async function pickSkill(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('button', { name: '技能库' }));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(label) }));
  return screen.findByRole('group', { name: `技能：${label}` });
}

/** Picks a picture on the canvas; the next request goes with it as its reference. */
async function pickOnCanvas(name: string) {
  const picture = await screen.findByRole('button', { name });
  fireEvent.pointerDown(picture, { button: 0, clientX: 5, clientY: 5 });
  fireEvent.pointerUp(screen.getByRole('region', { name: '画布' }), {
    button: 0,
    clientX: 5,
    clientY: 5,
  });
}

function historyBatch(
  batchId: string,
  id: string,
  prompt: string,
  record: Record<string, unknown> = {},
) {
  const settings = {
    prompt,
    model: 'gpt-image-2',
    count: 1,
    aspectRatio: '1:1',
    resolution: 'standard',
    isPublic: false,
    referenceIds: [],
  };
  return {
    batchId,
    createdAt: '2026-11-16T08:00:00.000Z',
    prompt,
    model: 'gpt-image-2',
    settings,
    entries: [
      {
        record: {
          id,
          batchId,
          createdAt: '2026-11-16T08:00:00.000Z',
          prompt,
          model: 'gpt-image-2',
          aspectRatio: '1:1',
          width: 1024,
          height: 1024,
          count: 1,
          resolution: 'standard',
          isPublic: false,
          isFavorite: false,
          ...record,
        },
        imageUrl: `/api/outputs/${id}`,
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetProjectSyncForTests();
  resetGenerationSessionsForTests();
  resetAgentConversationsForTests();
  historyMocks.batches = [];
  quotaMocks.remaining = 18;
  // The server has no projects unless a test says so, and takes whatever is saved.
  projects.fetchProjects.mockResolvedValue([]);
  projects.fetchProject.mockResolvedValue(null);
  projects.saveProject.mockResolvedValue(undefined);
  projects.saveProjectTurn.mockResolvedValue(undefined);
  projects.saveProjectNodes.mockResolvedValue(undefined);
  projects.deleteProject.mockResolvedValue(undefined);
  skills.fetchSkillForms.mockResolvedValue([]);
  skills.selectSkillForBrief.mockResolvedValue({ skillId: null, modelUnavailable: false });
  skills.planFreely.mockResolvedValue(PLAN);
  images.fetchOutputBlob.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  images.uploadReferenceImages.mockImplementation((files: File[]) =>
    Promise.resolve(
      files.map((file, index) => ({
        id: `ref-${index}`,
        filename: file.name,
        mime: file.type,
        size: file.size,
      })),
    ),
  );
  let made = 0;
  generation.generate.mockImplementation((options: { prompt: string; aspectRatio: string }) => {
    made += 1;
    const batchId = `agent-batch-${made}`;
    return Promise.resolve({
      batchId,
      aspectRatio: options.aspectRatio,
      generationMode: 'text-to-image',
      entries: [
        {
          record: {
            id: `agent-${made}.png`,
            batchId,
            createdAt: '2026-11-16T08:00:00.000Z',
            prompt: options.prompt,
            model: 'gpt-image-2',
            aspectRatio: options.aspectRatio,
            width: 1024,
            height: 1024,
            count: 1,
            resolution: 'standard',
            isPublic: false,
            isFavorite: false,
          },
          imageUrl: `/api/outputs/agent-${made}.png`,
        },
      ],
    });
  });
});

it('reads a request, shows its plan and what it costs, and makes it only once confirmed', async () => {
  const user = userEvent.setup();
  renderAgent();
  expect(screen.getByRole('heading', { name: '要出什么物料？' })).toBeInTheDocument();

  await send(user, '雨夜的未来城市，做两张');

  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  expect(plan).toHaveTextContent('2 张 · 预计 2 积分');
  // The go-ahead hands the work to the Agent, so it wears the AI's gradient.
  expect(within(plan).getByRole('button', { name: '开始生成' })).toHaveClass('agent-plan__start');
  expect(within(plan).getByText('雨夜的未来城市，竖版构图')).toBeInTheDocument();
  const steps = screen.getByRole('list', { name: 'Agent 的步骤' });
  expect(steps).toHaveTextContent(/理解需求 \d+\.\ds/);
  expect(steps).toHaveTextContent('按需求自己规划画面');
  expect(steps).toHaveTextContent('规划了 2 张图');
  expect(skills.selectSkillForBrief).toHaveBeenCalledWith('雨夜的未来城市，做两张', false);
  expect(generation.generate).not.toHaveBeenCalled();
  // The request names its sender: sessions are kept in storage every account on the device
  // shares, and the sidebar lists only this account's.
  const stored = JSON.parse(
    localStorage.getItem(AGENT_CONVERSATIONS_STORAGE_KEY) ?? '{}',
  ) as Record<string, Array<{ userId?: string }>>;
  expect(
    Object.values(stored)
      .flat()
      .map((turn) => turn.userId),
  ).toEqual(['user-a']);
  await waitFor(() =>
    expect(screen.getByLabelText('当前路由')).toHaveTextContent('/agent?session='),
  );

  await user.click(within(plan).getByRole('button', { name: '开始生成' }));

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(
    generation.generate.mock.calls.map(([options]) => {
      const { prompt, aspectRatio, isShared } = options as {
        prompt: string;
        aspectRatio: string;
        isShared: boolean;
      };
      return [prompt, aspectRatio, isShared];
    }),
  ).toEqual([
    ['雨夜的未来城市，竖版构图', '3:4', true],
    ['雨夜的未来城市，方图构图', '1:1', true],
  ]);
  expect(await screen.findAllByRole('button', { name: /^画布图片：/ })).toHaveLength(2);
  expect(await screen.findByText('生成了 2 张图')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '待确认的方案' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '在画布上查看' })).toBeInTheDocument();
});

it('tells what it read from the request under understanding it, and keeps it', async () => {
  const user = userEvent.setup();
  skills.planFreely.mockResolvedValueOnce({
    ...PLAN,
    points: ['主题：雨夜的未来城市', '数量：两张'],
  });
  renderAgent();

  await send(user, '雨夜的未来城市，做两张');

  const understood = await screen.findByRole('list', { name: '理解到的要点' });
  expect(understood).toHaveTextContent('主题：雨夜的未来城市数量：两张');
  const stored = JSON.parse(
    localStorage.getItem(AGENT_CONVERSATIONS_STORAGE_KEY) ?? '{}',
  ) as Record<string, Array<{ points?: string[] }>>;
  expect(Object.values(stored).flat()[0]?.points).toEqual(['主题：雨夜的未来城市', '数量：两张']);
});

it('says when a plan costs more credits than are left, and lets pictures be dropped to fit', async () => {
  const user = userEvent.setup();
  quotaMocks.remaining = 1;
  renderAgent();

  await send(user, '雨夜的未来城市，做两张');

  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  expect(plan).toHaveTextContent('剩余 1 积分，不够生成这 2 张');
  const start = within(plan).getByRole('button', { name: '开始生成' });
  expect(start).toBeDisabled();

  await user.click(within(plan).getByRole('button', { name: '去掉「方图」' }));

  expect(plan).toHaveTextContent('1 张 · 预计 1 积分');
  // What the Agent planned stays told as it was, with what was dropped after.
  const steps = screen.getByRole('list', { name: 'Agent 的步骤' });
  expect(steps).toHaveTextContent('规划了 2 张图');
  expect(steps).toHaveTextContent('已去掉 1 张');
  expect(plan).not.toHaveTextContent('不够生成');
  expect(within(plan).queryByRole('button', { name: /^去掉/ })).not.toBeInTheDocument();
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: '雨夜的未来城市，竖版构图' }),
  );
});

it('makes a waiting plan with the settings in the composer when it is confirmed', async () => {
  const user = userEvent.setup();
  renderAgent();

  await send(user, '雨夜的未来城市，做两张');
  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  expect(plan).not.toHaveTextContent('仅自己可见');

  // Asked first, the settings can still change before anything is made.
  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  await user.click(
    within(screen.getByRole('group', { name: '可见范围' })).getByRole('menuitemradio', {
      name: '仅自己可见',
    }),
  );
  await user.click(
    within(screen.getByRole('group', { name: '清晰度' })).getByRole('menuitemradio', {
      name: '2K',
    }),
  );
  await user.keyboard('{Escape}');
  expect(plan).toHaveTextContent('仅自己可见');
  expect(plan).toHaveTextContent('预计 6 积分');

  await user.click(within(plan).getByRole('button', { name: '开始生成' }));

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      prompt: '雨夜的未来城市，竖版构图',
      isShared: false,
      resolution: '2k',
    }),
  );
});

it('runs by itself once told to, and keeps the pictures to their maker when asked', async () => {
  const user = userEvent.setup();
  renderAgent();

  await user.click(screen.getByRole('button', { name: '执行方式' }));
  await user.click(await screen.findByRole('menuitemradio', { name: /自动执行/ }));
  await user.click(screen.getByRole('button', { name: '自定义生成参数' }));
  await user.click(
    within(screen.getByRole('group', { name: '可见范围' })).getByRole('menuitemradio', {
      name: '仅自己可见',
    }),
  );
  await user.keyboard('{Escape}');
  await send(user, '雨夜的未来城市，做两张');

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: '雨夜的未来城市，竖版构图', isShared: false }),
  );
  expect(screen.queryByRole('region', { name: '待确认的方案' })).not.toBeInTheDocument();
  expect(await screen.findByText('生成了 2 张图')).toBeInTheDocument();
});

it('sends the pictures selected on the canvas with the request, as its references', async () => {
  const user = userEvent.setup();
  const session = createGenerationSession('雨夜');
  attachGenerationBatch(session.id, 'old-batch', '旧图');
  historyMocks.batches = [historyBatch('old-batch', 'old.png', '旧图')];
  renderAgent(`/agent?session=${session.id}`);

  const picture = await screen.findByRole('button', { name: '画布图片：旧图' });
  fireEvent.pointerDown(picture, { button: 0, clientX: 5, clientY: 5 });
  fireEvent.pointerUp(screen.getByRole('region', { name: '画布' }), {
    button: 0,
    clientX: 5,
    clientY: 5,
  });
  expect(screen.getByLabelText('作为参考的图')).toHaveTextContent('参考画布上选中的 1 张图');

  await send(user, '参考这张做暖色调');

  await waitFor(() =>
    expect(skills.selectSkillForBrief).toHaveBeenCalledWith('参考这张做暖色调', true),
  );
  expect(images.fetchOutputBlob).toHaveBeenCalledWith('/api/outputs/old.png');
  expect(screen.getByLabelText('参考 1 张图')).toBeInTheDocument();
  // The selection went with the request; the next one starts without it.
  expect(screen.queryByLabelText('作为参考的图')).not.toBeInTheDocument();
  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));
  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({ referenceIds: ['ref-0'] }),
  );
});

it('says the text model could not pick a skill, rather than that no skill fits', async () => {
  const user = userEvent.setup();
  skills.selectSkillForBrief.mockResolvedValueOnce({ skillId: null, modelUnavailable: true });
  renderAgent();

  await send(user, '雨夜的未来城市，做两张');

  // The free plan can still come through once the model answers again.
  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  const steps = screen.getByRole('list', { name: 'Agent 的步骤' });
  const step = within(steps).getByText('文本模型暂不可用，没能挑选技能，改为自己规划画面');
  expect(step.closest('.agent-step')).toHaveAttribute('data-state', 'error');
  expect(steps).not.toHaveTextContent('按需求自己规划画面');
  expect(steps).not.toHaveTextContent('理解需求');
  expect(steps).toHaveTextContent('规划了 2 张图');
});

it('tells in the conversation when a request cannot be planned, and sends it again on asking', async () => {
  const user = userEvent.setup();
  skills.planFreely.mockRejectedValueOnce(
    new Error('Agent 需要文本模型来规划画面，当前没有配置。'),
  );
  renderAgent();

  await send(user, '雨夜');

  const error = await screen.findByText(/Agent 需要文本模型/);
  expect(error.closest('.agent-step')).toHaveAttribute('data-state', 'error');
  expect(generation.generate).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '重新发送' }));
  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  expect(screen.getAllByRole('list', { name: 'Agent 的步骤' })).toHaveLength(2);
});

it('puts a skill whose planning fails back into the composer, with its words, choices and photo', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  skills.planSkill
    .mockRejectedValueOnce(new Error('无法连接到服务器，请检查网络或稍后重试。'))
    .mockResolvedValueOnce({
      title: '电商主图 · 山川绿茶',
      outputs: [{ id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图' }],
    });
  const photo = new File(['photo'], 'tea.png', { type: 'image/png' });
  const { container } = renderAgent();
  const editor = screen.getByRole('textbox', { name: 'Agent 提示词' });

  const bar = await pickSkill(user, '电商主图');
  await user.click(await within(bar).findByRole('button', { name: '风格' }));
  await user.click(screen.getByRole('menuitemradio', { name: '节日促销' }));
  await user.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, photo);
  await typeAtEnd(user, '山川绿茶');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  const error = await screen.findByText('无法连接到服务器，请检查网络或稍后重试。');
  expect(error.closest('.agent-step')).toHaveAttribute('data-state', 'error');
  expect(images.uploadReferenceImages).toHaveBeenCalledWith([photo]);
  expect(skills.planSkill).toHaveBeenCalledWith('ecommerce', {
    brief: '山川绿茶',
    values: { style: '节日促销' },
    hasReference: true,
  });
  // The request is back as it was sent: its words, the choice picked for it, and its photo.
  await waitFor(() => expect(editor).toHaveTextContent('山川绿茶'));
  expect(editor).toHaveTextContent('电商主图');
  expect(
    within(screen.getByRole('group', { name: '技能：电商主图' })).getByRole('button', {
      name: '风格',
    }),
  ).toHaveTextContent('节日促销');
  expect(screen.getByText('参考图 1/14')).toBeInTheDocument();
  // The failed request stays in the conversation, with its reason and a way to send it again.
  expect(screen.getByRole('button', { name: '重新发送' })).toBeInTheDocument();

  await typeAtEnd(user, '，高山云雾');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  expect(skills.planSkill).toHaveBeenCalledTimes(2);
  expect(skills.planSkill).toHaveBeenLastCalledWith('ecommerce', {
    brief: '山川绿茶，高山云雾',
    values: { style: '节日促销' },
    hasReference: true,
  });
  expect(images.uploadReferenceImages).toHaveBeenLastCalledWith([photo]);
});

it('leaves what was typed while a skill was planned, when the skill then fails', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  let rejectPlan!: (error: Error) => void;
  skills.planSkill.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectPlan = reject;
    }),
  );
  renderAgent();
  const editor = screen.getByRole('textbox', { name: 'Agent 提示词' });
  await pickSkill(user, '电商主图');
  await typeAtEnd(user, '山川绿茶');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));
  await screen.findByRole('button', { name: '停止生成' });

  await typeAtEnd(user, '雨夜的未来城市');
  await act(async () => {
    rejectPlan(new Error('无法连接到服务器，请检查网络或稍后重试。'));
    await Promise.resolve();
  });

  expect(await screen.findByText('无法连接到服务器，请检查网络或稍后重试。')).toBeInTheDocument();
  await screen.findByRole('button', { name: '发送给 Agent' });
  expect(editor).toHaveTextContent('雨夜的未来城市');
  expect(editor).not.toHaveTextContent('山川绿茶');
  expect(screen.queryByRole('group', { name: '技能：电商主图' })).not.toBeInTheDocument();
});

it('keeps a skill stopped while it was planned out of the composer, though it then fails', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  let rejectPlan!: (error: Error) => void;
  skills.planSkill.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectPlan = reject;
    }),
  );
  renderAgent();
  const editor = screen.getByRole('textbox', { name: 'Agent 提示词' });
  await pickSkill(user, '电商主图');
  await typeAtEnd(user, '山川绿茶');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  await user.click(await screen.findByRole('button', { name: '停止生成' }));
  expect(await screen.findByText('已取消')).toBeInTheDocument();
  await act(async () => {
    rejectPlan(new Error('无法连接到服务器，请检查网络或稍后重试。'));
    await Promise.resolve();
  });

  await screen.findByRole('button', { name: '发送给 Agent' });
  expect(editor).not.toHaveTextContent('山川绿茶');
  expect(screen.queryByRole('group', { name: '技能：电商主图' })).not.toBeInTheDocument();
  expect(screen.queryByText('无法连接到服务器，请检查网络或稍后重试。')).not.toBeInTheDocument();
});

it('keeps a skill that fails after another project was opened out of that project', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  let rejectPlan!: (error: Error) => void;
  skills.planSkill.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectPlan = reject;
    }),
  );
  const tea = createGenerationSession('山川茶事');
  const city = createGenerationSession('雨夜');
  const photo = new File(['photo'], 'tea.png', { type: 'image/png' });
  const { container } = renderAgent(`/agent?session=${tea.id}`, [tea, city]);
  const editor = screen.getByRole('textbox', { name: 'Agent 提示词' });
  await pickSkill(user, '电商主图');
  await user.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, photo);
  await typeAtEnd(user, '山川绿茶');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));
  await screen.findByRole('button', { name: '停止生成' });

  // Another project is opened from the sidebar while the skill is still being planned.
  await user.click(screen.getByRole('link', { name: '雨夜' }));
  expect(await screen.findByRole('heading', { name: '雨夜' })).toBeInTheDocument();
  await act(async () => {
    rejectPlan(new Error('无法连接到服务器，请检查网络或稍后重试。'));
    await Promise.resolve();
  });

  // The request belongs to the project it was sent from, not to this one's composer.
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '停止生成' })).not.toBeInTheDocument(),
  );
  expect(editor).not.toHaveTextContent('山川绿茶');
  expect(screen.queryByRole('group', { name: '技能：电商主图' })).not.toBeInTheDocument();
  expect(screen.queryByText('参考图 1/14')).not.toBeInTheDocument();
  // Back there, it tells why it failed and can be sent again.
  await user.click(screen.getByRole('link', { name: '山川茶事' }));
  expect(await screen.findByText('无法连接到服务器，请检查网络或稍后重试。')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '重新发送' })).toBeInTheDocument();
});

it('puts a skill back into the composer when a picture picked on the canvas cannot be read', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  skills.planSkill.mockResolvedValueOnce({
    title: '电商主图 · 山川绿茶',
    outputs: [{ id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图' }],
  });
  images.fetchOutputBlob.mockRejectedValueOnce(new Error('网络中断'));
  const session = createGenerationSession('山川茶事');
  attachGenerationBatch(session.id, 'old-batch', '旧图');
  historyMocks.batches = [historyBatch('old-batch', 'old.png', '旧图')];
  renderAgent(`/agent?session=${session.id}`);
  const editor = screen.getByRole('textbox', { name: 'Agent 提示词' });
  await pickOnCanvas('画布图片：旧图');
  const bar = await pickSkill(user, '电商主图');
  await user.click(await within(bar).findByRole('button', { name: '风格' }));
  await user.click(screen.getByRole('menuitemradio', { name: '节日促销' }));
  await typeAtEnd(user, '山川绿茶');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  expect(await screen.findByText('没能读取选中的参考图，请稍后重试。')).toBeInTheDocument();
  expect(skills.planSkill).not.toHaveBeenCalled();
  // The request is back as it was sent: its words, its choice and the picture picked for it.
  await waitFor(() => expect(editor).toHaveTextContent('山川绿茶'));
  expect(editor).toHaveTextContent('电商主图');
  expect(
    within(screen.getByRole('group', { name: '技能：电商主图' })).getByRole('button', {
      name: '风格',
    }),
  ).toHaveTextContent('节日促销');
  expect(screen.getByLabelText('作为参考的图')).toHaveTextContent('参考画布上选中的 1 张图');

  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  expect(images.fetchOutputBlob).toHaveBeenCalledTimes(2);
  expect(skills.planSkill).toHaveBeenCalledWith('ecommerce', {
    brief: '山川绿茶',
    values: { style: '节日促销' },
    hasReference: true,
  });
});

it('picks the pictures picked on the canvas again when a skill sent with them fails', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  skills.planSkill.mockRejectedValueOnce(new Error('无法连接到服务器，请检查网络或稍后重试。'));
  const session = createGenerationSession('山川茶事');
  attachGenerationBatch(session.id, 'old-batch', '旧图');
  historyMocks.batches = [historyBatch('old-batch', 'old.png', '旧图')];
  renderAgent(`/agent?session=${session.id}`);
  await pickOnCanvas('画布图片：旧图');
  await pickSkill(user, '电商主图');
  await typeAtEnd(user, '山川绿茶');
  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  expect(await screen.findByText('无法连接到服务器，请检查网络或稍后重试。')).toBeInTheDocument();
  expect(skills.planSkill).toHaveBeenCalledWith('ecommerce', {
    brief: '山川绿茶',
    values: {},
    hasReference: true,
  });
  // Picked again, the picture goes with the request when it is sent again.
  expect(await screen.findByLabelText('作为参考的图')).toHaveTextContent('参考画布上选中的 1 张图');
});

it('puts the photos handed over with a skill from another page back when the skill fails', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  skills.planSkill
    .mockRejectedValueOnce(new Error('无法连接到服务器，请检查网络或稍后重试。'))
    .mockResolvedValueOnce({
      title: '电商主图 · 山川绿茶',
      outputs: [{ id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图' }],
    });
  const photo = new File(['photo'], 'tea.png', { type: 'image/png' });
  renderAgent({
    pathname: '/agent',
    state: agentRequestState('山川绿茶', [photo], undefined, {
      id: 'ecommerce',
      choices: { style: '节日促销' },
    }),
  });

  expect(await screen.findByText('无法连接到服务器，请检查网络或稍后重试。')).toBeInTheDocument();
  expect(images.uploadReferenceImages).toHaveBeenCalledWith([photo]);
  // The photo is back in the composer with the request, as if it had been added here.
  expect(await screen.findByText('参考图 1/14')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '移除参考图 tea.png' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Agent 提示词' })).toHaveTextContent('山川绿茶');

  await user.click(screen.getByRole('button', { name: '用「电商主图」开始规划' }));

  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  expect(skills.planSkill).toHaveBeenLastCalledWith('ecommerce', {
    brief: '山川绿茶',
    values: { style: '节日促销' },
    hasReference: true,
  });
  expect(images.uploadReferenceImages).toHaveBeenLastCalledWith([photo]);
});

it('starts on a request sent from another page, in the session it came from', async () => {
  const session = createGenerationSession('晨雾');
  renderAgent({
    pathname: '/agent',
    search: `?session=${session.id}`,
    state: agentRequestState('晨雾里的灯塔', []),
  });

  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  expect(screen.getByText('晨雾里的灯塔')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '晨雾' })).toBeInTheDocument();
  const route = screen.getByLabelText('当前路由');
  expect(route).toHaveTextContent(`/agent?session=${session.id}`);
  // The request is read once; a reload does not send it again.
  await waitFor(() => expect(route).toHaveAttribute('data-state', 'none'));
});

it('plans, prices and makes a request from another page with the settings it was written with', async () => {
  const user = userEvent.setup();
  renderAgent({
    pathname: '/agent',
    state: agentRequestState('雨夜的未来城市，做两张', [], {
      model: 'gpt-image-2.5-sunburst',
      resolution: '2k',
      quality: 'high',
    }),
  });

  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  // Two pictures at 2K on sunburst cost 4 credits each.
  expect(plan).toHaveTextContent('2 张 · 预计 8 积分');
  expect(screen.getByRole('button', { name: '自定义生成参数' })).toHaveTextContent('2K · 精细');
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(generation.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      prompt: '雨夜的未来城市，竖版构图',
      model: 'gpt-image-2.5-sunburst',
      resolution: '2k',
      quality: 'high',
    }),
  );
});

it('plans a skill picked on another page with the options chosen there, and asks first', async () => {
  const user = userEvent.setup();
  skills.fetchSkillForms.mockResolvedValue([ECOMMERCE_FORM]);
  skills.planSkill.mockResolvedValue({
    title: '电商主图 · 山川绿茶',
    outputs: [
      { id: 'main', label: '主图', aspect: '1:1', prompt: '山川绿茶主图，右下角写着“¥199”' },
      { id: 'points', label: '卖点图', aspect: '3:4', prompt: '山川绿茶卖点图，列出“高山云雾”' },
    ],
  });
  renderAgent({
    pathname: '/agent',
    state: agentRequestState('山川绿茶，高山云雾', [], undefined, {
      id: 'ecommerce',
      choices: { style: '节日促销' },
    }),
  });

  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  expect(skills.planSkill).toHaveBeenCalledWith('ecommerce', {
    brief: '山川绿茶，高山云雾',
    values: { style: '节日促销' },
    hasReference: false,
  });
  // The skill was picked already; nothing asks the server which one fits.
  expect(skills.selectSkillForBrief).not.toHaveBeenCalled();
  // The request reads as if the skill had been picked here, so sending it again finds it.
  expect(screen.getByText('/电商主图 山川绿茶，高山云雾')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '山川绿茶，高山云雾' })).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Agent 的步骤' })).toHaveTextContent(
    '使用技能「电商主图」',
  );
  expect(plan).toHaveTextContent('2 张 · 预计 2 积分');
  expect(generation.generate).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByLabelText('当前路由')).toHaveAttribute('data-state', 'none'),
  );

  await user.click(within(plan).getByRole('button', { name: '开始生成' }));

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
});

it('starts a picture-only skill handed over with no words', async () => {
  skills.fetchSkillForms.mockResolvedValue([RESTYLE_FORM]);
  skills.planSkill.mockResolvedValue({
    title: '风格重绘',
    outputs: [
      { id: 'watercolor', label: '水彩', aspect: 'auto', prompt: '保留构图，改成水彩画风' },
      { id: 'anime', label: '日系动漫', aspect: 'auto', prompt: '保留构图，改成日系动漫画风' },
    ],
  });
  const photo = new File(['photo'], 'photo.png', { type: 'image/png' });
  renderAgent({
    pathname: '/agent',
    state: agentRequestState('', [photo], undefined, { id: 'restyle', choices: {} }),
  });

  expect(await screen.findByRole('region', { name: '待确认的方案' })).toBeInTheDocument();
  expect(images.uploadReferenceImages).toHaveBeenCalledWith([photo]);
  expect(skills.planSkill).toHaveBeenCalledWith('restyle', {
    brief: '',
    values: {},
    hasReference: true,
  });
  expect(screen.getByRole('list', { name: 'Agent 的步骤' })).toHaveTextContent(
    '使用技能「风格重绘」',
  );
  // With no words the project is named as the canvas names such a request typed on it.
  expect(screen.getByRole('heading', { name: '/风格重绘' })).toBeInTheDocument();
});

it('stops a request while it is being planned, and nothing comes of the plan', async () => {
  const user = userEvent.setup();
  let resolvePlan!: (plan: typeof PLAN) => void;
  skills.planFreely.mockReturnValueOnce(
    new Promise<typeof PLAN>((resolve) => {
      resolvePlan = resolve;
    }),
  );
  renderAgent();

  await send(user, '雨夜');
  await user.click(await screen.findByRole('button', { name: '停止生成' }));

  expect(await screen.findByText('已取消')).toBeInTheDocument();
  await act(async () => {
    resolvePlan(PLAN);
    await Promise.resolve();
  });
  expect(screen.queryByRole('region', { name: '待确认的方案' })).not.toBeInTheDocument();
  expect(generation.generate).not.toHaveBeenCalled();
});

it('sets aside a plan still waiting for a yes when a new request comes', async () => {
  const user = userEvent.setup();
  renderAgent();

  await send(user, '第一个');
  await screen.findByRole('region', { name: '待确认的方案' });
  await send(user, '第二个');

  await waitFor(() =>
    expect(screen.getAllByRole('list', { name: 'Agent 的步骤' })).toHaveLength(2),
  );
  await waitFor(() =>
    expect(screen.getAllByRole('region', { name: '待确认的方案' })).toHaveLength(1),
  );
  expect(screen.getAllByRole('list', { name: 'Agent 的步骤' })[0]).toHaveTextContent('已取消');
});

it('folds the conversation away and brings it back', async () => {
  const user = userEvent.setup();
  renderAgent();

  await user.click(screen.getByRole('button', { name: '收起对话' }));
  expect(screen.queryByRole('complementary', { name: 'Agent 对话' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '展开对话' }));
  expect(screen.getByRole('complementary', { name: 'Agent 对话' })).toBeInTheDocument();
});

it('frames what a request made as a set, downloads it whole, and offers a next step with it', async () => {
  const user = userEvent.setup();
  renderAgent();
  await send(user, '雨夜的未来城市，做两张');
  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));
  expect(await screen.findByText('生成了 2 张图')).toBeInTheDocument();

  const name = await screen.findByRole('button', { name: '选中整套：雨夜城市' });
  expect(name).toHaveTextContent('雨夜城市2 件');
  expect(
    screen.getByRole('button', { name: '画布图片：雨夜的未来城市，竖版构图（主视觉 · 3:4）' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: '画布图片：雨夜的未来城市，方图构图（方图 · 1:1）' }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '下载整套：雨夜城市' }));
  await waitFor(() => expect(downloads.downloadUrl).toHaveBeenCalledTimes(2));
  expect(downloads.downloadUrl.mock.calls).toEqual([
    ['/api/outputs/agent-1.png', '雨夜城市-1-主视觉.png'],
    ['/api/outputs/agent-2.png', '雨夜城市-2-方图.png'],
  ]);

  // A next step goes into the composer, the set picked on the board as its reference.
  await user.click(screen.getByRole('button', { name: '补一张横版 Banner' }));
  expect(screen.getByRole('textbox', { name: 'Agent 提示词' })).toHaveTextContent(
    '按这一套的风格和文字，补一张横版 Banner（16:9）',
  );
  expect(screen.getByLabelText('作为参考的图')).toHaveTextContent('参考画布上选中的 2 张图');
});

it('opens a project kept on the server with its conversation and its places', async () => {
  historyMocks.batches = [historyBatch('batch-1', 'record-1', '茶叶海报')];
  projects.fetchProjects.mockResolvedValue([
    {
      id: 'server-1',
      title: '山川茶事',
      createdAt: '2026-11-16T08:00:00.000Z',
      updatedAt: '2026-11-16T08:05:00.000Z',
      batchIds: ['batch-1'],
      tasks: [],
      turnCount: 1,
    },
  ]);
  let answer: (detail: unknown) => void = () => undefined;
  projects.fetchProject.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );

  renderAgent('/agent?session=server-1');

  // The board waits for the server's places instead of making up its own.
  expect(await screen.findByText('正在载入对话…')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^画布图片/ })).not.toBeInTheDocument();
  expect(window.localStorage.getItem('nebulens.canvas-layout.v1')).toBeNull();

  await act(async () => {
    answer({
      project: {
        id: 'server-1',
        title: '山川茶事',
        createdAt: '2026-11-16T08:00:00.000Z',
        updatedAt: '2026-11-16T08:05:00.000Z',
        batchIds: ['batch-1'],
        tasks: [],
        turnCount: 1,
      },
      turns: [
        {
          id: 'turn-1',
          createdAt: '2026-11-16T08:01:00.000Z',
          brief: '做一张山川茶事的新品海报',
          references: [],
          status: 'done',
          started: 1,
          failed: 0,
          batchIds: ['batch-1'],
          notes: [],
          userId: 'user-a',
        },
      ],
      positions: { 'record-1': { x: 480, y: 260 } },
    });
    await Promise.resolve();
  });

  expect(await screen.findByText('做一张山川茶事的新品海报')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '山川茶事' })).toBeInTheDocument();
  const picture = await screen.findByRole('button', { name: /^画布图片：茶叶海报/ });
  expect(picture.style.left).toBe('480px');
  expect(picture.style.top).toBe('260px');
  expect(projects.saveProjectNodes).not.toHaveBeenCalled();
});

it('saves a new project to the server as it is worked on', async () => {
  const user = userEvent.setup();
  renderAgent();
  await send(user, '雨夜的未来城市，做两张');
  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));
  expect(await screen.findByText('生成了 2 张图')).toBeInTheDocument();

  await waitFor(
    () =>
      expect(projects.saveProjectTurn).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.objectContaining({
          brief: '雨夜的未来城市，做两张',
          status: 'done',
          batchIds: ['agent-batch-1', 'agent-batch-2'],
        }),
      ),
    { timeout: 3000 },
  );
  const projectId = (projects.saveProject.mock.calls.at(-1) as [string, unknown])[0];
  expect(projects.saveProject).toHaveBeenLastCalledWith(
    projectId,
    expect.objectContaining({ batchIds: ['agent-batch-1', 'agent-batch-2'], tasks: [] }),
  );
  await waitFor(
    () =>
      expect(
        Object.keys((projects.saveProjectNodes.mock.calls.at(-1) as [string, object])[1]),
      ).toEqual(['agent-1.png', 'agent-2.png']),
    { timeout: 3000 },
  );
});

it('makes room once for the sets of a board laid out before sets were framed', async () => {
  const session = createGenerationSession('旧画布');
  attachGenerationBatch(session.id, 'batch-a', '第一套');
  attachGenerationBatch(session.id, 'batch-b', '第二套');
  historyMocks.batches = [
    historyBatch('batch-a', 'a.png', '第一套'),
    historyBatch('batch-b', 'b.png', '第二套'),
  ];
  const settings = historyMocks.batches.map((batch) => (batch as { settings: object }).settings);
  (['第一套', '第二套'] as const).forEach((title, index) =>
    addAgentTurn(session.id, {
      id: `turn-${index}`,
      createdAt: `2026-11-16T08:0${index}:00.000Z`,
      brief: title,
      references: [],
      status: 'done',
      planTitle: title,
      plan: { skillLabel: title, steps: [{ label: '主图', settings: settings[index] as never }] },
      started: 1,
      failed: 0,
      batchIds: [index === 0 ? 'batch-a' : 'batch-b'],
      notes: [],
      userId: 'user-a',
    }),
  );
  // One picture gap apart, as boards were laid out before sets had frames and names.
  const close = { 'a.png': { x: 0, y: 0 }, 'b.png': { x: 0, y: 344 } };
  replaceCanvasLayout(session.id, close);

  const first = renderAgent(`/agent?session=${session.id}`);
  const lower = await screen.findByRole('button', { name: /^画布图片：第二套/ });
  await waitFor(() => expect(lower.style.top).toBe('440px'));
  expect(screen.getByRole('button', { name: /^画布图片：第一套/ }).style.top).toBe('0px');
  first.unmount();

  // Put close again by hand, they stay where the user wants them.
  replaceCanvasLayout(session.id, close);
  renderAgent(`/agent?session=${session.id}`);
  const again = await screen.findByRole('button', { name: /^画布图片：第二套/ });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(again.style.top).toBe('344px');
});

it('puts a text fix made on the generate page where its set ends when the canvas opens', async () => {
  const session = createGenerationSession('山川茶事');
  historyMocks.batches = [
    historyBatch('batch-1', 'poster.png', '第一套主图'),
    historyBatch('batch-2', 'square.png', '第一套方图'),
    historyBatch('batch-3', 'later.png', '第二套主图'),
    historyBatch('fix-batch', 'fix.png', '请只修改图中的文字'),
  ];
  historyMocks.batches.forEach((batch) => {
    const { batchId, prompt } = batch as { batchId: string; prompt: string };
    attachGenerationBatch(session.id, batchId, prompt);
  });
  const settingsOf = (index: number) =>
    (historyMocks.batches[index] as { settings: object }).settings as never;
  const done = {
    references: [],
    status: 'done' as const,
    failed: 0,
    notes: [],
    userId: 'user-a',
  };
  addAgentTurn(session.id, {
    ...done,
    id: 'turn-1',
    createdAt: '2026-11-16T08:00:00.000Z',
    brief: '第一套',
    planTitle: '第一套',
    plan: {
      skillLabel: '第一套',
      steps: [
        { label: '主图', settings: settingsOf(0) },
        { label: '方图', settings: settingsOf(1) },
      ],
    },
    started: 2,
    batchIds: ['batch-1', 'batch-2'],
    batchLabels: { 'batch-1': '主图', 'batch-2': '方图' },
    // Fixed on the generate page while the canvas was closed.
    redraws: { 'fix-batch': 'square.png' },
  });
  addAgentTurn(session.id, {
    ...done,
    id: 'turn-2',
    createdAt: '2026-11-16T08:05:00.000Z',
    brief: '第二套',
    planTitle: '第二套',
    plan: { skillLabel: '第二套', steps: [{ label: '主图', settings: settingsOf(2) }] },
    started: 1,
    batchIds: ['batch-3'],
    batchLabels: { 'batch-3': '主图' },
  });
  replaceCanvasLayout(session.id, {
    'poster.png': { x: 0, y: 0 },
    'square.png': { x: 344, y: 0 },
    'later.png': { x: 0, y: 464 },
  });
  markBoardSpread(session.id);

  renderAgent(`/agent?session=${session.id}`);

  // Beside the set it fixes, not under the set made after it.
  const fix = await screen.findByRole('button', { name: /^画布图片：请只修改图中的文字/ });
  await waitFor(() => expect([fix.style.left, fix.style.top]).toEqual(['688px', '0px']));
});

it('draws a failed piece retried on the canvas where its card was, as part of its set', async () => {
  const user = userEvent.setup();
  const session = createGenerationSession('雨夜城市');
  const [poster, square] = PLAN.outputs.map((output) => output.prompt) as [string, string];
  historyMocks.batches = [historyBatch('batch-1', 'poster.png', poster)];
  attachGenerationBatch(session.id, 'batch-1', poster);
  const squareSettings = {
    ...(historyMocks.batches[0] as { settings: object }).settings,
    prompt: square,
  } as never;
  attachGenerationBatch(session.id, 'pending-failed', square);
  upsertGenerationTask(session.id, {
    id: 'pending-failed',
    createdAt: '2026-11-16T08:00:30.000Z',
    settings: squareSettings,
    error: '上游超时',
  });
  addAgentTurn(session.id, {
    id: 'turn-1',
    createdAt: '2026-11-16T08:00:00.000Z',
    brief: '雨夜的未来城市，做两张',
    references: [],
    status: 'done',
    planTitle: '雨夜城市',
    plan: {
      skillLabel: '雨夜城市',
      steps: [
        {
          label: '主视觉',
          settings: (historyMocks.batches[0] as { settings: object }).settings as never,
        },
        { label: '方图', settings: squareSettings },
      ],
    },
    started: 2,
    failed: 1,
    batchIds: ['batch-1'],
    batchLabels: { 'batch-1': '主视觉' },
    notes: [],
    userId: 'user-a',
  });
  replaceCanvasLayout(session.id, {
    'poster.png': { x: 0, y: 0 },
    'pending-failed#0': { x: 344, y: 0 },
  });
  markBoardSpread(session.id);
  renderAgent(`/agent?session=${session.id}`);
  expect(await screen.findByText('生成了 1 张图，1 张失败')).toBeInTheDocument();

  await user.click(await screen.findByRole('button', { name: '重试' }));

  const made = await screen.findByRole('button', { name: new RegExp(`^画布图片：${square}`) });
  expect([made.style.left, made.style.top]).toEqual(['344px', '0px']);
  expect(await screen.findByText('生成了 2 张图')).toBeInTheDocument();
  // Neither the card's place nor the placeholder's is left behind on the board.
  await waitFor(() =>
    expect(Object.keys(getCanvasLayout(session.id)).sort()).toEqual(['agent-1.png', 'poster.png']),
  );
});

it('frames the card of a piece that failed with the set it was planned for', async () => {
  const user = userEvent.setup();
  let made = 0;
  generation.generate.mockImplementation((options: { prompt: string; aspectRatio: string }) => {
    made += 1;
    if (made === 2) return Promise.reject(new Error('上游超时'));
    return Promise.resolve({
      batchId: 'agent-batch-1',
      aspectRatio: options.aspectRatio,
      generationMode: 'text-to-image',
      entries: [
        {
          record: {
            id: 'agent-1.png',
            batchId: 'agent-batch-1',
            createdAt: '2026-11-16T08:00:00.000Z',
            prompt: options.prompt,
            model: 'gpt-image-2',
            aspectRatio: options.aspectRatio,
            width: 1024,
            height: 1024,
            count: 1,
            resolution: 'standard',
            isPublic: false,
            isFavorite: false,
          },
          imageUrl: '/api/outputs/agent-1.png',
        },
      ],
    });
  });
  renderAgent();
  await send(user, '雨夜的未来城市，做两张');
  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));
  expect(await screen.findByText('生成了 1 张图，1 张失败')).toBeInTheDocument();

  // Picking the whole set picks the failure card too: it sits inside the frame.
  await user.click(await screen.findByRole('button', { name: '选中整套：雨夜城市' }));
  const failed = document.querySelector<HTMLElement>('.agent-node--error');
  expect(failed).not.toBeNull();
  expect(failed).toHaveAttribute('data-selected', 'true');
});

it('redraws a picture whose text came out wrong, by itself, and says so under the request', async () => {
  const user = userEvent.setup();
  skills.planFreely.mockResolvedValueOnce({
    title: '茶叶海报',
    outputs: [{ id: 'image-1', label: '主视觉', aspect: '1:1', prompt: '茶叶海报，写着“¥199”' }],
  });
  const view = renderAgent();
  await send(user, '做一张茶叶海报，写上 ¥199');
  const plan = await screen.findByRole('region', { name: '待确认的方案' });
  await user.click(within(plan).getByRole('button', { name: '开始生成' }));
  expect(await screen.findByText('生成了 1 张图')).toBeInTheDocument();

  // History comes back with the vision model's reading: the price is written wrong.
  historyMocks.batches = [
    historyBatch('agent-batch-1', 'agent-1.png', '茶叶海报，写着“¥199”', {
      analysisStatus: 'done',
      textCheck: { status: 'issues', segments: [{ text: '¥199', found: '¥169', ok: false }] },
    }),
  ];
  view.refresh();

  await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
  expect(images.fetchOutputBlob).toHaveBeenCalledWith('/api/outputs/agent-1.png');
  expect((generation.generate.mock.calls[1]?.[0] as { prompt: string }).prompt).toContain(
    '请只修改图中的文字',
  );
  expect(screen.getByText('「主视觉」的文字有误，正在自动重画。')).toBeInTheDocument();
  expect(
    await screen.findByRole('button', { name: /^画布图片：请只修改图中的文字.*（主视觉 · 重画/ }),
  ).toBeInTheDocument();
});
