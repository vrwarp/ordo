import { scanCodes } from '@ordo/client/scan.ts';
import { useEffect, useRef, useState } from 'react';
import { QrCode } from '../../components/QrCode.tsx';
import { useBand } from '../../state/band.ts';

/** An iPad of the band that hears nobody, without the hub: a code each way (CONN-7, W32.c). */
export function LetIn() {
  const video = useRef<HTMLVideoElement>(null);
  const talk = useBand((s) => s.talk);
  const [code, setCode] = useState<string>();
  const [done, setDone] = useState(false);
  const [blind, setBlind] = useState(false);
  useEffect(() => {
    const el = video.current;
    if (!el || !talk) return;
    let gone = false;
    const read = async (text: string) => {
      const r = await talk.readCode(text);
      if (gone || !r) return;
      if ('show' in r) setCode(r.show);
      else setDone(true);
    };
    const scan = scanCodes(el, (text) => void read(text), 'user');
    // The camera first: a page that may use it may also say its real address, which a router always knows.
    void scan
      .then(
        (s) => gone && s.stop(),
        () => !gone && setBlind(true),
      )
      .then(async () => {
        const c = gone ? undefined : await talk.showCode();
        if (!gone && c) setCode((was) => was ?? c);
      });
    return () => {
      gone = true;
      void scan.then((s) => s.stop()).catch(() => undefined);
    };
  }, [talk]);
  if (done) return <p data-let-in="done">It is linked, and hears the band from now on.</p>;
  return (
    <div className="ipad-code" data-let-in={code ? 'code' : 'waits'}>
      <p>
        On the iPad: touch the pill at the top right, then <b>Scan a code</b>, and hold it to this code. Then
        hold the iPad to this computer’s camera.
      </p>
      <div className="ipad-code-two">
        {code ? (
          <QrCode text={code} label="This computer’s code" />
        ) : (
          <span className="muted">Making a code…</span>
        )}
        <video ref={video} muted playsInline hidden={blind} />
        {blind && <span className="muted">This computer has no camera that this page may use.</span>}
      </div>
    </div>
  );
}
