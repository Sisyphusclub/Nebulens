import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted((): { userId: string | null } => ({ userId: 'user-a' }));
const api = vi.hoisted(() => ({
  generateImage: vi.fn(),
  uploadReferenceImages: vi.fn(),
}));
const history = vi.hoisted(() => ({ addImageRecord: vi.fn() }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: auth.userId === null ? null : { id: auth.userId },
    isAuthenticated: auth.userId !== null,
  }),
}));
vi.mock('@/hooks/useImageHistory', () => history);
vi.mock('@/services/api/imagesApi', () => ({
  ImageApiError: class ImageApiError extends Error {
    status?: number;
    code?: string;
    requestId?: string;
    details?: Record<string, unknown>;
  },
  createGenerateRequest: (input: unknown) => input,
  generateImage: api.generateImage,
  uploadReferenceImages: api.uploadReferenceImages,
}));

import { useImageGeneration } from '@/hooks/useImageGeneration';
import { ImageApiError } from '@/services/api/imagesApi';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

beforeEach(() => {
  auth.userId = 'user-a';
  api.generateImage.mockReset();
  api.uploadReferenceImages.mockReset();
  history.addImageRecord.mockReset();
});

describe('useImageGeneration', () => {
  it('reports uploaded reference ids even when the generation then fails', async () => {
    api.uploadReferenceImages.mockResolvedValue([{ id: 'ref-up-1' }, { id: 'ref-up-2' }]);
    api.generateImage.mockRejectedValue(new Error('upstream failed'));
    const onReferencesUploaded = vi.fn();
    const { result } = renderHook(() => useImageGeneration());

    await act(async () => {
      await expect(
        result.current.generate({
          prompt: '雨夜',
          referenceFiles: [new File(['a'], 'a.png', { type: 'image/png' })],
          onReferencesUploaded,
        }),
      ).rejects.toThrow();
    });

    expect(onReferencesUploaded).toHaveBeenCalledWith(['ref-up-1', 'ref-up-2']);
    expect(api.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ referenceIds: ['ref-up-1', 'ref-up-2'] }),
      expect.anything(),
    );
  });

  it('preserves quality for supported models and strips it from gpt-image-2', async () => {
    api.generateImage.mockResolvedValue({
      batchId: 'batch-quality',
      aspectRatio: '1:1',
      generationMode: 'text-to-image',
      images: [
        {
          id: 'quality.png',
          outputUrl: '/api/outputs/quality.png',
          filename: 'quality.png',
          mime: 'image/png',
          width: 1024,
          height: 1024,
        },
      ],
    });
    history.addImageRecord.mockImplementation((record: unknown) => ({
      record,
      imageUrl: '/api/outputs/quality.png',
    }));
    const { result } = renderHook(() => useImageGeneration());

    await act(async () => {
      await result.current.generate({
        prompt: 'flare',
        model: 'gpt-image-2.5-flare',
        quality: 'max',
      });
    });
    expect(api.generateImage).toHaveBeenLastCalledWith(
      expect.objectContaining({ model: 'gpt-image-2.5-flare', quality: 'max' }),
      expect.any(AbortSignal),
    );
    expect(history.addImageRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ model: 'gpt-image-2.5-flare', quality: 'max' }),
    );

    await act(async () => {
      await result.current.generate({ prompt: 'legacy', model: 'gpt-image-2', quality: 'max' });
    });
    const legacyRequest = api.generateImage.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(legacyRequest).not.toHaveProperty('quality');
    expect(history.addImageRecord.mock.calls[1]?.[0]).not.toHaveProperty('quality');
  });

  it('asks for an image only its maker can see, and records it that way', async () => {
    api.generateImage.mockResolvedValue({
      batchId: 'batch-private',
      aspectRatio: '1:1',
      generationMode: 'text-to-image',
      images: [
        {
          id: 'private.png',
          outputUrl: '/api/outputs/private.png',
          filename: 'private.png',
          mime: 'image/png',
          width: 1024,
          height: 1024,
        },
      ],
    });
    history.addImageRecord.mockImplementation((record: unknown) => ({
      record,
      imageUrl: '/api/outputs/private.png',
    }));
    const { result } = renderHook(() => useImageGeneration());

    await act(async () => {
      await result.current.generate({ prompt: '私密草图', isShared: false });
    });
    expect(api.generateImage).toHaveBeenLastCalledWith(
      expect.objectContaining({ isShared: false }),
      expect.any(AbortSignal),
    );
    expect(history.addImageRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ isShared: false }),
    );

    // Without a choice the request says nothing, and the server shares the image.
    await act(async () => {
      await result.current.generate({ prompt: '公开作品' });
    });
    expect(api.generateImage.mock.calls[1]?.[0]).not.toHaveProperty('isShared');
    expect(history.addImageRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ isShared: true }),
    );
  });

  it('never asks for a public image, and records new images as not public', async () => {
    api.generateImage.mockResolvedValue({
      batchId: 'batch-not-public',
      aspectRatio: '1:1',
      generationMode: 'text-to-image',
      images: [
        {
          id: 'not-public.png',
          outputUrl: '/api/outputs/not-public.png',
          filename: 'not-public.png',
          mime: 'image/png',
          width: 1024,
          height: 1024,
        },
      ],
    });
    history.addImageRecord.mockImplementation((record: unknown) => ({
      record,
      imageUrl: '/api/outputs/not-public.png',
    }));
    const { result } = renderHook(() => useImageGeneration());

    await act(async () => {
      await result.current.generate({ prompt: '草图' });
    });
    expect(api.generateImage.mock.calls[0]?.[0]).not.toHaveProperty('isPublic');
    expect(history.addImageRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ isPublic: false }),
    );
  });

  it('discards a generation response after the authenticated account changes', async () => {
    const response = deferred<{
      batchId: string;
      aspectRatio: '1:1';
      generationMode: 'text-to-image';
      images: Array<{
        id: string;
        outputUrl: string;
        filename: string;
        mime: string;
        width: number;
        height: number;
      }>;
    }>();
    api.generateImage.mockReturnValueOnce(response.promise);
    const { result, rerender } = renderHook(() => useImageGeneration());

    let pending!: Promise<Awaited<ReturnType<typeof result.current.generate>>>;
    act(() => {
      pending = result.current.generate({ prompt: 'belongs to A' });
    });
    await waitFor(() => expect(api.generateImage).toHaveBeenCalledOnce());

    auth.userId = 'user-b';
    rerender();
    await act(async () => {
      response.resolve({
        batchId: 'batch-a',
        aspectRatio: '1:1',
        generationMode: 'text-to-image',
        images: [
          {
            id: 'a.png',
            outputUrl: '/api/outputs/a.png',
            filename: 'a.png',
            mime: 'image/png',
            width: 1024,
            height: 1024,
          },
        ],
      });
      await expect(pending).rejects.toThrow('生成已停止。');
    });

    expect(history.addImageRecord).not.toHaveBeenCalled();
    expect(result.current.lastBatch).toBeNull();
  });

  it('uses the regular quota message when high-resolution generation runs out', async () => {
    api.generateImage.mockRejectedValueOnce(
      Object.assign(new ImageApiError(429, 'QUOTA_EXHAUSTED', 'quota exhausted'), {
        status: 429,
        code: 'QUOTA_EXHAUSTED',
        details: { quotaScope: 'all' },
      }),
    );
    const { result } = renderHook(() => useImageGeneration());

    await act(async () => {
      await expect(
        result.current.generate({ prompt: 'high resolution', resolution: '2k' }),
      ).rejects.toThrow(
        '积分不足，这次没能生成。每天签到可以领积分，也可以在账户菜单里换用个人 API Key。',
      );
    });
  });

  it('surfaces the daily quota-exhausted message for standard-resolution generation', async () => {
    api.generateImage.mockRejectedValueOnce(
      Object.assign(new ImageApiError(429, 'QUOTA_EXHAUSTED', 'quota exhausted'), {
        status: 429,
        code: 'QUOTA_EXHAUSTED',
        details: { quotaScope: 'daily' },
      }),
    );
    const { result } = renderHook(() => useImageGeneration());

    await act(async () => {
      await expect(result.current.generate({ prompt: 'standard resolution' })).rejects.toThrow(
        '积分不足，这次没能生成。每天签到可以领积分，也可以在账户菜单里换用个人 API Key。',
      );
    });

    expect(result.current.isLoading).toBe(false);
  });
});
