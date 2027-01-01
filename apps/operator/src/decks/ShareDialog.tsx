import { api, ApiFailure } from '@ordo/client';
import { isTemplate } from '@ordo/domain';
import {
  ACCOUNT_ROUTES,
  type ShareCan,
  type SharesRes,
  type ShareTargetReq,
  type ShareTargetRes,
  type ShareTargets,
  type ShareWith,
} from '@ordo/protocol';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Icon, type IconName } from '../components/Icons.tsx';
import { visualView } from '../components/keepVisible.ts';
import { accessTo, mayPass, teamOf } from '../lib/access.ts';
import { useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { errorText, toast } from '../state/toasts.ts';
import { outOfBoothAgreed, pathOf, putShare, refused } from './actions.ts';
import { ask } from './dialogs.ts';
import { savedDeck } from './download.ts';
import { sharedUrl } from './route.ts';
import {
  askWhom,
  boothToo,
  CAN,
  fromFolder,
  goneWithLink,
  knownShares,
  nobodyFound,
  openTo,
  type Shared,
  type ShareLine,
  shareChoices,
  shareLines,
  shareSent,
  type Target,
  targetsFor,
  wholeAddress,
} from './shareRules.ts';

/**
 * Who has a deck or folder (design/34 §4.2): people, teams, Booth and everyone, each change made at once. Below it, for a
 * deck, the links for people without an account; on a hub without accounts they are all there is.
 */
export function ShareDialog(props: { what: Shared; id: string; name: string; onClose: () => void }) {
  const { what, id, name, onClose } = props;
  const accounts = useLibrary((s) => !!s.data.access);
  const access = useLibrary((s) => accessTo(s.data, what === 'deck' ? 'presentations' : 'folders', id));
  const template = useLibrary(
    (s) => what === 'deck' && s.data.presentations.some((p) => p.id === id && isTemplate(p)),
  );
  // A link shows slides to an audience, and a template has none.
  const links = what === 'deck' && !template && mayPass(access);
  /** How many links work now; undefined: not known yet. */
  const [count, setCount] = useState<number>();
  if (!accounts)
    return (
      <Dialog title={`Share “${name}”`} onClose={onClose} width={520}>
        <Links id={id} />
      </Dialog>
    );
  return (
    <Dialog title={`Share ${what === 'folder' ? 'the folder ' : ''}“${name}”`} onClose={onClose} width={600}>
      <div className="share" data-share={what}>
        <People
          key={id}
          what={what}
          template={template}
          id={id}
          name={name}
          links={links ? count : 0}
          onClose={onClose}
        />
        {links && <LinksFolded id={id} n={count} onCount={setCount} />}
      </div>
    </Dialog>
  );
}

// ---- people, teams, Booth, everyone ----

function People({
  what,
  template,
  id,
  name,
  links,
  onClose,
}: {
  what: Shared;
  /** It is for starting decks from: who may view it can use it. */
  template: boolean;
  id: string;
  name: string;
  /** The links that work now; undefined: not known, and nothing is said of who else can open it. */
  links: number | undefined;
  onClose: () => void;
}) {
  const at = pathOf(what, id);
  // Someone else changes who has it, or its folder's shares change: the hub says so with the item, and it is read again.
  const access = useLibrary((s) => accessTo(s.data, what === 'deck' ? 'presentations' : 'folders', id));
  const me = useSession((s) => s.me?.person);
  const [res, setRes] = useState<SharesRes>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [giving, setGiving] = useState(false);
  const asked = useRef(0);
  const read = async () => {
    const mine = ++asked.current;
    try {
      const r = await api<SharesRes>(`${at}/shares`);
      if (mine !== asked.current) return;
      setRes(r);
      setFailed(undefined);
    } catch (e) {
      if (mine === asked.current) setFailed(refused(e, what));
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again whenever the hub says something new about it
  useEffect(() => void read(), [at, access]);

  /** One change; its answer is the list as it is now. */
  const change = async (send: () => Promise<SharesRes>): Promise<SharesRes | undefined> => {
    setBusy(true);
    asked.current++;
    try {
      const r = await send();
      if (r.can) setRes(r);
      else onClose();
      return r;
    } catch (e) {
      toast(refused(e, what), 'error', 8000);
      void read();
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const put = async (w: ShareWith, can: ShareCan | null) => {
    if (w.kind === 'booth' && can === null) {
      // Asked for now: a playlist may have taken the deck in since this window opened.
      if (!(await outOfBoothAgreed(what, id))) return;
    }
    const r = await change(() => putShare(at, { with: w, can }));
    // Whoever ends their own share, or takes out of Booth what they only have there, has it no longer.
    if (r && !r.can)
      toast(
        w.kind === 'booth' ? `“${name}” is not in Booth any more.` : `You no longer have “${name}”.`,
        'ok',
      );
  };

  if (!res)
    return failed ? (
      <div className="banner red">{failed}</div>
    ) : (
      <p className="muted" style={{ margin: 0 }}>
        Asking who has it…
      </p>
    );
  if (res.may !== 'share')
    return (
      <LookOnly
        what={what}
        id={id}
        res={res}
        busy={busy}
        onUnbooth={() => void put({ kind: 'booth' }, null)}
      />
    );
  const view = template ? 'Can use' : CHOICE.view;
  const lines = shareLines(res);
  const { booth, everyone, others } = lines;
  const both = boothToo(lines);
  const team = teamOf(access);
  if (giving)
    return (
      <Give
        what={what}
        res={res}
        me={me?.id}
        team={!!team}
        busy={busy}
        onBack={() => setGiving(false)}
        onGive={async (to, who) => {
          const r = await change(() => api<SharesRes>(`${at}/owner`, { method: 'PUT', json: { to } }));
          if (!r) return;
          setGiving(false);
          toast(`“${name}” belongs to ${who} now.`, 'ok');
        }}
      />
    );
  return (
    <>
      <Finder
        label="Share with a person or a team"
        view={view}
        lines={others}
        owner={res.owner?.id}
        busy={busy}
        onPick={(t, can) => void put(t.with, can)}
      />
      <ul className="share-list" aria-label="Who has it" aria-busy={busy}>
        <Line
          icon={!res.owner ? 'monitor' : team ? 'users' : 'user'}
          name={res.owner ? `${res.owner.name}${res.owner.id === me?.id ? ' (you)' : ''}` : 'Booth'}
          note={team ? 'It lives here: everyone in it can edit it' : undefined}
        >
          <span className="share-fixed">Owner</span>
        </Line>
        {res.owner && (
          <ShareRow
            icon="monitor"
            name="Booth"
            note={
              template
                ? 'For services: decks can be started from it there'
                : 'For services: it can be put into a playlist'
            }
            view={view}
            line={booth}
            busy={busy}
            onSet={(can) => void put({ kind: 'booth' }, can)}
          />
        )}
        <ShareRow
          icon="layers"
          name="Everyone in Decks"
          view={view}
          line={everyone}
          busy={busy}
          onSet={(can) => void put({ kind: 'everyone' }, can)}
        />
        {others.map((l) => (
          <ShareRow
            key={l.key}
            icon={l.with.kind === 'team' ? 'users' : 'user'}
            name={`${l.name}${'id' in l.with && l.with.id === me?.id ? ' (you)' : ''}`}
            note={l.with.kind === 'team' ? 'Team' : undefined}
            view={view}
            line={l}
            busy={busy}
            onSet={(can) => void put(l.with, can)}
          />
        ))}
      </ul>
      {both && (
        <p className="small" data-booth-too>
          {both}
        </p>
      )}
      <p className="muted small">
        {links !== undefined && `${openTo(res, what, links)} `}Whoever runs the church's server can still read
        it.
        {what === 'folder' && ' Decks inside keep their owners.'}
      </p>
      {res.owner && !res.give && (
        <p className="muted small" data-owner-told>
          {team
            ? `The managers of ${res.owner.name} are told what you change here, and can put it back.`
            : `${res.owner.name} is told what you change here, and can put it back.`}
        </p>
      )}
      {res.give && (
        <div>
          <button type="button" className="ghost" disabled={busy} onClick={() => setGiving(true)}>
            Give to someone else…
          </button>
        </div>
      )}
    </>
  );
}

function Line(props: { icon: IconName; name: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <li>
      <Icon name={props.icon} size={20} />
      <span className="grow">
        <span className="share-name" title={props.name}>
          {props.name}
        </span>
        {props.note && <span className="muted small">{props.note}</span>}
      </span>
      {props.children}
    </li>
  );
}

const CHOICE = { none: 'Not shared', view: 'Can view', edit: 'Can edit' } as const;

/** Booth and everyone are always there and can be "Not shared"; a person's or team's line goes with its share. */
function ShareRow(props: {
  icon: IconName;
  name: string;
  note?: string;
  line: Partial<ShareLine>;
  /** What "Can view" is called. */
  view?: string;
  busy: boolean;
  onSet: (can: ShareCan | null) => void;
}) {
  const { line, busy, onSet } = props;
  const always = !line.key || line.key === 'booth' || line.key === 'everyone';
  const choices = shareChoices(line).filter((c) => always || c !== 'none');
  const folder = line.folder;
  return (
    <Line
      icon={props.icon}
      name={props.name}
      note={
        folder ? (
          <>
            {fromFolder(line)}.{' '}
            {folder.id && (
              <button
                type="button"
                className="share-link"
                onClick={() => ask({ do: 'share', what: 'folder', id: folder.id! })}
              >
                Change it there
              </button>
            )}
          </>
        ) : (
          props.note
        )
      }
    >
      {choices.length ? (
        <select
          aria-label={`${props.name}: what they can do`}
          value={line.can ?? 'none'}
          disabled={busy}
          onChange={(e) => onSet(shareSent(line, e.target.value as ShareCan | 'none'))}
        >
          {choices.map((c) => (
            <option key={c} value={c}>
              {c === 'view' ? (props.view ?? CHOICE.view) : CHOICE[c]}
            </option>
          ))}
        </select>
      ) : (
        <span className="share-fixed">
          {line.can === 'view' ? (props.view ?? CHOICE.view) : CHOICE[line.can ?? 'none']}
        </span>
      )}
      {!always && line.own ? (
        <button
          type="button"
          className="gs-round"
          aria-label={`Remove ${props.name}`}
          title="Remove"
          disabled={busy}
          onClick={() => onSet(null)}
        >
          <Icon name="close" size={16} />
        </button>
      ) : (
        <span className="gs-round" aria-hidden="true" />
      )}
    </Line>
  );
}

type Found = ShareTargetRes & { failed?: string };

const LIST_HEIGHT = 264;

/** Puts the list under its field, or above it where there is more room, and no higher than that room. */
function placeList(field: HTMLElement, list: HTMLElement): void {
  const f = field.getBoundingClientRect();
  const view = visualView();
  const under = view.top + view.height - f.bottom - 12;
  const above = f.top - view.top - 12;
  const up = under < Math.min(list.scrollHeight + 2, LIST_HEIGHT) && above > under;
  list.style.maxHeight = `${Math.max(0, Math.min(LIST_HEIGHT, up ? above : under))}px`;
  list.style.width = `${f.width}px`;
  list.style.left = `${f.left}px`;
  list.style.top = `${up ? f.top - 4 - list.offsetHeight : f.bottom + 4}px`;
}

/** Finds people and teams by name. The names are asked for once, when the window opens. */
export function Finder(props: {
  label: string;
  lines: readonly ShareLine[];
  owner?: string;
  busy: boolean;
  only?: 'people';
  /** What "Can view" is called. */
  view?: string;
  onPick: (t: Target, can: ShareCan) => void;
}) {
  const { lines, owner, only, onPick } = props;
  const [all, setAll] = useState<ShareTargets>();
  const [failed, setFailed] = useState<string>();
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [can, setCan] = useState<ShareCan>('view');
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api<ShareTargets>(ACCOUNT_ROUTES.shareTargets).then(setAll, (e) => setFailed(errorText(e)));
  }, []);
  const named = all ? targetsFor(all, lines, owner, typed, only) : [];
  // Somebody may have several Google accounts, and others see the address of one: by another the hub finds them.
  const address = all && !named.length ? wholeAddress(typed) : undefined;
  const [answer, setAnswer] = useState<Found & { address: string }>();
  useEffect(() => {
    if (!address) return;
    let here = true;
    const say = (r: Found) => here && setAnswer({ ...r, address });
    const timer = setTimeout(() => {
      const json: ShareTargetReq = { address };
      api<ShareTargetRes>(ACCOUNT_ROUTES.shareTargets, { method: 'POST', json }).then(say, (e) =>
        say({ failed: errorText(e) }),
      );
    }, 400);
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [address]);
  const asked = address && answer?.address === address ? answer : undefined;
  const found = asked?.person
    ? targetsFor({ people: [asked.person], teams: [] }, lines, owner, '', only)
    : named;
  const shown = found.slice(0, 50);
  const pick = (t: Target | undefined) => {
    if (!t || props.busy) return;
    setTyped('');
    setAt(0);
    setOpen(false);
    onPick(t, can);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step && shown.length) {
      e.preventDefault();
      setOpen(true);
      setAt((n) => (open ? (n + step + shown.length) % shown.length : 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      pick(shown[at]);
    } else if (e.key === 'Escape' && open) {
      // The list closes first; the window at the next Escape.
      e.stopPropagation();
      setOpen(false);
    }
  };
  // Over the window, not in it: opening the list moves nothing. After every render, as what is above may have grown.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => field.current && list.current && placeList(field.current, list.current);
    place();
    const views = [window, window.visualViewport];
    for (const v of views) v?.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      for (const v of views) v?.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  });
  useEffect(() => {
    if (open) box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  return (
    <div
      ref={box}
      className="share-find"
      onKeyDown={onKey}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <div ref={field} className="row">
        <input
          type="text"
          role="combobox"
          className="grow"
          aria-label={props.label}
          aria-expanded={open}
          aria-controls="share-found"
          placeholder={props.label}
          value={typed}
          disabled={!!failed}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setTyped(e.target.value);
            setAt(0);
            setOpen(true);
          }}
        />
        {!only && (
          <select
            aria-label="What they can do"
            value={can}
            onChange={(e) => setCan(e.target.value as ShareCan)}
          >
            <option value="view">{props.view ?? CHOICE.view}</option>
            <option value="edit">{CHOICE.edit}</option>
          </select>
        )}
      </div>
      {failed && <span className="error-text">The names could not be read: {failed}</span>}
      {open && all && (
        <div
          ref={list}
          id="share-found"
          className="share-found"
          role="listbox"
          aria-label="People and teams"
          // The focus stays in the field, also when the scroll bar is pressed.
          onMouseDown={(e) => e.preventDefault()}
        >
          {shown.map((t, i) => (
            <button
              key={`${t.with.kind} ${'id' in t.with ? t.with.id : ''}`}
              type="button"
              role="option"
              aria-selected={i === at}
              className={i === at ? 'at' : ''}
              tabIndex={-1}
              onMouseEnter={() => setAt(i)}
              onClick={() => pick(t)}
            >
              <Icon name={t.with.kind === 'team' ? 'users' : 'user'} size={18} />
              <span className="share-name">{t.name}</span>
              <span className="muted small ellipsis">{t.about}</span>
            </button>
          ))}
          {!shown.length && (
            <p className="muted" role="status">
              {nobodyFound(typed, asked, all.admins)}
            </p>
          )}
          {found.length > shown.length && <p className="muted small">Type a name to see more.</p>}
        </div>
      )}
    </div>
  );
}

/** "Give to someone else…": who owns it, and what that means, before it happens. */
function Give(props: {
  what: Shared;
  res: SharesRes;
  me?: string;
  /** It is a team's, or Booth's. */
  team: boolean;
  busy: boolean;
  onBack: () => void;
  onGive: (to: string | null, who: string) => void;
}) {
  const { what, res, busy } = props;
  const [to, setTo] = useState<{ id: string | null; name: string }>();
  const mine = !!res.owner && res.owner.id === props.me;
  return (
    <div className="col" data-give>
      <b>Give this {what} to someone else</b>
      {to ? (
        <p style={{ margin: 0 }}>
          {to.id
            ? `${to.name} will be the owner: only they can delete it or give it away.`
            : 'Booth will own it. Everyone with Booth can change and delete it, and only an admin can move it out.'}{' '}
          {mine && 'You can still edit it. '}
          {what === 'folder' &&
            (props.team ? 'The decks inside go with it.' : 'The decks inside keep their owners.')}
        </p>
      ) : (
        <>
          <Finder
            label="Who will own it?"
            lines={[]}
            owner={res.owner?.id}
            busy={busy}
            only="people"
            onPick={(t) => 'id' in t.with && setTo({ id: t.with.id, name: t.name })}
          />
          {res.owner && (
            <div>
              <button type="button" className="ghost" onClick={() => setTo({ id: null, name: 'Booth' })}>
                Give it to Booth
              </button>
            </div>
          )}
        </>
      )}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" onClick={to ? () => setTo(undefined) : props.onBack} disabled={busy}>
          Back
        </button>
        {to && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => props.onGive(to.id, to.name)}
          >
            Give it to {to.name}
          </button>
        )}
      </div>
    </div>
  );
}

/** For whoever may not change the shares: whose it is, what they know of it, and whom to ask. */
function LookOnly(props: { what: Shared; id: string; res: SharesRes; busy: boolean; onUnbooth: () => void }) {
  const { what, id, res } = props;
  const a = useLibrary((s) => accessTo(s.data, what === 'deck' ? 'presentations' : 'folders', id));
  const me = useSession((s) => s.me);
  const known = knownShares(a, me?.person?.teams ?? []);
  return (
    <>
      <ul className="share-list" aria-label="Who has it">
        <Line icon={a.owner ? 'user' : 'monitor'} name={a.owner ? a.owner.name || 'Someone' : 'Booth'}>
          <span className="share-fixed">Owner</span>
        </Line>
        {known.map((k) => (
          <Line
            key={k}
            icon={k.startsWith('Booth:') ? 'monitor' : k.startsWith('Everyone') ? 'layers' : 'users'}
            name={k}
          />
        ))}
      </ul>
      <p style={{ margin: 0 }}>
        You {CAN[a.can === 'view' ? 'view' : 'edit']} this {what}. {askWhom(a, what)}
      </p>
      {res.may === 'unbooth' && (
        <div>
          <button type="button" disabled={props.busy} onClick={props.onUnbooth}>
            Remove from Booth
          </button>
        </div>
      )}
    </>
  );
}

// ---- links for people without an account (ADR 0022) ----

/** Links to one deck for people without a PIN or an account. */
type Link = {
  id: string;
  can: 'view' | 'comment' | 'edit';
  notes: boolean;
  createdAt: string;
  expiresAt: string;
  comments: number;
  /** What others answered to those. */
  answers?: number;
};

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
/** Whether other people's devices can open this address at all. */
const onlyHere = () => /^(localhost|127\.|\[::1\])|\.localhost$/.test(location.hostname);

/** With accounts the links come second: folded away, with how many work now. */
function LinksFolded({
  id,
  n,
  onCount,
}: {
  id: string;
  n: number | undefined;
  onCount: (n: number | undefined) => void;
}) {
  return (
    <details className="share-links">
      <summary>Links for people without an account{!!n && ` (${n})`}</summary>
      <Links id={id} onCount={onCount} />
    </details>
  );
}

function Links({ id, onCount }: { id: string; onCount?: (n: number | undefined) => void }) {
  const at = `/presentations/${encodeURIComponent(id)}/links`;
  const [links, setLinks] = useState<Link[]>();
  const [can, setCan] = useState<Link['can']>('comment');
  const [notes, setNotes] = useState(false);
  const [days, setDays] = useState(14);
  const [made, setMade] = useState<{ id: string; url: string }>();
  const making = useRef(false);
  const fresh = useRef<HTMLDivElement>(null);
  const once = useId();
  // Under the people and teams the new link comes below the edge of the window, and it is shown only once.
  useEffect(() => {
    if (!made || !onCount) return;
    fresh.current?.querySelector('button')?.focus({ preventScroll: true });
    fresh.current?.scrollIntoView({ block: 'nearest' });
  }, [made, onCount]);
  useEffect(() => {
    api<Link[]>(at).then(setLinks, (e) => {
      // Not theirs to see since a moment: the window above says so.
      if (onCount && e instanceof ApiFailure && (e.status === 403 || e.status === 404)) return;
      toast(`Links could not be read: ${errorText(e)}`, 'error');
    });
  }, [at, onCount]);
  useEffect(() => onCount?.(links?.length), [links, onCount]);
  const make = async () => {
    // Pressed twice while the hub answers: one link.
    if (making.current) return;
    making.current = true;
    try {
      // The link shows the saved deck: what is on screen now goes first.
      if (!(await savedDeck(id))) return;
      const { secret, ...l } = await api<Link & { secret: string }>(at, {
        method: 'POST',
        json: { can, notes, days },
      });
      setLinks((v) => [...(v ?? []), l]);
      // Said at once: what the window says about the links grows before the new one is brought into sight.
      onCount?.((links?.length ?? 0) + 1);
      setMade({ id: l.id, url: sharedUrl(l.id, secret) });
    } catch (e) {
      toast(`The link was not made: ${errorText(e)}`, 'error');
    } finally {
      making.current = false;
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made!.url);
      toast('Link copied.', 'ok');
    } catch {
      toast('Select the link and copy it.', 'warn');
    }
  };
  const end = async (l: Link, comments = false) => {
    const gone = comments ? goneWithLink(l) : undefined;
    if (
      gone &&
      !(await confirmDialog(
        `End the link and delete ${gone}?`,
        'They go for everyone who works on this deck. This can’t be undone.',
        'End and delete',
        true,
      ))
    )
      return;
    try {
      await api(`${at}/${encodeURIComponent(l.id)}${comments ? '?comments=1' : ''}`, { method: 'DELETE' });
      setLinks((v) => v?.filter((x) => x.id !== l.id));
      if (made?.id === l.id) setMade(undefined);
      if (gone)
        toast(`The link has ended, and ${gone} ${gone === '1 comment' ? 'is' : 'are'} deleted.`, 'ok');
    } catch (e) {
      toast(`The link still works: ${errorText(e)}`, 'error');
    }
  };
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        Anyone with the link sees this deck and nothing else, without {onCount ? 'signing in' : 'a PIN'}.
        Hidden slides are never shown.
      </p>
      {onlyHere() && (
        <div className="banner amber">
          This address works on this computer only. Open Decks at its church address to share a link.
        </div>
      )}
      <div className="col">
        <label className="field">
          <span>They can</span>
          <select value={can} onChange={(e) => setCan(e.target.value as Link['can'])}>
            <option value="comment">look and comment, and read the other comments</option>
            <option value="edit">edit slides (guest edit pass, this deck only)</option>
            <option value="view">only look</option>
          </select>
        </label>
        <label className="field">
          <span>It ends after</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={1}>1 day</option>
            <option value={7}>1 week</option>
            <option value={14}>2 weeks</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />
          Show the speaker notes too
        </label>
        <button type="button" className="primary" onClick={() => void make()}>
          Make a link
        </button>
      </div>
      {made && (
        <div ref={fresh} className="card col" data-new-link>
          <b id={once}>Copy it now: it is not shown again</b>
          <div className="row">
            <input
              readOnly
              aria-label="The link"
              className="grow"
              value={made.url}
              onFocus={(e) => e.target.select()}
            />
            <button type="button" aria-describedby={once} onClick={() => void copy()}>
              Copy
            </button>
          </div>
        </div>
      )}
      {!!links?.length && (
        <div className="col" data-links>
          <b>Links that work now</b>
          {links.map((l) => (
            <div key={l.id} className="row">
              <span className="grow">
                {l.can === 'edit'
                  ? 'Guest edit pass'
                  : l.can === 'comment'
                    ? 'Look and comment'
                    : 'Only look'}
                {l.notes ? ', with notes' : ''}, made {day(l.createdAt)}, ends {day(l.expiresAt)}
              </span>
              <button type="button" className="small danger" onClick={() => void end(l)}>
                End it
              </button>
              {l.comments > 0 && (
                <button type="button" className="small danger" onClick={() => void end(l, true)}>
                  End it and delete its {l.comments} comment{l.comments === 1 ? '' : 's'}…
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
