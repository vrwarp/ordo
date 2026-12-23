// The fonts that come with the hub (apps/hub/assets/match-fonts), asked of a RUNNING hub: signs in, asks for the match of
// every family whose files ordo ships, waits for the jobs, then fetches each file the hub stored and checks that it is a
// font. It proves that the built bundle finds the files next to itself (dist/match-fonts), which the tests, run from the
// source tree, do not. Run by docker-pr.yml inside the image, and by hand against any new hub:
//
//   PIN=246810 node tools/image-smoke/match-fonts.mjs http://127.0.0.1:8080
const base = `${process.argv[2] ?? 'http://127.0.0.1:8080'}/api/v1`;
const families = ['Century Gothic', 'TeX Gyre Adventor', 'Yu Gothic UI', 'Bebas Neue Book'];
const headers = { 'content-type': 'application/json', 'x-ordo': '1' };

async function call(path, init = {}) {
  const res = await fetch(base + path, { ...init, headers });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res;
}

try {
  const login = await call('/auth/pin', {
    method: 'POST',
    body: JSON.stringify({ pin: process.env.PIN ?? '246810' }),
  });
  headers.cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const asked = await (
    await call('/fonts/matches', { method: 'POST', body: JSON.stringify({ families }) })
  ).json();
  for (const { family, state, job } of asked) {
    if (state === 'unknown') throw new Error(`the hub has no match for ${family}`);
    for (let i = 0; job && i < 60; i++) {
      const now = await (await call(`/jobs/${job.id}`)).json();
      if (now.state === 'failed') throw new Error(`${family}: ${now.error}`);
      if (now.state === 'done') break;
      if (i === 59) throw new Error(`${family}: still ${now.state} after 30 s`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  const fonts = await (await call('/fonts')).json();
  for (const family of families) {
    const rows = fonts.filter((f) => f.family === family && f.standIn);
    if (rows.length !== 2) throw new Error(`${family}: ${rows.length} faces, not 2`);
    for (const f of rows) {
      const buf = Buffer.from(await (await call(`/files/${f.file.hash}`)).arrayBuffer());
      const sig = buf.toString('latin1', 0, 4);
      if (sig !== 'OTTO' && sig !== '\0\x01\0\0') throw new Error(`${family} ${f.weight}: not a font file`);
      console.log(`${family} ${f.weight}: ${f.standIn.family} ${f.standIn.weight}, ${buf.length} bytes`);
    }
  }
  console.log('the fonts that come with ordo are there');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
