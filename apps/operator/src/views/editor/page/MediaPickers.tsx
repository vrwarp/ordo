import { type CountdownSpec, type Slide, type Media, isPictureFrame, type SlideObject } from '@ordo/domain';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { toast } from '../../../state/toasts.ts';
import { mayAdd, replaceBackgroundWith, fillPictureFrame, replacePictureWith } from '../actions.ts';
import { MediaPickerDialog } from '../BackgroundPicker.tsx';
import { addVideo, newVideo, replaceVideo } from '../mediaOps.ts';
import { change, selectObject } from '../editorStore.ts';
import { newImage, updateObject } from '../ops.ts';
import { CountdownNote } from '../BackgroundReplace.tsx';
import { insertBox, svgDeclared } from '../insertBox.ts';

/** The pictures and videos to choose from, for the background, a new object or one there already. */
export function MediaPickers({
  add,
  bgPick,
  countdown,
  imagePick,
  media,
  openCountdown,
  readOnly,
  readOnlyNow,
  replacePicId,
  replaceVidId,
  setBgPick,
  setImagePick,
  setReplacePicId,
  setReplaceVidId,
  setVideoPick,
  slide,
  videoPick,
}: {
  add: (o: SlideObject) => void;
  bgPick: boolean;
  countdown: CountdownSpec | undefined;
  imagePick: boolean;
  media: (id: string) => Media | undefined;
  openCountdown: () => void;
  readOnly: boolean;
  readOnlyNow: RefObject<boolean>;
  replacePicId: string | null;
  replaceVidId: string | null;
  setBgPick: Dispatch<SetStateAction<boolean>>;
  setImagePick: Dispatch<SetStateAction<boolean>>;
  setReplacePicId: Dispatch<SetStateAction<string | null>>;
  setReplaceVidId: Dispatch<SetStateAction<string | null>>;
  setVideoPick: Dispatch<SetStateAction<boolean>>;
  slide: Slide | undefined;
  videoPick: boolean;
}) {
  return (
    <>
      {bgPick && slide && !readOnly && (
        <MediaPickerDialog
          title="Slide background"
          note={
            countdown && (
              <CountdownNote
                slideId={slide.id}
                inPicker
                onOpen={() => {
                  setBgPick(false);
                  openCountdown();
                }}
              />
            )
          }
          kinds={['image', 'video']}
          backgroundsFirst
          needsSize
          onClose={() => setBgPick(false)}
          onPick={(m) => {
            // The Slide panel's Replace… for this slide (one undo step): an imported slide's bottom
            // background shapes go, its background picture is re-cropped to the new one, a video becomes
            // the slide's motion background (writing backgroundMediaId alone left them drawn over it).
            replaceBackgroundWith(slide.id, m, 'slide');
            setBgPick(false);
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
