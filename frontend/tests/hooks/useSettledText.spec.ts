import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useSettledText } from '@/hooks/useSettledText';

function dispatch(type: 'compositionstart' | 'compositionend' | 'focusout'): void {
  act(() => {
    document.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

/** What an input method reports while composing: the run as it now stands. */
function composeRun(data: string): void {
  act(() => {
    document.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data }));
  });
}

it('passes the text through while nothing is being composed', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '做一套' },
  });
  expect(result.current).toBe('做一套');

  rerender({ text: '做一套海报' });
  expect(result.current).toBe('做一套海报');
});

it('holds the text from before an input method starts composing until it ends', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '做一套' },
  });

  dispatch('compositionstart');
  // Pinyin not yet turned into characters is not part of what was written.
  rerender({ text: '做一套f' });
  expect(result.current).toBe('做一套');
  rerender({ text: '做一套fan' });
  expect(result.current).toBe('做一套');

  dispatch('compositionend');
  rerender({ text: '做一套饭' });
  expect(result.current).toBe('做一套饭');
});

it('lets the text through again if the editor loses focus while composing', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '做一套' },
  });

  dispatch('compositionstart');
  rerender({ text: '做一套f' });
  expect(result.current).toBe('做一套');

  // Leaving the editor ends any composition, so nothing can stay held after it.
  dispatch('focusout');
  expect(result.current).toBe('做一套f');
});

it('holds the text as it stands when each composition begins, not as it was at mount', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '' },
  });
  rerender({ text: '做一套' });

  dispatch('compositionstart');
  rerender({ text: '做一套f' });
  expect(result.current).toBe('做一套');
  dispatch('compositionend');
  rerender({ text: '做一套饭' });
  expect(result.current).toBe('做一套饭');

  // The next word starts from what the last one became.
  dispatch('compositionstart');
  rerender({ text: '做一套饭h' });
  expect(result.current).toBe('做一套饭');
});

it('sees letters deleted inside a composition at once', () => {
  // Android keyboards compose whole words, and backspacing into a word composes it again.
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '' },
  });
  rerender({ text: 'cats' });

  dispatch('compositionstart');
  rerender({ text: 'ca' });
  expect(result.current).toBe('ca');
});

it('leaves out a composition typed mid-text, and the characters it replaces', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '做一套海报' },
  });

  dispatch('compositionstart');
  // Typed between characters already there: only the pinyin is left out.
  rerender({ text: '做一套xin海报' });
  expect(result.current).toBe('做一套海报');
  // Typed over a selection: the characters it replaces are gone as well.
  rerender({ text: '做一套xin' });
  expect(result.current).toBe('做一套');
});

it('leaves out what is typed over a selection, even where it matches the letters it replaces', () => {
  // "logo" selected and retyped as biao: the o biao ends with is pinyin, not the logo's o.
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: '做一个logo' },
  });

  dispatch('compositionstart');
  for (const run of ['b', 'bi', 'bia', 'biao']) {
    composeRun(run);
    rerender({ text: `做一个${run}` });
    expect(result.current).toBe('做一个');
  }
});

it('finds the composed run where it is typed, not where the same letters stand earlier', () => {
  // Pinyin typed at the end starts like the English word at the front.
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: 'logo 设计' },
  });

  dispatch('compositionstart');
  composeRun('lo');
  rerender({ text: 'logo 设计lo' });
  expect(result.current).toBe('logo 设计');
});

it('leaves out the whole word an Android keyboard is composing again', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: 'a logo' },
  });

  dispatch('compositionstart');
  for (const run of ['log', 'lo', 'loo', 'look']) {
    composeRun(run);
    rerender({ text: `a ${run}` });
    expect(result.current).toBe('a ');
  }
});

it('leaves out kana typed over a selection, through to the kanji they become', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: 'これはかんじです' },
  });

  dispatch('compositionstart');
  for (const run of ['k', 'か', 'かn', 'かん', 'かんじ', '漢字']) {
    composeRun(run);
    rerender({ text: `これは${run}です` });
    expect(result.current).toBe('これはです');
  }
});

it('reads only what was written when the same letters surround a change', () => {
  // With no word from the input method on what it composes, deletions and insertions next to
  // repeated letters are still told apart from what was there.
  const cases: Array<[before: string, now: string, settled: string]> = [
    ['haha', 'ha', 'ha'],
    ['banana', 'bana', 'bana'],
    ['ab', 'abb', 'ab'],
    ['做一张 iPhone', '做一张 iPhonene', '做一张 iPhone'],
  ];
  for (const [before, now, settled] of cases) {
    const { result, rerender, unmount } = renderHook(({ text }) => useSettledText(text), {
      initialProps: { text: before },
    });
    dispatch('compositionstart');
    rerender({ text: now });
    expect(result.current).toBe(settled);
    dispatch('compositionend');
    unmount();
  }
});

it('never splits a character outside the Basic Multilingual Plane', () => {
  const { result, rerender } = renderHook(({ text }) => useSettledText(text), {
    initialProps: { text: 'hi😀' },
  });

  dispatch('compositionstart');
  rerender({ text: 'hi😁' });
  expect(result.current).toBe('hi');
  expect(result.current).not.toMatch(/[\uD800-\uDFFF]/u);
});
