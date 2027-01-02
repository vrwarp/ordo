import {
  type CountdownSpec,
  type Presentation,
  type Slide,
  type Media,
  isPictureFrame,
  type SlideObject,
} from '@ordo/domain';
import { type Dispatch, type RefObject, type SetStateAction, useState } from 'react';
import { Dialog } from '../../../components/Dialog.tsx';
import { toast } from '../../../state/toasts.ts';
import { mayAdd, replaceBackgroundWith, fillPictureFrame, replacePictureWith } from '../actions.ts';
import { MediaPickerDialog } from '../BackgroundPicker.tsx';
import { addVideo, newVideo, replaceVideo, setSlideSound } from '../mediaOps.ts';
import { change, selectObject } from '../editorStore.ts';
import { newImage, updateObject, updateSlide } from '../ops.ts';
import {
  setSongBackground,
  setStandaloneSongBackground,
  songBackgroundTarget,
  type SongBackgroundTarget,
} from '../ops/deckSongs.ts';
import { BackgroundColors, CountdownNote } from '../BackgroundReplace.tsx';
import { insertBox, svgDeclared } from '../insertBox.ts';

function songBackgroundPrompt(target: SongBackgroundTarget): string {
  const title = target.title.trim();
  if (target.kind === 'deck-song')
    return title
      ? `This slide is part of “${title}” (${target.slides} slides). Change the background for just this slide, or for all slides of the song?`
      : `This slide is part of a song (${target.slides} slides). Change the background for just this slide, or for all slides of the song?`;
  return title
    ? `“${title}” has ${target.slides} slides. Change the background for just this slide, or for all slides of the song?`
    : `This song has ${target.slides} slides. Change the background for just this slide, or for all slides of the song?`;
}

/** The pictures and videos to choose from, for the background, a new object or one there already. */
export function MediaPickers({
  add,
  bgPick,
  countdown,
  imagePick,
  media,
  openCountdown,
  openSound,
  p,
  readOnly,
  readOnlyNow,
  replacePicId,
  replaceVidId,
  setBgPick,
  setImagePick,
  setReplacePicId,
  setReplaceVidId,
  setSoundPick,
  setVideoPick,
  slide,
  soundPick,
  videoPick,
}: {
  add: (o: SlideObject) => void;
  bgPick: boolean;
  countdown: CountdownSpec | undefined;
  imagePick: boolean;
  media: (id: string) => Media | undefined;
  openCountdown: () => void;
  openSound: () => void;
  p: Presentation;
  readOnly: boolean;
  readOnlyNow: RefObject<boolean>;
  replacePicId: string | null;
  replaceVidId: string | null;
  setBgPick: Dispatch<SetStateAction<boolean>>;
  setImagePick: Dispatch<SetStateAction<boolean>>;
  setReplacePicId: Dispatch<SetStateAction<string | null>>;
  setReplaceVidId: Dispatch<SetStateAction<string | null>>;
  setSoundPick: Dispatch<SetStateAction<boolean>>;
  setVideoPick: Dispatch<SetStateAction<boolean>>;
  slide: Slide | undefined;
  soundPick: boolean;
  videoPick: boolean;
}) {
  const [bgScope, setBgScope] = useState<{ slideId: string; scope: 'slide' | 'song' }>();
  const closeBgPick = () => {
    setBgScope(undefined);
    setBgPick(false);
  };
  const activeScope = bgPick && slide && bgScope?.slideId === slide.id ? bgScope.scope : undefined;
  const songTarget = bgPick && slide && !readOnly ? songBackgroundTarget(p, slide.id) : undefined;
  const askingBgScope = !!songTarget && !activeScope;
  const wholeSong = !!songTarget && activeScope === 'song';
  return (
    <>
      {bgPick && slide && !readOnly && askingBgScope && songTarget && (
        <Dialog
          title="Slide background"
          onClose={closeBgPick}
          width={460}
          footer={
            <>
              <button type="button" onClick={closeBgPick}>
                Cancel
              </button>
              <button type="button" onClick={() => setBgScope({ slideId: slide.id, scope: 'slide' })}>
                Just this slide
              </button>
              <button
                type="button"
                className="primary"
                autoFocus
                onClick={() => setBgScope({ slideId: slide.id, scope: 'song' })}
              >
                All slides of the song
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>{songBackgroundPrompt(songTarget)}</p>
        </Dialog>
      )}
      {bgPick && slide && !readOnly && !askingBgScope && (
        <MediaPickerDialog
          title={wholeSong ? 'Background for the whole song' : 'Slide background'}
          note={
            !wholeSong && (
              <>
                {countdown && (
                  <CountdownNote
                    slideId={slide.id}
                    inPicker
                    onOpen={() => {
                      closeBgPick();
                      openCountdown();
                    }}
                  />
                )}
                <BackgroundColors p={p} slide={slide} onDone={closeBgPick} />
              </>
            )
          }
          kinds={['image', 'video']}
          backgroundsFirst
          needsSize={!wholeSong}
          onClose={closeBgPick}
          onPick={(m) => {
            if (wholeSong && songTarget) {
              if (songTarget.kind === 'deck-song')
                change((d) => setSongBackground(d, songTarget.use, m.id), { lockExempt: 'background' });
              else change((d) => setStandaloneSongBackground(d, m.id), { lockExempt: 'background' });
            } else {
              // The Slide panel's Replace… for this slide (one undo step): an imported slide's bottom
              // background shapes go, its background picture is re-cropped to the new one, a video becomes
              // the slide's motion background (writing backgroundMediaId alone left them drawn over it).
              replaceBackgroundWith(slide.id, m, 'slide');
            }
            closeBgPick();
          }}
        />
      )}
      {imagePick && !readOnly && (
        <MediaPickerDialog
          title="Insert image"
          kinds={['image']}
          onClose={() => setImagePick(false)}
          onPick={(m) => {
            setImagePick(false);
            // An SVG starts at the size it declares (its media size is its still's, `insertBox`).
            void svgDeclared(m).then((declared) => {
              if (readOnlyNow.current) return;
              if (slide && fillPictureFrame(slide.id, m)) return;
              add(newImage(m.id, insertBox(m, declared)));
            });
          }}
        />
      )}
      {videoPick && !readOnly && (
        <MediaPickerDialog
          title="Insert video"
          kinds={['video']}
          onClose={() => setVideoPick(false)}
          onPick={(m) => {
            setVideoPick(false);
            if (!slide || readOnly || !mayAdd(slide.id, newVideo(m))) return;
            let added: ReturnType<typeof addVideo> | undefined;
            change((q) => {
              added = addVideo(q, slide.id, m);
              return added.p;
            });
            if (!added?.id) return;
            selectObject(added.id);
            if (added.playing)
              toast(
                `This slide already plays “${media(added.playing.play.mediaId)?.name ?? 'a video'}”. A slide can play only one video, so the new one shows its poster image. Choose “Play this one instead” in its Video options to switch.`,
                'warn',
                10000,
              );
          }}
        />
      )}
      {soundPick && slide && !readOnly && (
        <MediaPickerDialog
          title="Slide sound"
          kinds={['audio']}
          onClose={() => setSoundPick(false)}
          onPick={(m) => {
            setSoundPick(false);
            change((q) => updateSlide(q, slide.id, (s) => setSlideSound(s, m)));
            openSound();
          }}
        />
      )}
      {replacePicId && !readOnly && (
        <MediaPickerDialog
          title={
            slide?.objects.some((o) => o.id === replacePicId && isPictureFrame(o))
              ? 'Add an image'
              : 'Replace image'
          }
          kinds={['image']}
          needsSize
          onClose={() => setReplacePicId(null)}
          onPick={(m) => {
            replacePictureWith(replacePicId, m);
            setReplacePicId(null);
          }}
        />
      )}
      {replaceVidId && slide && !readOnly && (
        <MediaPickerDialog
          title="Replace video"
          kinds={['video']}
          onClose={() => setReplaceVidId(null)}
          onPick={(m) => {
            change((q) => updateObject(q, slide.id, replaceVidId, (x) => replaceVideo(x, m)));
            setReplaceVidId(null);
          }}
        />
      )}
    </>
  );
}
