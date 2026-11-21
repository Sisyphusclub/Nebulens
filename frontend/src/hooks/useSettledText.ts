import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * The text as written, without what an input method is still composing. While pinyin is
 * typed, the letters not yet turned into characters sit in the editor's text; this notes the
 * text as it stood when composing began and, until composing ends, leaves out the run being
 * composed, so whatever is read from a prompt changes only with real characters. Characters
 * deleted or typed over while composing are gone at once. An Android keyboard composes a
 * Latin word as a whole, so such a word counts once it is finished.
 */
export function useSettledText(text: string): string {
  const latest = useRef(text);
  const [held, setHeld] = useState<string | null>(null);
  /** The run as the input method last reported it, if it has. */
  const [run, setRun] = useState('');

  // Kept current right after each commit, so composing always holds the text it started from.
  useLayoutEffect(() => {
    latest.current = text;
  }, [text]);

  useEffect(() => {
    const hold = (): void => {
      setHeld(latest.current);
      setRun('');
    };
    const update = (event: Event): void => {
      setRun(event instanceof CompositionEvent ? event.data : '');
    };
    const release = (): void => {
      setHeld(null);
      setRun('');
    };
    document.addEventListener('compositionstart', hold);
    document.addEventListener('compositionupdate', update);
    document.addEventListener('compositionend', release);
    // Leaving the editor ends any composition, so a missed compositionend cannot keep it held.
    document.addEventListener('focusout', release);
    return () => {
      document.removeEventListener('compositionstart', hold);
      document.removeEventListener('compositionupdate', update);
      document.removeEventListener('compositionend', release);
      document.removeEventListener('focusout', release);
    };
  }, []);

  return held === null ? text : withoutComposing(held, text, run);
}

/**
 * `text` without the run being composed. When the input method has said what that run is,
 * it comes out where it stands: the place where what precedes it starts `held`, the text
 * from when composing began, and what follows it ends `held`. A run that happens to repeat
 * the letters it is typed over is told apart that way. Otherwise the run is whatever stands
 * between the start and the end the text shares with `held`. Counted in code points, so no
 * character is ever split.
 */
function withoutComposing(held: string, text: string, run: string): string {
  const before = Array.from(held);
  const now = Array.from(text);
  const composed = Array.from(run);

  if (composed.length > 0) {
    for (let at = 0; at + composed.length <= now.length; at += 1) {
      const tail = now.length - at - composed.length;
      if (
        at + tail <= before.length &&
        composed.every((char, index) => now[at + index] === char) &&
        now.slice(0, at).every((char, index) => before[index] === char) &&
        now
          .slice(at + composed.length)
          .every((char, index) => before[before.length - tail + index] === char)
      ) {
        return now.slice(0, at).join('') + now.slice(at + composed.length).join('');
      }
    }
  }

  let start = 0;
  while (start < before.length && start < now.length && before[start] === now[start]) {
    start += 1;
  }
  let end = 0;
  while (
    end < before.length - start &&
    end < now.length - start &&
    before[before.length - 1 - end] === now[now.length - 1 - end]
  ) {
    end += 1;
  }
  return now.slice(0, start).join('') + now.slice(now.length - end).join('');
}
