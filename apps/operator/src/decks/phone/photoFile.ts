import { isSvgFile } from '../../services/upload.ts';

/** The longest side a photo is sent with: twice what a full screen shows. */
const LONGEST = 3840;
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
export const HEIC_WORDS =
  'This photo is HEIC, which this browser cannot read. Choose “Most compatible” in the camera settings, or share it as JPEG.';

const isHeic = (f: Pick<File, 'name' | 'type'>) => /hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);

/**
 * A photo as it is sent from a phone (design/28 §3.9): turned the way it was taken, no larger than a screen needs, and
 * without where and when it was taken. Drawing it again does all three, so none of it leaves the phone.
 */
export async function photoToSend(file: File): Promise<File> {
  if (isSvgFile(file)) throw new Error('Choose a photo (JPEG, PNG or WebP).');
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(isHeic(file) ? HEIC_WORDS : 'This file could not be read as a photo.');
  }
  const canvas = document.createElement('canvas');
  try {
    const f = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    canvas.width = Math.max(1, Math.round(picture.width * f));
    canvas.height = Math.max(1, Math.round(picture.height * f));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This phone could not prepare the photo.');
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    // What may be see-through stays so.
    const type = /png|webp/.test(file.type) ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.9));
    if (!blob) throw new Error('This phone could not prepare the photo.');
    const name = file.name.replace(/\.[^.]*$/, '') || 'Photo';
    return new File([blob], `${name}.${type === 'image/png' ? 'png' : 'jpg'}`, { type });
  } finally {
    picture.close();
    // Safari keeps a canvas's memory until it is collected.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** The screen stays on for as long as `work` takes: a phone that sleeps stops an upload. */
export async function awake<T>(work: () => Promise<T>): Promise<T> {
  let lock: WakeLockSentinel | undefined;
  try {
    lock = await navigator.wakeLock?.request('screen');
  } catch {
    /* not offered, or low on battery */
  }
  try {
    return await work();
  } finally {
    void lock?.release().catch(() => undefined);
  }
}
