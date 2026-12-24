/**
 * A show (design/31) runs one deck as a playlist of its own that is never stored. Its id says so, because a show
 * locks nothing: the deck stays editable while it is presented.
 */
export const SHOW_PLAYLIST_PREFIX = 'show:';

export const isShowPlaylist = (id: string | undefined): boolean => !!id?.startsWith(SHOW_PLAYLIST_PREFIX);
