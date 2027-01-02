# Design 21: Security

The hub is reachable from the internet through DSM's reverse proxy. This document is the
implementation of [prd/09](../prd/09-security-and-remote-prep.md).

## Threat model

- Internet scanners and opportunistic attackers hitting the public hostname.
- A person who finds an output URL (a screenshot, a shared link) trying to view live
  content or to reach the API.
- A volunteer with the edit PIN who should not be able to control the live service.
- With accounts ([design/34](34-accounts-and-access.md)): someone signed in who looks for a deck that is not shared with them,
  someone who left and kept a PIN, a link or a session, and the next person at a shared computer.
- Not in scope: a compromised NAS or LAN, or a hostile operator.

## Authentication

| Credential                        | Storage                                                                            | Lifetime                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Operate PIN, Edit PIN             | Argon2id hashes in `settings`                                                      | Until changed                                                                               |
| Session cookie                    | Random 32 bytes, SQLite `sessions` with role and expiry                            | 12 h on remembered devices, 1 h otherwise, sliding                                          |
| Capped session cookie             | Random 32 bytes, SQLite `capped_sessions` (role `edit`, cap, the PIN that matched) | 1 h, sliding, never remembered; ends when the edit PIN or the PIN it signed in with changes |
| Person's session                  | Random 32 bytes, hashed, SQLite `user_sessions` (person, app, cap, device name)    | 90 days with "Keep me signed in", else 12 h; fixed, not renewed by use                      |
| Booth computer's key              | Random 32 bytes, hashed, SQLite `booth_computers`; cookie `ordo_booth`             | Until retired; the cookie 400 days, renewed by use                                          |
| Invitation, one-time sign-in link | Random 32 bytes, hashed; the page posts it, it is never in a URL the hub sees      | Address 90 days, link 14 days, QR code 10 minutes, sign-in link 10 minutes; each works once |
| An assistant's keys               | Random 32 bytes, hashed, SQLite `assistant_keys`, `assistants` (design/52)         | One hour; the renewal key 90 days from the yes, new at each use                             |
| Output token                      | Random 32 bytes, hashed per output                                                 | Until rotated                                                                               |

- `POST /auth/pin` compares against both hashes and returns the matching role, so there is
  one login form.
- Remembered device: a checkbox sets a second long-lived cookie bound to the user agent
  hash; it only extends the session lifetime, it does not skip the PIN.
- Rate limiting: a token bucket per forwarded IP (5 per 15 min) and a global bucket (50
  per 15 min) on `/auth/pin`. Lockouts are logged with the IP. Since design/28 P0 the global bucket counts
  failures from public addresses only (`auth_global_failures`) and never locks out a LAN or loopback address
  (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7, fe80::/10; carrier-grade NAT 100.64/10 is
  public), so a scanner on the public name cannot lock out the booth computer or a phone on church Wi-Fi. The 429
  carries `scope`: `network` (this address's bucket) or `everyone` (the global one). Each attempt is counted as
  a failure in the same tick that checks the buckets, before its PIN is verified, and settled after
  (`Auth.beginAttempt`, `settleAttempt`): a burst of concurrent guesses from one address gets 5 verified, and
  public addresses 50 in all (the review of P0 measured 300 of 300 verified in one burst before). The
  trade-off: LAN addresses have no hub-wide ceiling, so a guest on the LAN rotating addresses (IPv6 link-local
  and ULA included) gets more tries than before, still 5 per address per 15 minutes, each an Argon2
  verification (design/28 §4, owner question 15). A public IPv6 address counts as its /64 (`networkOf`,
  `apps/hub/src/net.ts`): whoever has one address there has them all. A booth computer, known by its key, has a count of
  its own (`booth:<id>`), so wrong PINs typed elsewhere cannot lock it.

### People

With accounts on (`ORDO_GOOGLE_CLIENT_ID` and `_SECRET`; [ADR 0025](../adr/0025-accounts-with-google.md)):

- `GET /auth/google/start` sends the whole page to Google with a state, a nonce and a PKCE challenge; what they answer to is
  in one `HttpOnly`, `SameSite=Lax` cookie for ten minutes. `GET /auth/google/callback` checks the state, exchanges the code itself
  (`cfg.fetch`, over HTTPS with the client secret) and checks issuer, audience, expiry, nonce and `email_verified`. The
  identity token comes in that answer and not through the browser, so its signature is not checked again. The return
  address is made from `ORDO_DOMAIN`, never from the request. The answer is always a page of the app; what happened is in the
  address's fragment, which no server and no log sees.
- The sign-ins under way are few places, and nobody can take them all: a public IPv6 address counts as its /56 there.
- `redactUrl` (`apps/hub/src/log.ts`) hides `code` and `state` beside `token` and `pin`.
- A person is Google's `sub`. The address decides only which invitation fits, compared for Gmail without dots and `+tag`.
- `ORDO_ADMIN_EMAILS` are admins at every sign-in, let in again when suspended. The last admin cannot be suspended, removed or made
  less.
- `node main.js signin <address>` makes a one-time link in the hub's own shell. No request can ask for one. Wrong link and invitation
  secrets are limited for each address like wrong PINs, in a count of their own.
- A page of Decks says whose it is with every request (`x-ordo-person`) and in the socket's hello. When the cookie is somebody else's by
  now, the hub answers 401 `other_person`, or refuses the socket before it has sent anything.
- The versions of a deck say who saved it by name, or "With a PIN", without the address it came from.
- `access_log` keeps the newest 50,000 sign-ins, refusals, PIN unlocks and changes to people, teams, shares, links, owners and booth
  computers. It never holds the name of a deck. `GET /access-log` is for admins.

### The booth's PIN

([ADR 0026](../adr/0026-the-booth-computer.md)) `whereFrom` (`apps/hub/src/booth.ts`) is the one place that decides whether the operate PIN
counts where a request comes from. Where it does not, only the edit PIN is compared, the attempt is counted and the answer is that
of a wrong PIN, so nobody outside learns that a PIN is right. The church network is a private address that is not one of
`ORDO_TRUSTED_PROXY`; no header can claim it. The live process checks the PIN and writes the session, waiting for the database beside
the event loop (`Auth.soon`), so a GO never waits for a sign-in.

## Authorization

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
- `operate` includes `edit`. With accounts there are also `decks` (whoever may open Decks or Booth), `person` (a person's own session)
  and `admin`; on a hub without accounts `admin` is the operate PIN.
- **Every route also declares a guard** (design/34 §6, `Guard` in `apps/hub/src/http.ts`): what keeps it from telling of an item its caller
  may not see. A route about one deck, folder, media item or job names it and what it needs (`view`, `edit`, `manage`, `own`), and
  the check runs before its handler: 404 when the caller may not see it, 403 `view_only` or `not_owner` when they may but not enough.
  The others say `filtered` (the handler asks the rule itself), `booth`, `link` or `none`. The startup check fails a route without one.
- **One rule** (`levelOf`, `apps/hub/src/access.ts`) says what anyone may do with an item, from its owner and shares. The library process
  puts these on every change it announces; the live process applies the same rule to each socket (`apps/hub/src/audience.ts`).
  A deck, folder, media item or job that comes without them goes to nobody.
- `apps/hub/test/private.test.ts` goes through the full list of routes, sockets and messages as someone with no access and looks for a
  private deck's id, title, folder, pictures and files. A route that is not in its table fails it.
- A save may name only media and files its author may open (403 `not_yours_to_use`, which does not say which); else naming a file
  would be a way to open it. `/files/:hash` answers for files of decks and media the caller may see, and for the library's fonts.
- The library marks itself once it holds a private deck, and a build that does not know the mark's number refuses to open it
  (`refuseNewerDb`). Builds from before accounts have no such check (`deploy/README.md`, section 9).
- Live events over WebSocket are accepted only from `operate` sessions. Edit sessions'
  sockets receive `library.delta` only.
- A link to one deck (ADR 0022) is no principal. Its routes (`/shared/:link`, `/open`, `/files/:hash`, `/comments`) are
  `public` and check the link's secret themselves, on every request; they serve the shared copy of that deck, the files
  the copy names and, for a commenting link, the comments on the slides it shows. With accounts a link ends when its maker could no
  longer make it, asked at every use. `apps/hub/test/sharing.test.ts` holds
  what a guest cannot reach.
- An assistant (design/52) signs in by OAuth with PKCE, and only from the makers in `assistants/makers.ts`. Its key opens the tools at
  `/mcp` and is no principal: every other route sees nobody. Off until an admin turns it on. `apps/hub/test/assistants.test.ts`.
  With `ORDO_ASSISTANT_DECKS=1` it may also make decks and change those of its person that are shared with nobody. Slides are checked as any save is, the previews are drawn in
  the page the importers use, which has no network, and words of a licensed Bible are neither told nor drawn. Pictures come through a link of 15 minutes
  with a 32-byte key, kept in memory as its digest: the key is looked at before the body, and the link ends with the assistant. `apps/hub/test/assistant-decks.test.ts`.
- Output tokens authorize `GET /files/*`, `GET /cache/manifest`, `GET /live` and the
  WebSocket as role `output`, nothing else. A token opens any file whose hash is known, also of a deck that Booth does not
  have (design/34): whoever ran services has seen the tokens, so they are renewed when somebody leaves (`deploy/README.md` section 6).

## Transport and headers

- DSM terminates TLS. The hub listens on plain HTTP on the Docker network, trusts
  `X-Forwarded-For` and `X-Forwarded-Proto` only from `ORDO_TRUSTED_PROXY`, and rejects
  non-HTTPS forwarded requests except on the Docker network itself.
- Headers on every response: `Strict-Transport-Security: max-age=31536000`,
  `Origin-Agent-Cluster: ?1`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`
  on the operator origin (keeps the opener for pop-ups it opens while isolating from
  others), `Document-Isolation-Policy: isolate-and-credentialless` on output origins (cross-origin
  isolated without COOP, so the opener stays and the output's workers share the GO counter; ADR 0017,
  Q167/O46, ADR 0003), and a CSP:
  `default-src 'self'; connect-src 'self' https://hub.<venue>.synology.me wss://hub.<venue>.synology.me; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'`.
  The output app has `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`: Decks shows slides in a frame over its own page
  (design/31 W5).
- With a Google Cast application set (`ORDO_CAST_APP_ID`, [design/46](46-google-cast.md)) Decks may run scripts from the folders of
  Google's sender library on `www.gstatic.com`. The TV's page (`/cast/`) may run those of the receiver library, and connect to
  `ws://localhost:*`, the TV itself. A TV has no sign-in: it holds a pass, which ends with the show, for
  one deck: its slides without notes, its fonts, the pictures left for it and the files that play.
- With Google Drive's picker set up (`ORDO_GOOGLE_PICKER_KEY`, [design/48](48-google-drive.md) §6) Decks and Booth may run Google's
  sign-in library and the scripts from two folders of `apis.google.com`, show `docs.google.com` in a frame, and fetch from Drive's files. Both then have
  `Referrer-Policy: strict-origin-when-cross-origin`: Google checks by the site's name where the key is used. A large Google Slides
  deck comes by way of the hub (`POST /drive/slides`), which asks Google alone, by the file's ID, and keeps neither the file nor the token.
- API responses (`/api/v1/*`, `securityHeaders('api')`) carry `Content-Security-Policy: default-src 'none';
sandbox` and `X-Content-Type-Options: nosniff` instead: opened as a page, any of them (a stored file's link,
  an error) is a document with an opaque origin that may load and run nothing. A CSP applies only to the
  document it arrives with, so pictures, video, fonts and `fetch()` that use these responses are unaffected.
  `GET /files/:hash` also sends an active type (SVG, the only one the hub stores) as
  `Content-Disposition: attachment`, so opening it downloads it (review 2026-11-13 R4: an edit-PIN holder
  could upload an SVG with a `<script>` that ran on the operator origin with the viewer's session when an
  operator opened its link; `e2e/svg-media.spec.ts`). So do the addresses that give a file to someone without a sign-in
  (a shared link, a room computer, a TV) and to the band: one function sends them all (`sendStored`, `send.ts`). The Pages demo's service-worker hub sends the same
  headers for its files (design/26).
- `Permissions-Policy`: operator origin `hid=(self), midi=(self), window-management=(self), fullscreen=(self), microphone=(self), camera=(self)`; output origins `fullscreen=(self), screen-wake-lock=(self), window-management=(self)`; stage `screen-wake-lock=(self), fullscreen=(self), camera=(self), microphone=(self)`. The camera reads the code that introduces an iPad and Booth without the hub, and the microphone hears it when it is said by sound.
- An iPad that follows Booth directly ([ADR 0038](../adr/0038-ipads-follow-booth.md)): both prove a shared key over the certificates of the connection (HMAC-SHA-256 over
  two nonces and both fingerprints) before anything else is said; the key is made at pairing, through the hub, and kept in each browser. Booth takes nothing from it
  that changes a service. The file for a spare laptop has no PINs, tokens or addresses, but it has the church's decks: it is as private as the stick it is on.
- Cookies: `HttpOnly; SameSite=Lax; Path=/`, `Secure` behind https, host-only (no `Domain`: each role host
  signs in on its own, which is safer than a domain cookie and stays). Behind https the cookies of accounts are
  `__Host-ordo_session`, `__Host-ordo_booth`, `__Host-ordo_google` and `__Host-ordo_join` (`apps/hub/src/cookies.ts`): a browser
  takes one of that name from this very host only, so a page at another name under the venue's domain cannot put its own
  session in its place. A PIN's session keeps the name `ordo_session`, so an update signs nobody out at the booth; that
  cookie lasts 400 days, and the hub's own row says when the session is over. The stage window authenticates with a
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
- What anyone may ask without a sign-in and the library process answers (`/auth/…`, `/shared/…`) has its body read by the live
  process first (`apps/hub/src/proxy.ts`): at most 32 KB, within 10 seconds, at most 32 at once from one address, and
  over connections of their own. A body that never ends holds nothing the booth needs.
- Whether somebody may write is asked before the body is read, again once it is there, and a last time in the
  transaction that saves: a share that ended during a long upload ends the upload.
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
  a render copy: every XML part rewritten from the bounded parser's tree (no declaration or entity
  survives), every relationship and the content types rebuilt under generated part names, and
  External targets, `vbaProject.bin`, OLE binaries, embedded packages and fonts, ActiveX, media
  payloads, notes, comments and custom XML left out. soffice then runs through `sofficeToPdf`
  (`apps/hub/src/pptx/fallback.ts`): `prlimit --as` (2 GB), `unshare -rn` (an empty network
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
  extracts only referenced pictures (≤ 2,000, ≤ 1 GB) under generated names, and expands no nested zip;
  the LibreOffice follow-up, reference pictures, the picture import and the text repair read decks the same
  way, and a zip whose entries' data overlap is refused. A picture is kept as it is only within its pixels'
  bytes (4 a pixel plus 1 MB, at most 64 MB); a larger one is re-encoded, so no deck ships padding.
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
  cannot forge `[warn]`/`[error]` lines or a log line's timestamp.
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
