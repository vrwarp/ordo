/**
 * A show (design/31) runs one deck as a plan of its own that is never stored. Its id says so, because a show
 * locks nothing: the deck stays editable while it is presented.
 */
export const SHOW_PLAN_PREFIX = 'show:';

export const isShowPlan = (id: string | undefined): boolean => !!id?.startsWith(SHOW_PLAN_PREFIX);
