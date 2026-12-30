// Supervisor test child: `node child.mjs __child <name>`. Sends ready and heartbeats like the hub's
// children. FIXTURE_CRASH=<name> makes that child exit 50 ms after ready; FIXTURE_STALL=<name> stops its
// heartbeat. The library child reports locks it receives as a log line; the live child sends locks
// when told FIXTURE_LOCKS=1. FIXTURE_SLOW_START=<name>:<ms> keeps that child silent (no heartbeat, no
// ready) for <ms> first, like a cold boot on a slow disk. With FIXTURE_STATS=1 the library child reports its
// size once ready, and the live child logs the size it is given. FIXTURE_PREADD=<marker file> makes the library
// child announce one picture (`prerender.add`) the first time it is started, once `<marker file>.go` is there (it creates
// the marker; a restarted library finds it and announces nothing), and the live child logs each one it is given. A live child behind the front door has its id
// as a third argument: FIXTURE_CRASH=live:<id> names that one.
import { existsSync, writeFileSync } from 'node:fs';
const name = process.argv[3];
const send = (m) => process.connected && process.send(m);
const [slowName, slowMs] = (process.env.FIXTURE_SLOW_START ?? '').split(':');
const startDelay = slowName === name ? Number(slowMs) : 0;
const bootAt = Date.now();
const beat = setInterval(() => {
  if (Date.now() - bootAt < startDelay) return;
  if (process.env.FIXTURE_STALL !== name) send({ t: 'beat' });
}, 100);
process.on('message', (m) => {
  if (m.t === 'locks') send({ t: 'log', level: 'info', msg: `locks ${m.playlistId}` });
  if (m.t === 'library') send({ t: 'log', level: 'info', msg: `library ${m.state} ${m.url ?? ''}` });
  if (m.t === 'stats') send({ t: 'log', level: 'info', msg: `stats ${m.library.snapshotBytes}` });
  if (m.t === 'prerender.add') send({ t: 'log', level: 'info', msg: `prerender.add ${m.event.key}` });
});
process.on('SIGTERM', () => process.exit(0));
process.on('disconnect', () => process.exit(0));
setTimeout(() => {
  send({ t: 'ready', url: `http://127.0.0.1:1/${name}/${process.pid}` });
  if (process.env.FIXTURE_LOCKS === '1' && name === 'live')
    send({ t: 'locks', mode: 'live', playlistId: 'pl-1', presentations: [], media: [] });
  if (process.env.FIXTURE_STATS === '1' && name === 'library')
    send({ t: 'stats', library: { snapshotBytes: 4242, presentations: 1, seq: 1, at: Date.now() } });
  if (process.env.FIXTURE_PREADD && name === 'library' && !existsSync(process.env.FIXTURE_PREADD)) {
    writeFileSync(process.env.FIXTURE_PREADD, '1');
    const wait = setInterval(() => {
      if (!existsSync(`${process.env.FIXTURE_PREADD}.go`)) return;
      clearInterval(wait);
      send({
        t: 'prerender.add',
        event: { k: 'prerender.add', presentationId: 'p', slideId: 's', key: 'k1', size: 1920, file: 'f' },
      });
    }, 20);
  }
  if ([name, `${name}:${process.argv[4]}`].includes(process.env.FIXTURE_CRASH))
    setTimeout(() => process.exit(1), 50);
}, 20 + startDelay);
void beat;
