import type { Output } from '@ordo/domain';
import type { OutputHealthEntry } from '@ordo/protocol';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icons.tsx';
import { usePopupOf } from '../components/popupOf.ts';
import { dotTitle, outputDot, screenStatus } from '../lib/health.ts';
import { keyOf, withKey } from '../lib/keyLabel.ts';
import { useSingleScreenBooth } from '../lib/capabilities.ts';
import { controller, dispatch } from '../services/controller.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { setUi } from '../state/ui.ts';
import { navigate } from '../useRoute.ts';

type Lamp = 'green' | 'amber' | 'off';
type Group = 'audience' | 'stage';

const GROUPS: { id: Group; label: string; name: string }[] = [
  { id: 'audience', label: 'Audience', name: 'Audience screens' },
  { id: 'stage', label: 'Stage', name: 'Stage screens' },
];
const LAMP_WORDS: Record<Lamp, string> = { green: 'working', amber: 'needs a look', off: 'not open' };

const groupOf = (outputs: readonly Output[], id: Group) =>
  outputs.filter((o) => o.enabled && (o.kind === 'stage') === (id === 'stage'));

/** One lamp for a group of screens: off with none open, green when every one is open and healthy, else amber. */
export function lampState(
  list: readonly { id: string }[],
  health: Record<string, OutputHealthEntry | undefined>,
): Lamp {
  const open = list.filter((o) => health[o.id]?.connected);
  if (!open.length) return 'off';
  return open.length === list.length && open.every((o) => outputDot(health[o.id]) === 'green')
    ? 'green'
    : 'amber';
}

/** A muted slate ring when off, a hollow amber one when something needs a look, a green disc when all is well. */
function LampRing({ state }: { state: Lamp }) {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="ico lamp-ring-svg"
    >
      {state === 'green' ? (
        <circle cx={8} cy={8} r={5.5} fill="#22c55e" />
      ) : (
        <circle cx={8} cy={8} r={5} stroke={state === 'amber' ? '#f59e0b' : '#8a93a1'} strokeWidth={2} />
      )}
    </svg>
  );
}

/**
 * The Audience and Stage lamps of the top bar, in the same place on every page of a device that runs the
 * service. A click lists that group's screens with their state, Relaunch and the way to their settings.
 */
export function OutputLamps({ onLive }: { onLive: boolean }) {
  const outputs = useLibrary((s) => s.data.settings.outputs);
  const relaunchKey = useLibrary((s) => keyOf(s.data.settings.keymap, 'relaunchOutputs'));
  const health = useLive((s) => s.health);
  const oneScreen = useSingleScreenBooth();
  const [group, setGroup] = useState<Group | undefined>(undefined);
  const open = group !== undefined;
  const lampsRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  usePopupOf(popRef, lampsRef, open, () => setGroup(undefined));

  useLayoutEffect(() => {
    if (!group) return;
    const place = () => {
      if (!lampsRef.current || !popRef.current) return;
      const tr = lampsRef.current.getBoundingClientRect();
      const pr = popRef.current.getBoundingClientRect();
      const left = Math.max(8, Math.min(tr.right - pr.width, window.innerWidth - pr.width - 8));
      const top = Math.max(8, Math.min(tr.bottom + 6, window.innerHeight - pr.height - 8));
      setPos({ left: Math.round(left), top: Math.round(top) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [group]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (target && !lampsRef.current?.contains(target) && !popRef.current?.contains(target))
        setGroup(undefined);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setGroup(undefined);
      lampsRef.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const groups = GROUPS.map((g) => ({ ...g, list: groupOf(outputs, g.id) })).filter((g) => g.list.length);
  if (!groups.length) return null;
  const shown = groups.find((g) => g.id === group);
  // Where Launch opens the audience only, Relaunch under Stage opens the stage.
  const stage = oneScreen && shown?.id === 'stage' ? shown.list[0] : undefined;
  const close = (then: () => void) => () => {
    setGroup(undefined);
    then();
  };

  return (
    <div ref={lampsRef} className="row output-lamps" style={{ gap: 2 }}>
      {groups.map((g) => {
        const state = lampState(g.list, health);
        return (
          <button
            key={g.id}
            type="button"
            className={`nav-mode-btn${group === g.id ? ' active' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={group === g.id}
            aria-label={`${g.name}: ${LAMP_WORDS[state]}`}
            title={`${g.name}: ${LAMP_WORDS[state]}`}
            data-lamp={state}
            onClick={() => setGroup((cur) => (cur === g.id ? undefined : g.id))}
          >
            <span className="nav-mode-ico">
              <LampRing state={state} />
            </span>
            <span className="nav-mode-lbl">{g.label}</span>
          </button>
        );
      })}
      {shown &&
        createPortal(
          <div
            ref={popRef}
            className="output-telemetry-popover"
            role="dialog"
            aria-label={shown.name}
            style={{ position: 'fixed', left: pos.left, top: pos.top }}
          >
            <div className="otp-head">{shown.name}</div>
            <div className="otp-list">
              {shown.list.map((o) => {
                const h = health[o.id];
                return (
                  <div key={o.id} className="otp-row" title={dotTitle(h, o.name)}>
                    <span className={`dot sm ${outputDot(h)}`} />
                    <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
                      <span style={{ fontWeight: 500, fontSize: 12.5 }}>{o.name}</span>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {screenStatus(h)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="otp-foot">
              <button
                type="button"
                className="small"
                data-launch
                aria-label={stage ? `Relaunch ${stage.name}` : 'Relaunch screens'}
                title={
                  stage
                    ? `Open ${stage.name} on this device`
                    : withKey('Close every screen and open it again', relaunchKey)
                }
                onClick={close(() =>
                  stage
                    ? void controller()?.hooks.relaunchStage?.(stage)
                    : dispatch({ id: 'relaunchOutputs' }),
                )}
              >
                <Icon name="restart" size={12} />
                Relaunch
              </button>
              <span className="spacer" />
              <button
                type="button"
                className="small ghost"
                onClick={close(() => navigate('#/settings/outputs'))}
              >
                Screen settings…
              </button>
              <button
                type="button"
                className="small ghost"
                onClick={close(() =>
                  onLive ? setUi({ showDiagnostics: true }) : navigate('#/settings/diagnostics'),
                )}
              >
                Diagnostics
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
