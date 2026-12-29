import { type Presentation, type Slide, slideAtStep } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { linkAreas } from '../lib/linkAreas.ts';
import { controller } from '../services/controller.ts';
import { onFontsChanged } from '../services/fonts.ts';
import {
  endShow,
  forgetNumber,
  listenToWindow,
  showKey,
  showLinks,
  typeNumber,
  useShow,
} from '../services/show.ts';
import { useLive } from '../state/live.ts';
import { endPractice } from './practice.ts';

export type ShowRun = {
  running: boolean;
  deck?: Presentation;
  slides: Slide[];
  slideId?: string;
  slide?: Slide;
  /** The slide as the audience has it: with what its clicks brought so far (design/36). */
  onScreen?: Slide;
  /** The clicks within the slide, and how many are made. */
  clicks: number;
  made: number;
  /** Ends the show, once. */
  end: () => void;
};

/**
 * What a running show needs of its page, with the slides in a window of their own (PresenterView) or over this page
 * (HereShow): the keys, what the slides' page asks for, and the links on the slide. `onEnd` hears of the end with the
 * slide shown last.
 */
export function useShowRun(id: string, onEnd: (last: string | undefined) => void): ShowRun {
  const deckId = useShow((s) => s.deckId);
  const windowClosed = useShow((s) => s.windowClosed);
  const where = useShow((s) => s.where);
  const cues = useLive((s) => s.state.cues);
  const live = useLive((s) => s.state.live);
  const held = useLive((s) => s.state.held);
  const deck = useLive((s) => s.state.resolved?.presentations[id]);
  const running = deckId === id;
  const here = where === 'here';
  const slideId = live === undefined ? undefined : cues[live]?.slideId;
  const slides = useMemo(() => deck?.sections.flatMap((s) => s.slides) ?? [], [deck]);
  // After Update show the slide on the screens is the one from before, until the speaker moves on.
  const slide = held ? held.deck.sections[0]?.slides[0] : slides.find((s) => s.id === slideId);
  const clicks = (live === undefined ? undefined : cues[live]?.clicks) ?? 0;
  const made = useLive((s) => s.state.step?.n) ?? 0;
  const onScreen = useMemo(() => slide && (clicks ? slideAtStep(slide, made) : slide), [slide, clicks, made]);

  const [fonts, setFonts] = useState(0);
  useEffect(() => onFontsChanged(() => setFonts((n) => n + 1)), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a font that arrives moves the words; a window opened again asks
  useEffect(() => {
    if (running) showLinks(onScreen ? linkAreas(onScreen) : []);
  }, [running, onScreen, fonts, windowClosed]);

  const ending = useRef(false);
  const last = useRef<string | undefined>(undefined);
  last.current = slideId ?? last.current;
  const end = () => {
    const ctl = controller();
    if (!ctl || ending.current) return;
    ending.current = true;
    if (where === 'practice') endPractice(ctl);
    else endShow(ctl);
    onEnd(last.current);
  };
  const endRef = useRef(end);
  endRef.current = end;

  useEffect(() => {
    if (!running) return;
    const ctl = controller();
    if (!ctl) return;
    const off = listenToWindow(ctl, () => endRef.current());
    const onKey = (e: KeyboardEvent) => {
      if (
        !here &&
        (e.defaultPrevented || (e.target as Element | null)?.closest?.('[data-keys="off"], input, textarea'))
      )
        return;
      // The page under the slides hears nothing.
      if (here) e.stopImmediatePropagation();
      // A number, then Enter: before a button that has the focus takes the Enter.
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && typeNumber(ctl, e.key)) {
        e.preventDefault();
        return;
      }
      const a = showKey(e);
      if (!a) {
        // A clicker's start button sends F5 or Escape: neither reloads, and only over this page Escape ends the show.
        if (e.key === 'F5' || e.key === 'Escape') e.preventDefault();
        if (here && e.key === 'Escape') endRef.current();
        return;
      }
      // Space and Enter on a focused button press that button.
      if (
        !here &&
        (e.key === ' ' || e.key === 'Enter') &&
        (e.target as Element | null)?.closest?.('button, a')
      )
        return;
      e.preventDefault();
      if (!e.repeat) ctl.dispatch({ id: a }, 'keyboard');
    };
    window.addEventListener('keydown', onKey, here);
    return () => {
      forgetNumber();
      off();
      window.removeEventListener('keydown', onKey, here);
    };
  }, [running, here]);

  return {
    running,
    deck,
    slides,
    slideId,
    slide,
    onScreen,
    clicks,
    made,
    end: () => endRef.current(),
  };
}
