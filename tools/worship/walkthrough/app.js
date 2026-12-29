{
  // DATA (data.js, made by build.ts): journeys with their items and pictures, and the text of each requirement.
  const $ = (id) => document.getElementById(id);
  const PARTS = [
    ['Choose the songs', [1, 2, 3, 36, 4, 5]],
    ['Get it to the band', [6, 7, 8, 9, 10]],
    ['Practise alone', [11, 12, 13]],
    ['Practise together', [14, 15, 16, 17, 18]],
    ['The morning', [19, 20, 21, 22, 23]],
    ['The service', [24, 25, 26, 27, 28, 29, 30, 31, 32]],
    ['Afterwards', [33, 34, 35]],
  ];
  const J = new Map(DATA.journeys.map((j) => [j.id, j]));
  const flat = PARTS.flatMap(([, n]) => n.flatMap((x) => J.get(`W${x}`).items));
  const ON = { ipad: 'On an iPad', pc: 'On the booth’s computer', phone: 'On a phone' };
  const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const slug = (i) => i.id.toLowerCase().replace('.', '-');
  const pictures = flat.filter((i) => i.picture).length;
  let now = Math.max(
    0,
    flat.findIndex((i) => `#${slug(i)}` === location.hash),
  );

  $('sum').textContent =
    `36 journeys, ${flat.length} steps and failures. ${pictures} are shown on ordo as it runs: each picture was taken by the test that does it. The other ${flat.length - pictures} are for later, or not ordo’s to solve.`;
  $('parts').innerHTML = PARTS.map(([t, n]) => `<button type="button" data-go="W${n[0]}">${t}</button>`).join(
    '',
  );

  const rule = (r) => `<li><b>${r}</b> ${esc(DATA.requirements[r] ?? '')}</li>`;
  function show(scroll) {
    const i = flat[now];
    const j = J.get(i.id.split('.')[0]);
    const part = PARTS.find(([, n]) => n.includes(Number(j.id.slice(1))));
    const p = i.picture;
    $('ipad').className = `ipad ${p ? p.on : 'none'}`;
    $('ipad').style.aspectRatio = p ? '' : '1180 / 820';
    $('ipad').innerHTML = p
      ? `<button type="button" data-large="${p.file}" title="Larger"><img src="shots/${p.file}" alt="${esc(i.says)}"></button>`
      : `<strong>${esc(i.why)}</strong><span>There is no picture of this one.</span>`;
    $('on').textContent = p ? ON[p.on] : '';
    $('alt').textContent = p ? i.says : '';
    // The next one is there when it is asked for.
    const next = flat[now + 1]?.picture;
    if (next) new Image().src = `shots/${next.file}`;
    $('title').textContent = j.title;
    $('cap').innerHTML =
      `<p class="${i.kind}">${esc(i.text)}</p>${i.kind === 'fail' ? `<dl>${i.shows && i.shows !== '—' ? `<dt>How it shows</dt><dd>${esc(i.shows)}</dd>` : ''}${i.back && i.back !== '—' ? `<dt>The way back</dt><dd>${esc(i.back)}</dd>` : ''}</dl>` : ''}
      ${i.spec ? `<p class="st yes"><b>Built</b> Tested in ${esc(i.spec)}.</p>` : `<p class="st"><b>${i.result === 'l' ? 'For later' : 'Nothing to build'}</b></p>`}
      ${i.requirements.length ? `<details><summary>What the requirements say (${i.requirements.join(', ')})</summary><ul>${i.requirements.map(rule).join('')}</ul></details>` : ''}`;
    const row = (x) =>
      `<button type="button" data-i="${flat.indexOf(x)}" class="${x.kind}" ${x === i ? 'aria-current="true"' : ''}><i class="${x.picture ? 'yes' : ''}"></i>${esc(x.brief)}</button>`;
    const steps = j.items.filter((x) => x.kind === 'step');
    const fails = j.items.filter((x) => x.kind === 'fail');
    const second =
      {
        W12: 'Ideas, and what goes wrong',
        W19: 'What is checked, and what goes wrong',
        W29: 'What can be gone',
      }[j.id] ?? 'What goes wrong';
    $('items').innerHTML =
      (steps.length ? `<h3>The journey</h3>${steps.map(row).join('')}` : '') +
      (fails.length ? `<h3>${second}</h3>${fails.map(row).join('')}` : '');
    $('jo').innerHTML = part[1]
      .map((n) => J.get(`W${n}`))
      .map(
        (x) =>
          `<button type="button" data-go="${x.id}" ${x === j ? 'aria-current="true"' : ''}>${esc(x.title)}</button>`,
      )
      .join('');
    for (const [n, b] of [...$('parts').children].entries())
      b.toggleAttribute('aria-current', PARTS[n] === part);
    for (const nav of [$('parts'), $('jo')]) {
      const c = nav.querySelector('[aria-current]');
      if (c) nav.scrollLeft = c.offsetLeft - 16;
    }
    $('prev').disabled = now === 0;
    $('next').disabled = now === flat.length - 1;
    if (scroll) history.replaceState(null, '', `#${slug(i)}`);
  }
  const to = (n) => {
    now = Math.min(flat.length - 1, Math.max(0, n));
    show(true);
  };
  $('large').addEventListener('click', () => $('large').close());
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.large) {
      $('large').innerHTML = `<img src="shots/${b.dataset.large}" alt="">`;
      $('large').showModal();
    } else if (b.dataset.go) to(flat.findIndex((i) => i.id.startsWith(`${b.dataset.go}.`)));
    else if (b.dataset.i) to(Number(b.dataset.i));
    else to(now + (b.id === 'next' ? 1 : -1));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') to(now + 1);
    if (e.key === 'ArrowLeft') to(now - 1);
  });
  addEventListener('hashchange', () => {
    const n = flat.findIndex((i) => `#${slug(i)}` === location.hash);
    if (n >= 0 && n !== now) {
      now = n;
      show();
    }
  });
  show();
}
