# Design 21: Security

The hub is reachable from the internet through DSM's reverse proxy. This document is the
implementation of [prd/09](../prd/09-security-and-remote-prep.md).

## Threat model

- Internet scanners and opportunistic attackers hitting the public hostname.
- A person who finds an output URL (a screenshot, a shared link) trying to view live
  content or to reach the API.
- A volunteer with the edit PIN who should not be able to control the live service.
- Not in scope: a compromised NAS or LAN, or a hostile operator.

## Authentication

| Credential            | Storage                                                                            | Lifetime                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Operate PIN, Edit PIN | Argon2id hashes in `settings`                                                      | Until changed                                                                               |
| Session cookie        | Random 32 bytes, SQLite `sessions` with role and expiry                            | 12 h on remembered devices, 1 h otherwise, sliding                                          |
| Capped session cookie | Random 32 bytes, SQLite `capped_sessions` (role `edit`, cap, the PIN that matched) | 1 h, sliding, never remembered; ends when the edit PIN or the PIN it signed in with changes |
| Output token          | Random 32 bytes, hashed per output                                                 | Until rotated                                                                               |

- `POST /auth/pin` compares against both hashes and returns the matching role, so there is
  one login form.
- Remembered device: a checkbox sets a second long-lived cookie bound to the user agent
  hash; it only extends the session lifetime, it does not skip the PIN.
- Rate limiting: a token bucket per forwarded IP (5 per 15 min) and a global bucket (50
  per 15 min) on `/auth/pin`. Lockouts are logged with the IP. Since design/28 P0 the global bucket counts
  failures from public addresses only (`auth_global_failures`) and never locks out a LAN or loopback address
  (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7, fe80::/10; carrier-grade NAT 100.64/10 is
  public), so a scanner on the public name cannot lock out the venue PC or a phone on church Wi-Fi. The 429
  carries `scope`: `network` (this address's bucket) or `everyone` (the global one). Each attempt is counted as
  a failure in the same tick that checks the buckets, before its PIN is verified, and settled after
  (`Auth.beginAttempt`, `settleAttempt`): a burst of concurrent guesses from one address gets 5 verified, and
  public addresses 50 in all (the review of P0 measured 300 of 300 verified in one burst before). The
  trade-off: LAN addresses have no hub-wide ceiling, so a guest on the LAN rotating addresses (IPv6 link-local
  and ULA included) gets more tries than before, still 5 per address per 15 minutes, each an Argon2
  verification (design/28 §4, owner question 15).

## Authorisation

- Every route declares `role: 'operate' | 'edit' | 'output' | 'public'`; a startup check
  fails the process if a route lacks one.
- Every route also declares the lowest session cap it accepts (design/28 §3.2): `view` (reads a phone shows,
  sign-in and sign-out, files), `light` (presentation and playlist saves, restores and History reads, uploads,
  media names and tags) or `full` (everything else: every `DELETE`, fonts but `GET /fonts`, themes and theme
  revisions, folder writes, imports, PowerPoint routes, jobs, capabilities, settings writes, PINs, outputs and
  tokens, diagnostics, backups, every live and operate route, `/internal/*`). The startup check fails a route
  without one; at run time a missing cap means `full`, so a new route is closed to phones until it says
  otherwise. The hub checks, in order: the internal secret (library process), the Host, the HTTPS upgrade, the
  principal; then, for a session whose cap is below full, the route's cap (403 `cap` with `need`); then the
  role as before. Full sessions, tokens and anonymous callers never meet the cap check.
  `apps/hub/test/phones-routes.test.ts` holds the table and refuses every route above a `view` and a `light`
  session.
- `operate` includes `edit`.
- Live events over WebSocket are accepted only from `operate` sessions. Edit sessions'
  sockets receive `library.delta` only.
- A link to one deck (ADR 0022) is no principal. Its routes (`/shared/:link`, `/open`, `/files/:hash`, `/comments`) are
  `public` and check the link's secret themselves, on every request; they serve the shared copy of that deck, the files
  the copy names and, for a commenting link, the comments on the slides it shows. `apps/hub/test/sharing.test.ts` holds
  what a guest cannot reach.
- Output tokens authorise `GET /files/*`, `GET /cache/manifest`, `GET /live` and the
  WebSocket as role `output`, nothing else.

## Transport and headers

- DSM terminates TLS. The hub listens on plain HTTP on the Docker network, trusts
  `X-Forwarded-For` and `X-Forwarded-Proto` only from `ORDO_TRUSTED_PROXY`, and rejects
  non-HTTPS forwarded requests except on the Docker network itself.
- Headers on every response: `Strict-Transport-Security: max-age=31536000`,
  `Origin-Agent-Cluster: ?1`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`
  on the operator origin (keeps the opener for popups it opens while isolating from
  others), `Document-Isolation-Policy: isolate-and-credentialless` on output origins (cross-origin
  isolated without COOP, so the opener stays and the output's workers share the GO counter; ADR 0017,
  Q167/O46, ADR 0003), and a CSP:
  `default-src 'self'; connect-src 'self' https://hub.<venue>.synology.me wss://hub.<venue>.synology.me; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'`.
- API responses (`/api/v1/*`, `securityHeaders('api')`) carry `Content-Security-Policy: default-src 'none';
  sandbox` and `X-Content-Type-Options: nosniff` instead: opened as a page, any of them (a stored file's link,
  an error) is a document with an opaque origin that may load and run nothing. A CSP applies only to the
  document it arrives with, so pictures, video, fonts and `fetch()` that use these responses are unaffected.
  `GET /files/:hash` also sends an active type (SVG, the only one the hub stores) as
  `Content-Disposition: attachment`, so opening it downloads it (review 2026-11-13 R4: an edit-PIN holder
  could upload an SVG with a `<script>` that ran on the operator origin with the viewer's session when an
  operator opened its link; `e2e/svg-media.spec.ts`). The Pages demo's service-worker hub sends the same
  headers for its files (design/26).
- `Permissions-Policy`: operator origin `hid=(self), midi=(self), window-management=(self), fullscreen=(self)`; output origins `fullscreen=(self), screen-wake-lock=(self), window-management=(self)`; stage `screen-wake-lock=(self), fullscreen=(self)`.
- Cookies: `HttpOnly; SameSite=Lax; Path=/`, `Secure` behind https, host-only (no `Domain`: each role host
  signs in on its own, which is safer than a domain cookie and stays). The stage window authenticates with a
  token principal (`x-ordo-token` or `?token=`), not a cookie.
- WebSocket origin check: the `Origin` header must be one of the known role origins.
- HTTP writes (every non-GET, HEAD or OPTIONS API request, design/28 P0; before P0 only the socket upgrade
  checked `Origin`): a present `Origin` must be the request's own host or the venue domain or one of its role
  hosts, else 403 `origin` (`null` included; the same rule as the upgrade, `net.ts` `originAllowed`). A
  session's write must carry `x-ordo: 1` (`HEADER_CLIENT`), which every ordo client sends: always from a capped
  session, and from a signed-in full session once Phones is on (`settings.phones.enabled`), else 403
  `x_ordo_required` ("Reload ordo: this page is older than the hub."). Anonymous callers (sign-in, setup,
  sign-out) and output tokens never need it; the Origin check covers them. A page made elsewhere cannot set
  the header without a CORS preflight the hub never answers, so a cross-site form or fetch cannot write with
  the venue's cookie even where `SameSite=Lax` would let it through.

## Input handling

- All bodies validated with Zod; unknown keys rejected.
- Pictures of a native PowerPoint import (design/27 §4, §12) are identified by their header, read with
  bounded reads, never by name. ffmpeg reads each only through the demuxer of the format it was checked as,
  with the file-only protocol whitelist and `-max_pixels` from the header's size; a picture stored ready
  (without a media job) must be a still PNG, JPEG, GIF or WebP within 8,192 px a side and 40 MP, and one
  import decodes at most 6,000 MP.
- Uploads: size limit 4 GB, extension and sniffed MIME must agree, stored under a hash
  name, never executed. An SVG is only ever drawn as an image (an `<img>`, a CSS background: no script
  runs, nothing external loads) or served as a download (above); the PNG still that may come with it
  (design/12 "Media pipeline") is checked by its header (a PNG within 3840 px wide and 16.7 MP, at most
  96 MB, of the shape the SVG's root element declares) before anything is stored, and decoded by `ffprobe`
  in the media job. ffmpeg, LibreOffice and pdftoppm run with a timeout, a memory
  limit, and no network.
- LibreOffice never sees a deck as uploaded (design/27 §5 "Render copy", §12). A CPU-pool task writes
  a render copy: every XML part re-written from the bounded parser's tree (no declaration or entity
  survives), every relationship and the content types rebuilt under generated part names, and
  External targets, `vbaProject.bin`, OLE binaries, embedded packages and fonts, ActiveX, media
  payloads, notes, comments and custom XML left out. soffice then runs through `sofficeToPdf`
  (`apps/hub/src/pptx/fallback.ts`): `prlimit --as` (2 GiB), `unshare -rn` (an empty network
  namespace) where the container allows it, else proxy variables pointing at a dead port, a
  throwaway profile and `HOME` in the job's scratch directory, a minimal environment, and the
  `tools.run` timeout that kills its whole process group (`soffice.bin` included). The native
  import and the 'Pictures (LibreOffice)' import share this path.
- Import zips: path traversal rejected; member count and total size capped.
- PowerPoint decks for the native import (design/27 §12) are parsed on the hub only on the CPU pool (512 MB
  heap, 2 minutes per batch of slides, 15 minutes per import), never on the event loop; when the pool cannot start
  the import fails cleanly (the picture import cannot build its render copy either, and LibreOffice never
  sees a deck as uploaded: a 'Pictures (LibreOffice)' import whose copy cannot be built fails too). Zip reading skips what is never read (embeddings,
  `vbaProject.bin`, custom XML, document properties), keeps XML parts within 8 MB each and 64 MB in all,
  extracts only referenced pictures (≤ 2,000, ≤ 1 GiB) under generated names, and expands no nested zip;
  the LibreOffice follow-up, reference pictures, the picture import and the text repair read decks the same
  way, and a zip whose entries' data overlap is refused. A picture is kept as it is only within its pixels'
  bytes (4 a pixel plus 1 MiB, at most 64 MiB); a larger one is re-encoded, so no deck ships padding.
  A part or slide that cannot be read keeps its text (M9's rescue), never fails the deck.
- A deck the operator imports as editable slides is also parsed in the uploading browser (design/27 §2
  "Where the deck is parsed"), in a Web Worker with a deadline after which it is terminated, never on the
  page's thread and never while a playlist is live; the browser's zip reader (`zip-bounded.ts`) reads the
  central directory itself, refuses overlapping entries and more than 200,000, and counts inflated bytes
  against the same caps as they come (an entry that inflates past its declared size stops the read), and
  pictures and clips are only read for their first bytes. Any failure uploads the deck without a scene.
- The hub trusts nothing of that scene (`clientScene`): a part over 32 MB is dropped before it is stored;
  the stored scene is read, parsed and checked on the CPU pool (a zod schema with a bound on every list,
  string and part name before any reaches the LibreOffice follow-up's payload; this hub's converter version,
  stored fields and LibreOffice state; every slide through the `Slide` schema, the hub building from what
  that parse returns, never the raw object, and sanitized and parsed again when version 1 is assembled; every shape file checked again as the pool's own are and re-hashed), and a
  scene it refuses makes it parse the deck itself. The scene file holds every slide's text and speaker notes,
  so it is released once version 1 is saved or the import fails.
- Deck-derived strings (titles, file names, section and part names, hosts) reach a job log line or
  `source.log` only with control characters and line breaks removed and cut to 200 characters, so a deck
  cannot forge `[warn]`/`[error]` lines or a log line's time stamp.
- Clipboard HTML pasted into the editor is untrusted (any page a volunteer copies from can write it,
  `data-ordo-objects` included). The editor reads it with a bounded tokenizer (4 M characters, 100,000
  nodes, 256 levels, linear time, no throw: `CLIPBOARD_LIMITS`, fuzzed), keeps only slide objects that pass
  the schema, the importers' sanitizer and the render clamp, drops their re-import identity, and pastes at
  most what a slide draws; an error boundary keeps a render error from unmounting the operator window
  (design/15 "Clipboard", "Errors"). The hub's schema check on save stays the last line.

## Secrets and logs

- No secrets in the image. PINs are set on first run. Tokens never appear in logs (URLs
  are logged with the token redacted).
- Diagnostics export strips cookies, tokens and PIN hashes.

## Dependencies

Renovate or Dependabot weekly; `pnpm audit` in CI fails on high severity.
