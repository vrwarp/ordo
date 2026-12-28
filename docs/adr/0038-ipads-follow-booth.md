# ADR 0038: iPads follow Booth directly over the local network

Status: accepted, until the trial with real iPads (design/42 §7, H11). Date: 2026-12-28. The design is
[design/42](../design/42-running-without-the-hub.md) §5, step 12.

## Context

The band reads words and chords from iPads on the stage page, which talks to the hub. Without the hub they stop. A browser cannot
accept connections, and browsers offer no way to find each other on a network.

## Decision

1. **A WebRTC data channel between Booth and each iPad**, with addresses of the local network only. No server on the internet is asked.
2. **They are paired at church, through the hub**, by whoever runs Booth. From then on the two share a key.
   Without the hub, an iPad they never met is let in by the person at Booth, after a code each way: both screens show the same four figures, and the key
   goes over the connection those codes made.
3. **Without the hub they are introduced by a QR code each way, or by a sound each way.** The same code, from a loudspeaker to a microphone, for a laptop
   without a camera and for an iPad that is fixed to a stand.
4. **Each proves the key over both connection certificates.** Whoever stands between them, or photographs or records a code, cannot take part.
5. **An iPad listens and does not command.** Booth takes only its readiness, its health and its requests for files.
6. **An iPad does not count as one of this computer's screens**, or the wrong computer could take over a room.
7. **An iPad that has lost Booth says so** over the last words, rather than showing them as current.

## Consequences

- The stage and Booth pages may use the camera and the microphone (`Permissions-Policy: camera=(self), microphone=(self)`); a browser still asks the first time.
- Pages closed or reloaded at the retreat need the codes again. That is the price of having nothing there to introduce them.
- A Wi-Fi that keeps its devices from each other (guest networks do) does not work; a small router of one's own does.
- A spare laptop is paired with the iPads by itself.
- Four figures tell two iPads apart and show a clumsy go-between. Somebody determined, in the room, could make theirs match: what they would get is
  the words on the wall, and at worst false words on that one iPad.
  An iPad cannot command, so never the screens.

## Alternatives

- _Sound only._ A stage is loud, and Booth's computer may play through the room's loudspeakers. The QR code stays.
- _ggwave for the sound._ The one library there is. Its published build (0.4.0, of 2022) makes code as it runs (`new Function`), which our
  Content-Security-Policy forbids, and it is 154 kB. Ours is 10 kB and tested against simulated rooms.
- _Tones that nobody hears._ Many a tablet's loudspeaker and laptop's microphone hardly carry them.
- _Bluetooth, or the browser finding devices._ Safari on an iPad has neither.
- _The desktop app as a server_ ([ADR 0037](0037-booth-without-the-hub.md)). Next if this does not hold.
