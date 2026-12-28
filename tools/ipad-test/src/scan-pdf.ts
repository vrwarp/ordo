/**
 * A PDF of scanned pages, made on this iPad: each page is one large picture, as from a copier. So nobody's sheet music has
 * to be published with the page.
 */
const W = 1654;
const H = 2339; // A4 at 200 dpi

function page(n: number, of: number): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f1ea';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#222';
  g.font = 'bold 90px serif';
  g.fillText(`Page ${n} of ${of}`, 120, 190);
  g.strokeStyle = '#333';
  g.lineWidth = 2;
  let r = n * 7919;
  const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
  for (let y = 330; y < H - 260; y += 230) {
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.moveTo(120, y + i * 22);
      g.lineTo(W - 120, y + i * 22);
      g.stroke();
    }
    for (let x = 190; x < W - 160; x += 72) {
      const at = y + 88 - Math.floor(rnd() * 9) * 11;
      g.beginPath();
      g.ellipse(x, at, 15, 11, -0.3, 0, 7);
      g.fill();
      g.fillRect(x + 12, at - 72, 3, 72);
    }
  }
  // a copier's grain, so that the picture is as large as a real one
  for (let i = 0; i < 60_000; i++) {
    g.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`;
    g.fillRect(rnd() * W, rnd() * H, 2, 2);
  }
  return new Promise((done, fail) =>
    c.toBlob(
      (b) => {
        c.width = c.height = 0;
        if (!b) return fail(new Error('This browser could not make a page'));
        b.arrayBuffer().then((a) => done(new Uint8Array(a)), fail);
      },
      'image/jpeg',
      0.85,
    ),
  );
}

export async function scannedPdf(pages: number): Promise<Blob> {
  const parts: BlobPart[] = [];
  const at: number[] = [];
  let size = 0;
  const enc = new TextEncoder();
  const add = (p: string | Uint8Array<ArrayBuffer>) => {
    const b = typeof p === 'string' ? enc.encode(p) : p;
    parts.push(b);
    size += b.length;
  };
  const obj = (n: number, body: string) => {
    at[n] = size;
    add(`${n} 0 obj\n${body}\nendobj\n`);
  };
  add('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(2, `<< /Type /Pages /Count ${pages} /Kids [${kids}] >>`);
  for (let i = 0; i < pages; i++) {
    const n = 3 + i * 3;
    const jpg = (await page(i + 1, pages)) as Uint8Array<ArrayBuffer>;
    const draw = 'q 595 0 0 842 0 0 cm /P Do Q';
    obj(
      n,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`,
    );
    obj(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    at[n + 2] = size;
    add(
      `${n + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`,
    );
    add(jpg);
    add('\nendstream\nendobj\n');
  }
  const start = size;
  const count = 3 + pages * 3;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) add(`${String(at[i]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
