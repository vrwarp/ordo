import type { ActionId } from '@ordo/domain';
import type { Settings } from '@ordo/protocol';
import { BUDGET_INFO, CORE_GAVE_UP } from './budgets.ts';
import { keyOf, keysOf, withKey } from './keyLabel.ts';

export type ChecklistSection = { title: string; items: string[]; ordered?: boolean };

/**
 * The one-page service runbook generated from the current settings (prd/08, design/15). It names what is on the page.
 * `accounts`: the hub has them (design/34), so there are the booth computer's PIN, and decks not shared with Booth.
 */
export function buildChecklist(s: Settings, opUrl: string, accounts = false): ChecklistSection[] {
  const km = s.keymap;
  /** `Next slide: Space or →. Previous slide: ←.`, without the actions that have no key; '' when none has one. */
  const keys = (...actions: [string, ActionId][]): string =>
    actions
      .map(([label, id]) => ({ label, set: keysOf(km, id) }))
      .filter(({ set }) => set.length)
      .map(({ label, set }) => `${label}: ${set.join(' or ')}.`)
      .join(' ');
  const launch = withKey('Launch', keyOf(km, 'launchOutputs'));
  const relaunch = withKey('Relaunch', keyOf(km, 'relaunchOutputs'));
  const clearAll = keyOf(km, 'clearAll');
  const screens = s.outputs
    .filter((o) => o.enabled)
    .map((o) => {
      const look = s.looks.find((l) => l.id === o.lookId)?.name;
      return `${o.name}${o.screen?.label ? ` on ${o.screen.label}` : ''}${look ? ` (${look})` : ''}`;
    });

  return [
    {
      title: 'Before the service',
      ordered: true,
      items: [
        // Q133 (owner's words): pictures of heavy slides are made by an open operator page, never during a service
        'After importing or editing slides, leave ordo open on this computer for a few minutes before the service so it can make pictures.',
        'Turn on the projectors and TVs, then the presentation computer.',
        accounts
          ? `Open Chrome and go to ${opUrl}. Enter the booth PIN, or sign in with your account.`
          : `Open Chrome and go to ${opUrl}. Sign in with the operate PIN (tick "Remember this device").`,
        'Open Live. "Hub not reachable" at the top means the network: check the cables of this computer and the hub.',
        'Choose today\'s service at the top of the playlist on the left (check the date), then press Go live. Wait until "Media ready" is gone from the foot of the page.',
        ...(accounts
          ? [
              'If an item says "Not shared with Booth", ask whoever made the deck to share it. Go live leaves it out and starts the rest.',
            ]
          : []),
        `Press ${launch}. Each screen opens on its display${screens.length ? `: ${screens.join('; ')}` : ''}.`,
        'Check that the Audience and Stage lamps at the top are green and that Program shows each screen.',
        'Start the countdown to the service under Timers if it is not in the playlist.',
        'Sound check: play the first video or sound of the playlist briefly and hear it in the room.',
      ],
    },
    {
      title: 'During the service',
      items: [
        keys(['Next slide', 'next'], ['Previous slide', 'prev']),
        keys(['Next item', 'nextItem'], ['Previous item', 'prevItem']),
        'Click a section name (V1, C, B…) to jump to it. Click a slide to arm it, double-click to show it.',
        keys(
          ['Blank slide', 'clearSlide'],
          ['Clear banner', 'clearLowerThird'],
          ['Clear props', 'clearProps'],
        ),
        `Everything to black: ${clearAll ? `${clearAll} twice within 2 seconds, or ` : ''}hold Clear all for a second.`,
        keys(
          ['Show or hide the logo', 'logo'],
          ['Play or pause', 'mediaPlayPause'],
          ['Restart media', 'mediaRestart'],
        ),
        'To write to the stage: type under Message and press Send; the cross takes it away.',
      ],
    },
    {
      title: 'What the colors mean',
      items: [
        'Lamps at the top: green is working, amber needs a look, a red ring is not open. Click one to see which screen.',
        'Dots: green is ready, amber is waiting, red is not connected or has an error.',
        'Amber "Hub not reachable: running from this PC": keep going. Everything works from this computer; it reconnects by itself.',
        'Hub not reachable before the service: press Go live anyway and choose "Go live from this PC". It works best when the playlist was downloaded beforehand ("Download for offline use" on the playlist). The service stays on this computer until End service, even if the hub comes back.',
      ],
    },
    {
      title: 'Messages at the top of Live',
      items: [
        'Amber "Recovering…": wait a second. Key presses made meanwhile are sent when it is back.',
        'Amber "This page is slow": the screens are not affected. Use the Stream Deck if the keys feel late.',
        'Amber "… not reachable: reconnect": click it. If it stays, press Relaunch beside it.',
        ...Object.values(BUDGET_INFO).map((b) => b.checklist),
        CORE_GAVE_UP.checklist,
      ],
    },
    {
      title: 'If something goes wrong',
      ordered: true,
      items: [
        `A screen is frozen, black or missing: click its lamp at the top and press ${relaunch}. The screens close and open again in about 10 seconds.`,
        `This page was closed or reloaded: open it again and press ${launch}.`,
        `Chrome closed: open Chrome and this page again, then press ${launch}.`,
        'No sound: check that the volume at the foot of Live is not muted and that the sound device is plugged in.',
      ],
    },
    {
      title: 'Switch to ProPresenter (last resort)',
      ordered: true,
      items: [
        'Click each ordo screen and press Ctrl+Shift+Q to close it (or close them from the taskbar).',
        "Open ProPresenter. Today's playlist is already prepared in it.",
        "Set ProPresenter's screens on and continue from the current song.",
        'Tell the tech team afterwards; download the diagnostics in Settings → Diagnostics.',
      ],
    },
    {
      title: 'After the service',
      ordered: true,
      items: [
        'Press End service.',
        'Close the screens in Setup with Close all (or leave them; they show black).',
        'Turn off the projectors.',
      ],
    },
  ].map((section) => ({ ...section, items: section.items.filter(Boolean) }));
}
