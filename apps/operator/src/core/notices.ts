import { demoWithoutHub } from '@ordo/client';
import { formatBytes, GOLIVE_ENDED_REASON } from '@ordo/domain';
import type { LiveNotice } from '../lib/liveCore.ts';
import { commandLabel } from './commandLabel.ts';
import type { Log, Post, Toast } from './parts.ts';
import type { Waiting } from './waiting.ts';

/*
 * What the live core has to say (`LiveNotice`), in words: a line in the log, and a toast or a dialog on the page.
 */

export type NoticesDeps = {
  post: Post;
  log: Log;
  toast: Toast;
  recordBudget(kind: string, detail: string): void;
  /** How many screens this computer knows of. */
  screens(): number;
  waiting(): readonly Waiting[];
  persist(): Promise<void>;
};

export class Notices {
  private d: NoticesDeps;

  constructor(d: NoticesDeps) {
    this.d = d;
  }

  notTaken(reason: string): void {
    this.d.toast(
      `The service goes on without it: ${reason.replace(/^Cannot go live: /, '')}`,
      'warn',
      10_000,
    );
  }

  takenLater(name: string): void {
    this.d.toast(
      `“${name}” is still being prepared. It goes into the service by itself once it is ready.`,
      'info',
      8000,
    );
  }

  notice(n: LiveNotice): void {
    switch (n.kind) {
      case 'rejected': {
        this.d.log('warn', `${n.local ? 'not sent' : 'hub rejected'} ${n.command.k}: ${n.reason}`);
        this.d.recordBudget('rejected', `${n.command.k}: ${n.reason}`);
        // A goLive cancelled by End service (pressed after it, design/29 M8) is what the operator asked for.
        if (n.command.k === 'goLive' && n.reason === GOLIVE_ENDED_REASON) return;
        if (n.command.k === 'goLive' && n.command.take) {
          this.notTaken(n.reason);
          return;
        }
        if (n.command.k === 'goLive') this.d.post({ t: 'ui', e: { k: 'goLiveError', reason: n.reason } });
        else
          this.d.toast(
            n.local
              ? `Couldn’t run “${commandLabel(n.command)}”. Part of the command is missing or too long.`
              : `Couldn’t run “${commandLabel(n.command)}”. The hub didn’t accept it.`,
            'warn',
          );
        return;
      }
      case 'unavailable':
        if (n.command.k === 'goLive' && n.command.take) {
          this.notTaken(n.reason);
          return;
        }
        if (n.command.k === 'goLive') this.d.post({ t: 'ui', e: { k: 'goLiveError', reason: n.reason } });
        else this.d.toast(`Couldn’t run “${commandLabel(n.command)}”. ${n.reason}`, 'warn');
        return;
      case 'fallback-on':
        this.d.log('warn', 'hub lost: operator is now the authority (fallback bus)');
        this.d.recordBudget('fallback', 'hub lost while live');
        // Without a copy of the library the screens are not known, so none follows.
        this.d.toast(
          this.d.screens()
            ? 'The hub isn’t reachable: the service keeps running from this computer.'
            : 'The hub isn’t reachable: the service keeps running from this computer. The screens stay as they are because this computer has no saved list of screens.',
          'warn',
          8000,
        );
        return;
      case 'fallback-off':
        this.d.log('info', 'hub back: authority returned to the hub');
        this.d.toast('The hub is back and running the service again.', 'ok');
        // A conflict dialog still open (End service pressed while it asked) has nothing left to decide.
        this.d.post({ t: 'ui', e: { k: 'conflict' } });
        return;
      case 'hub-newer':
        this.d.log('warn', 'hub state newer than local: took the hub state');
        this.d.toast('The hub was further along in the service. This page follows it now.', 'warn', 8000);
        return;
      case 'conflict':
        this.d.post({
          t: 'ui',
          e: { k: 'conflict', open: true, hubPlaylist: n.hubPlaylist, localPlaylist: n.localPlaylist },
        });
        return;
      case 'ended-used':
        this.d.log('warn', 'a service that ended here goes on at the hub, and was used since');
        this.d.post({
          t: 'ui',
          e: {
            k: 'endedUsed',
            open: true,
            playlist: this.d.waiting().find((w) => w.kind === 'ended' && w.service === n.service)?.title,
          },
        });
        return;
      case 'local-live':
        if (n.alone) {
          this.d.log('info', `went live on this computer only: ${n.playlist}`);
          void this.d.persist();
          return;
        }
        this.d.log('warn', `went live from this computer without the hub: ${n.playlist}`);
        if (!demoWithoutHub())
          this.d.toast(
            `Running from this computer: ${n.playlist}. The screens follow this computer until End service.`,
            'warn',
            10_000,
          );
        void this.d.persist();
        return;
      case 'hub-back-held':
        this.d.log(
          'info',
          'hub back during a service started from this computer: the service stays on this computer',
        );
        this.d.toast(
          'The hub is back. This service keeps running from this computer until End service.',
          'info',
          10_000,
        );
        return;
      case 'held-ended':
        this.d.log('info', 'service started from this computer ended');
        if (n.alone && n.hubConnected) this.d.toast('Service ended.', 'ok', 4000);
        else
          this.d.toast(
            n.hubConnected
              ? 'Service ended. The hub takes over again.'
              : 'Service ended. The hub is still not reachable; this computer will run the screens until it’s back.',
            'ok',
            8000,
          );
        void this.d.persist();
        return;
      case 'adopt-too-large':
        this.d.log(
          'warn',
          `hand-back refused locally: the live state is ${formatBytes(n.bytes)}, over ${formatBytes(n.max)}; the service stays on this computer until End service`,
        );
        this.d.toast(
          `The hub is back, but this service is too large to hand back to it (${formatBytes(n.bytes)}). It keeps running from this computer until End service; the hub takes over after that.`,
          'warn',
          12_000,
        );
        // A conflict dialog that led here has nothing left to decide.
        this.d.post({ t: 'ui', e: { k: 'conflict' } });
        void this.d.persist();
        return;
    }
  }
}
