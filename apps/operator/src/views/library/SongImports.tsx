import { api } from '@ordo/client';
import {
  keysLike,
  mergeSong,
  parseKey,
  type ParsedSong,
  type Presentation,
  type WordClash,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Select } from '../../components/fields.tsx';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { answer, doubtsOf, forget, type SongImport, useSongImports } from './songImports.ts';

const STATE: Record<SongImport['state'], [string, string]> = {
  reading: ['Reading', 'amber'],
  added: ['Added', 'green'],
  joined: ['Chart added', 'green'],
  ask: ['A question', 'amber'],
  left: ['Left out', ''],
  failed: ['Not read', 'red'],
};
const n = (x: number, one: string, many: string) => (x ? [`${x} ${x === 1 ? one : many}`] : []);

/** What became of each song file (prd/16 IN-5). */
export function SongImportList() {
  const list = useSongImports((s) => s.list);
  if (!list.length) return null;
  const of = (...s: SongImport['state'][]) => list.filter((i) => s.includes(i.state)).length;
  const asks = list.filter((i) => i.state === 'ask' || keyAsked(i));
  return (
    <div data-song-imports>
      <div className="row small" style={{ padding: '8px 14px', gap: 8 }}>
        <b className="grow" role="status">
          {[
            ...n(of('added'), 'song added', 'songs added'),
            ...n(of('joined'), 'chart added', 'charts added'),
            ...n(asks.length, 'has a question', 'have a question'),
            ...n(of('failed'), 'not read', 'not read'),
            ...n(of('reading'), 'to go', 'to go'),
          ].join(', ')}
        </b>
        <button type="button" className="ghost small" onClick={forget}>
          Clear
        </button>
      </div>
      {[...list]
        .sort((a, b) => Number(asks.includes(b)) - Number(asks.includes(a)))
        .map((i) => (
          <Row key={i.key} i={i} />
        ))}
    </div>
  );
}
const keyAsked = (i: SongImport) => i.state === 'added' && !!i.parsed?.keyGuessed && !keyNow(i);
const keyNow = (i: SongImport) =>
  useLibrary.getState().data.presentations.find((p) => p.id === i.song)?.meta.key;

function Row({ i }: { i: SongImport }) {
  const song = useLibrary((s) => s.data.presentations.find((p) => p.id === i.song));
  const [joining, setJoining] = useState(false);
  const [word, tone] = STATE[i.state];
  const words = i.parsed && !i.parsed.sections.some((s) => s.chart);
  const doubts = doubtsOf(i);
  return (
    <div className="import-row" data-song-import={i.title} data-state={i.state}>
      <div className="row">
        <b className="grow ellipsis">{i.title}</b>
        <span className={`tag ${tone}`}>{word}</span>
      </div>
      {i.why && (
        <div className="small" role="alert">
          {i.why}
        </div>
      )}
      {i.state === 'added' && words && (
        <span className="small muted">Words only: there are no chords in it.</span>
      )}
      {i.state === 'added' && song && i.parsed?.keyGuessed && !song.meta.key && (
        <KeyQuestion p={song} guess={i.parsed.key!} />
      )}
      {doubts.length > 0 && (
        <span className="small band-warn">
          Look at {doubts.length === 1 ? 'one line' : `${doubts.length} lines`}: {doubts[0]!.text}
        </span>
      )}
      {i.state === 'ask' && (
        <>
          <span className="small">
            “{song?.title}” is in the library already
            {i.parsed?.ccli && song?.meta.ccli?.trim() === i.parsed.ccli
              ? `, with the same CCLI number (${i.parsed.ccli})`
              : ''}
            .
          </span>
          <div className="row wrap" style={{ gap: 6 }}>
            {!words && (
              <button type="button" className="small primary" onClick={() => setJoining(true)}>
                Add the chart to it
              </button>
            )}
            <button type="button" className="small" onClick={() => void answer(i, 'both')}>
              Keep both
            </button>
            <button type="button" className="small" onClick={() => void answer(i, 'leave')}>
              Leave it out
            </button>
          </div>
        </>
      )}
      {joining && song && (
        <JoinDialog
          p={song}
          f={i.parsed!}
          onClose={() => setJoining(false)}
          onJoin={async (take) => {
            await answer(i, take);
            setJoining(false);
          }}
        />
      )}
      {(i.state === 'added' || i.state === 'joined') && i.song && (
        <div className="row">
          <button
            type="button"
            className="small"
            onClick={() => navigate({ name: 'edit', id: i.song!, from: { name: 'library', tab: 'import' } })}
          >
            Open
          </button>
        </div>
      )}
    </div>
  );
}

function KeyQuestion({ p, guess }: { p: Presentation; guess: string }) {
  const [key, setKey] = useState(guess);
  return (
    <div className="row small" style={{ gap: 6 }} data-key-question>
      <span>No key is named. It looks like</span>
      <Select
        ariaLabel={`Key of ${p.title}`}
        value={key}
        options={[...new Set([...keysLike(parseKey(guess)!), guess])].map((k) => ({ value: k, label: k }))}
        onChange={setKey}
      />
      <button
        type="button"
        className="small primary"
        onClick={() =>
          void api<Presentation>(`/presentations/${p.id}`, {
            method: 'PUT',
            json: { ...p, meta: { ...p.meta, key } },
          }).then(
            (s) => {
              upsertLocal('presentations', s);
              useSongImports.setState((x) => ({ list: [...x.list] }));
            },
            (e) => toast(errorText(e), 'error'),
          )
        }
      >
        Yes, it is in {key}
      </button>
    </div>
  );
}

/** What a file brings to a song that is there: chords, and a choice for each line whose words differ (IN-4). */
export function JoinDialog({
  p,
  f,
  onClose,
  onJoin,
}: {
  p: Presentation;
  f: ParsedSong;
  onClose: () => void;
  onJoin: (take: WordClash[]) => Promise<void>;
}) {
  const m = useMemo(() => mergeSong(p, f), [p, f]);
  const [take, setTake] = useState<ReadonlySet<WordClash>>(new Set());
  const [busy, setBusy] = useState(false);
  const choose = (c: WordClash, file: boolean) =>
    setTake((t) => {
      const next = new Set(t);
      if (file) next.add(c);
      else next.delete(c);
      return next;
    });
  const got = p.sections.filter((s) => m.charts.has(s.id)).map((s) => s.label);
  return (
    <Dialog
      title={`Add the chart to “${p.title}”`}
      onClose={onClose}
      width={640}
      footer={
        <>
          <span className="grow" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !(m.charts.size + m.added.length)}
            onClick={() => {
              setBusy(true);
              void onJoin([...take]).finally(() => setBusy(false));
            }}
          >
            Add the chart
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }} data-join>
        <span>
          Its slides, orders and past services stay as they are.{' '}
          {got.length ? `Chords for ${got.join(', ')}.` : 'None of its sections has these words.'}
          {m.added.length ? ` New, for the band only: ${m.added.map((s) => s.label).join(', ')}.` : ''}
        </span>
        {m.without.length > 0 && (
          <span className="small band-warn">The file has nothing for {m.without.join(', ')}.</span>
        )}
        {m.clashes.length > 0 && <b>These words are different. Which are right?</b>}
        {m.clashes.map((c, i) => (
          <fieldset key={`${c.section}-${c.here}`} className="band-clash" data-clash>
            <legend className="small muted">{c.label}</legend>
            <label className="check">
              <input
                type="radio"
                name={`clash-${i}`}
                checked={!take.has(c)}
                onChange={() => choose(c, false)}
              />
              <span>
                {c.here} <span className="muted small">on the slides</span>
              </span>
            </label>
            <label className="check">
              <input
                type="radio"
                name={`clash-${i}`}
                checked={take.has(c)}
                onChange={() => choose(c, true)}
              />
              <span>
                {c.file} <span className="muted small">in the file</span>
              </span>
            </label>
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}
