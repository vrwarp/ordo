import { samplePicture } from '../lib/samplePicture.ts';
import type { Presentation } from '@ordo/domain';
import { memo, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog.tsx';
import { Menu, type MenuItem } from '../components/Menu.tsx';
import { accessTo, mayEdit, mayManage, mayPass } from '../lib/access.ts';
import { normalize } from '../lib/deckSearch.ts';
import { useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { SlidePic } from '../views/editor/DeckTools.tsx';
import { newDeck, removeDeck } from './actions.ts';
import { coverSlide, slideCount } from './deckList.ts';
import { ask, shareDeck } from './dialogs.ts';
import { asDeckFile } from './download.ts';
import { newIn, readerOf, useFolder } from './homeStore.ts';
import { ORDO_TEMPLATES, ordoTemplate } from './ordoTemplates.ts';
import { editHash } from './route.ts';
import { STARTERS, starterToSee } from './starters.ts';
import { byLastUsed, lastUsed, templatesByUse } from './templateUse.ts';
import { newTemplate, startFrom, startFromOrdo, templateGroups } from './templates.ts';

/** Where a deck made here goes: the folder, or the team, that Home has open. */
type Into = [folder: string | undefined, team: string | undefined];
const into = (): Into => {
  const { place, id } = useFolder.getState();
  return [id, newIn(place, id)];
};

const look = (id: string) => {
  const [folder, team] = into();
  ask({ do: 'look', id, folder, team });
};

/** Every template there is, in groups, with a search (design/50 §4.1). */
export function TemplatesPage({ q, phone }: { q: string; phone: boolean }) {
  const lib = useLibrary((s) => s.data);
  const reader = useSession(readerOf);
  const words = normalize(useDeferredValue(q));
  const used = useMemo(() => lastUsed(lib), [lib]);
  const groups = useMemo(
    () =>
      templateGroups(lib, reader, words).map((g) => ({ ...g, templates: templatesByUse(g.templates, used) })),
    [lib, reader, words, used],
  );
  const found = (t: { name: string; what: string }) => {
    const h = normalize(`${t.name} ${t.what}`);
    return words.split(' ').every((w) => h.includes(w));
  };
  const ordo = byLastUsed(ORDO_TEMPLATES.filter(found), used, (t) => `ordo-${t.id}`);
  const starters = byLastUsed(
    STARTERS.filter((s) => s.id !== 'blank' && found(s)),
    used,
    (s) => `starter-${s.id}`,
  );
  const [making, setMaking] = useState(false);
  const make = async () => {
    setMaking(true);
    await newTemplate();
    setMaking(false);
  };
  return (
    <div className="decks-home templates" data-templates>
      <header className="decks-head">
        <div className="grow">
          <h1>Templates</h1>
          <p className="muted">
            Click one to see its slides and start a deck from it. The template stays as it is.
          </p>
        </div>
        {!phone && (
          <button type="button" className="primary" disabled={making} onClick={() => void make()}>
            New template
          </button>
        )}
      </header>
      {groups.map((g) => (
        <Group key={g.key} name={g.name} id={g.key}>
          {g.templates.map((p) => (
            <TemplateCard key={p.id} p={p} phone={phone} />
          ))}
        </Group>
      ))}
      {!words && !groups.length && (
        <p className="muted" data-no-templates>
          Your church has no templates yet. Open a deck that turned out well and choose “Save as template…” in
          its File menu.
        </p>
      )}
      {ordo.length > 0 && (
        <Group name="From ordo" id="ordo">
          {ordo.map((t) => (
            <OrdoCard key={t.id} {...t} />
          ))}
        </Group>
      )}
      {starters.length > 0 && (
        <Group name="Simple starts" id="starters">
          {starters.map((s) => (
            <Card
              key={s.id}
              p={starterToSee(s.id)}
              name={s.name}
              about={s.what}
              own={`starter-${s.id}`}
              menu={[
                { label: 'Start a deck from it', onSelect: () => void newDeck(s.id, ...into()) },
                { label: 'Look at the slides', onSelect: () => look(`starter-${s.id}`) },
              ]}
            />
          ))}
        </Group>
      )}
      {words && !groups.length && !ordo.length && !starters.length && (
        <div className="decks-empty">
          <p>No template has “{q.trim()}” in its name or on a slide.</p>
        </div>
      )}
    </div>
  );
}

function Group(props: { name: string; id: string; children: ReactNode }) {
  return (
    <section className="template-group" aria-label={props.name} data-template-group={props.id}>
      <h2>{props.name}</h2>
      <div className="deck-grid">{props.children}</div>
    </section>
  );
}

function Card(props: { p: Presentation; name: string; about: string; menu: MenuItem[]; own?: string }) {
  const { p, name } = props;
  const slide = coverSlide(p);
  return (
    <div className="deck-card template-card" data-template={props.own ?? p.id}>
      <button
        type="button"
        className="deck-cover"
        aria-label={`Look at ${name}`}
        title="See its slides and start a deck from it"
        onClick={() => look(p.id)}
      >
        {slide && <SlidePic slide={samplePicture(p, slide)} deck={p} width={480} />}
      </button>
      <div className="deck-foot">
        <div className="grow">
          <div className="deck-name" title={name}>
            {name}
          </div>
          <div className="deck-meta">{props.about}</div>
        </div>
        <Menu label={`More about ${name}`} icon="moreHorizontal" align="right" items={props.menu} />
      </div>
    </div>
  );
}

const slidesWord = (n: number) => `${n} slide${n === 1 ? '' : 's'}`;

/** What somebody can do with a template; what they may not is not in it. */
export function templateItems(p: Presentation, phone = false): MenuItem[] {
  const a = accessTo(useLibrary.getState().data, 'presentations', p.id);
  return [
    { label: 'Start a deck from it', onSelect: () => void startFrom(p, ...into()) },
    { label: 'Look at the slides', onSelect: () => look(p.id) },
    ...(phone
      ? []
      : [
          ...(mayEdit(a)
            ? [{ label: 'Edit template', onSelect: () => void (location.hash = editHash(p.id)) }]
            : []),
          { label: 'Save as new template…', onSelect: () => ask({ do: 'template', id: p.id }) },
        ]),
    ...(mayPass(a) ? [{ label: 'Share…', onSelect: () => shareDeck(p.id) }] : []),
    ...(phone ? [] : [{ label: 'Save as a file (.ordo)…', onSelect: () => void asDeckFile(p.id) }]),
    ...(mayManage(a) ? [{ label: 'Delete…', danger: true, onSelect: () => void removeDeck(p.id) }] : []),
  ];
}

const TemplateCard = memo(function TemplateCard({ p, phone }: { p: Presentation; phone: boolean }) {
  const a = useLibrary((s) => accessTo(s.data, 'presentations', p.id));
  const by = a.owner && !a.mine ? ` · From ${a.owner.name || 'someone'}` : '';
  return (
    <Card
      p={p}
      name={p.title}
      about={`${slidesWord(slideCount(p))}${by}${mayEdit(a) ? '' : ' · You can use it'}`}
      menu={templateItems(p, phone)}
    />
  );
});

function OrdoCard({ id, name, what }: { id: string; name: string; what: string }) {
  const p = ordoTemplate(id);
  return (
    <Card
      p={p}
      name={name}
      about={what}
      own={id}
      menu={[
        { label: 'Start a deck from it', onSelect: () => void startFromOrdo(id, ...into()) },
        { label: 'Look at the slides', onSelect: () => look(p.id) },
      ]}
    />
  );
}

/** One of the church's, or of ordo's own by the id its deck to look at has (`ordo-…`, `starter-…`), and how a deck starts from it. */
function templateToSee(id: string, ours: Presentation | undefined) {
  if (ours) return { p: ours, start: (...to: Into) => startFrom(ours, ...to) };
  const ordo = ORDO_TEMPLATES.find((t) => `ordo-${t.id}` === id);
  if (ordo)
    return {
      p: ordoTemplate(ordo.id),
      what: ordo.what,
      start: (...to: Into) => startFromOrdo(ordo.id, ...to),
    };
  const starter = STARTERS.find((s) => `starter-${s.id}` === id);
  if (starter)
    return {
      p: starterToSee(starter.id),
      what: starter.what,
      start: (...to: Into) => newDeck(starter.id, ...to),
    };
  return undefined;
}

/** All the slides of a template, without opening it, and the button that makes a deck of it. */
export function LookDialog(props: { id: string; folder?: string; team?: string; onClose: () => void }) {
  const { id, onClose } = props;
  const ours = useLibrary((s) => s.data.presentations.find((x) => x.id === id));
  const now = templateToSee(id, ours);
  const was = useRef(now);
  if (now) was.current = now;
  const gone = !now;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  const t = was.current;
  if (!t) return null;
  const slides = t.p.sections.flatMap((s) => s.slides).filter((s) => !s.hidden);
  return (
    <Dialog
      title={t.p.title}
      onClose={onClose}
      width={860}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            // biome-ignore lint/a11y/noAutofocus: Enter goes on with what was clicked
            autoFocus
            onClick={() => {
              onClose();
              void t.start(props.folder, props.team);
            }}
          >
            Create deck
          </button>
        </>
      }
    >
      <p className="muted template-about">
        {[slidesWord(slides.length), t.what].filter(Boolean).join(' · ')}
      </p>
      <div className="template-slides" data-template-slides>
        {slides.map((s) => (
          <SlidePic key={s.id} slide={samplePicture(t.p, s)} deck={t.p} width={480} />
        ))}
      </div>
    </Dialog>
  );
}
