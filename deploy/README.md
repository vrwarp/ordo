# Deploying the ordo hub on a Synology NAS

The hub is a single container (`vrwarp/ordo-hub`) that serves the API, the WebSocket, and the operator,
output, stage, and Decks apps. TLS is terminated by DSM's reverse proxy. Background: `docs/design/22-deployment.md`
and `docs/design/21-security.md`.

## 1. Hostnames and certificate (do this first)

The apps run on separate origins under your DDNS name, written `<venue>.synology.me` below:

| Host                               | Serves                     |
| ---------------------------------- | -------------------------- |
| `op.<venue>.synology.me`           | Operator app (also `hub.`) |
| `out1.`–`out6.<venue>.synology.me` | Output windows             |
| `stage.<venue>.synology.me`        | Stage display              |
| `decks.<venue>.synology.me`        | Decks, for speakers        |

**None of these names is required.** The bare `<venue>.synology.me` serves everything by path: Booth at `/`, Decks at `/decks/`,
and the output and stage windows that Booth opens at `/output/` and `/stage/`. With only the bare name, one certificate without
a wildcard, one reverse proxy rule (section 4), and one return address at Google (section 6) are enough. What the names add:

- `op.` with `out1.`–`out6.` (one for each output you use) and `stage.`, if you have a stage display: Chrome runs each window
  in a process of its own, so a busy or crashed Booth page does not disturb the screens. Recommended where services are run. Set
  these up together: Booth opened at `op.` opens its windows at `out<k>.` and `stage.`.
- `decks.`: a sign-in of its own. On the bare name, Booth and Decks share one per browser: signing in to or out of one does the
  same to the other. On the booth computer, do not sign in to Decks there during a service. With `op.`, set up `decks.` too, as
  Booth at `op.` links to it.
- `hub.`: only another name for `op.`; leave it out.

1. DSM → Control Panel → External Access → DDNS: confirm the name and that `op.<venue>.synology.me` resolves
   from outside the LAN.
2. DSM → Control Panel → Security → Certificate: add a Let's Encrypt certificate for `<venue>.synology.me`
   with the wildcard `*.<venue>.synology.me`. If DSM refuses the wildcard, see design/22 for the
   Cloudflare fallback. Only `ORDO_DOMAIN` changes.

## 2. Data folder

Create `/volume1/docker/ordo/data`. The container runs as UID 1000 (`node`), so give that UID write
access (File Station → Properties → Permission, or `sudo chown -R 1000:1000 /volume1/docker/ordo/data`
over SSH). Inside it the hub creates:

| Path               | What                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ordo.db`          | The library: presentations, plans, media records, settings, PINs, and sessions (with `-wal` and `-shm` beside it)                                      |
| `live.db`          | The live process's own database: the live journal and snapshots, and its copies of the library's settings and recently live plans (with `-wal`/`-shm`) |
| `supervisor.json`  | PIDs, states, and restart counts of the two hub processes, rewritten on every change (informational only)                                                  |
| `media/`, `fonts/` | Content-addressed files                                                                                                                                    |
| `uploads/`         | Uploads in progress (resumable uploads keep theirs for 7 days; temp files of interrupted ones are removed at start)                                        |
| `tmp/`             | Scratch files of running jobs (emptied at start)                                                                                                           |
| `backups/`         | Nightly and on-demand database backups with their media manifests                                                                                          |

Include `/volume1/docker/ordo/data` in the venue's Hyper Backup task. The nightly backups in
`backups/` plus the content-addressed `media/` and `fonts/` folders make up a complete backup. `live.db` is
not part of a backup: it holds the state of a service in progress, which a restore does not bring back.

## 3. Compose project

Container Manager → Project → Create, with `deploy/compose.yaml` from this repo.

The `image` tag must be one that is published on [Docker Hub](https://hub.docker.com/r/vrwarp/ordo-hub/tags),
or the pull fails with `manifest unknown`. The project uses `edge`, the newest build of `main`: each time the project is built
again it fetches what is newest then, so do that on a weekday and not before a service. Each merge also publishes
`sha-<commit>`, which never changes: name one of these to stay on a build or to go back to it. `vX.Y.Z` and `latest` exist only once a
version tag has been pushed to the repository.

Set:

| Variable                                             | Value                                                                                                                                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORDO_DOMAIN`                                        | `<venue>.synology.me`                                                                                                                                                                    |
| `ORDO_TRUSTED_PROXY`                                 | `172.16.0.0/12` (requests from DSM's reverse proxy arrive from the Docker bridge). Only these addresses may set `X-Forwarded-For`/`-Proto`                                               |
| `ORDO_TZ`                                            | The venue's IANA time zone, e.g., `America/Los_Angeles`. Seeds Settings → General → Time zone on first run; that setting is the one source afterward (countdowns and the nightly backup) |
| `ORDO_CAST_APP_ID`                                   | Optional. The application ID of your Google Cast receiver; Decks then offers **Present on a TV** (see [A TV with Google Cast](#a-tv-with-google-cast))                                   |
| `ORDO_ALLOWED_HOSTS`                                 | Optional, comma-separated. Extra hostnames the hub answers for besides `ORDO_DOMAIN` and its labels, `localhost`, and loopback; any other `Host` gets 421                                |
| `ORDO_PORT`                                          | `8080`, the port inside the container; leave it. For another NAS port change only the left-hand number in `ports` (`127.0.0.1:6736:8080`) and the reverse proxy's destination            |
| `ORDO_IMPORT_ROOTS`                                  | Optional, colon-separated. Folders `POST /import/pro7 {path}` may read from (default `/data/import:/import`)                                                                             |
| `ORDO_GOOGLE_CLIENT_ID`, `ORDO_GOOGLE_CLIENT_SECRET` | Optional. Both together turn on accounts: people sign in with Google (section 6). Without them the hub has PINs only                                                                     |
| `ORDO_ADMIN_EMAILS`                                  | With accounts: the first admins' Google email addresses, comma-separated. They are admins at every sign-in, so nobody can lock them out                                                  |
| `ORDO_GOOGLE_PICKER_KEY`                             | Optional, with `ORDO_GOOGLE_CLIENT_ID`. Files can then be chosen from Google Drive (see [Files from Google Drive](#files-from-google-drive))                                             |

The client secret and the addresses stay in the project on the NAS. They are not in the database and not in its backups.
Do not put them in a file that is shared or committed.

The container publishes only `127.0.0.1:8080`, so the hub is reachable only through the reverse proxy.
Never set `ORDO_DEV_PIN` in production.

## 4. DSM reverse proxy rules

Control Panel → Login Portal → Advanced → Reverse Proxy. Create one rule per hostname you use
(section 1): the bare `<venue>.synology.me`, and `op`, `decks`, `stage`, and `out1`–`out6`.

| Field                                  | Value                                                               |
| -------------------------------------- | ------------------------------------------------------------------- |
| Source protocol / hostname / port      | HTTPS / `<name>.<venue>.synology.me` / 443, enable HSTS             |
| Destination protocol / hostname / port | HTTP / `localhost` / 8080                                           |
| Custom header (Create → WebSocket)     | adds `Upgrade: $http_upgrade` and `Connection: $connection_upgrade` |
| Custom header                          | `X-Forwarded-Proto: https`                                          |
| Custom header                          | `X-Forwarded-Host: $host`                                           |
| Advanced Settings → proxy timeouts     | 3600 s (connect, send, and read), so WebSockets are not cut         |
| Advanced Settings → max body size      | large enough for video uploads, or use the resumable upload API     |

Assign the wildcard certificate to every rule (Security → Certificate → Settings).

The hub picks the app by the `Host` label: `op`/`hub` serve the operator, `decks` serves Decks, `out<k>` serve
the output app, and `stage` serves the stage display. Behind the proxy the browser's host arrives in
`X-Forwarded-Host`, which the hub honors only from `ORDO_TRUSTED_PROXY` addresses. Every host serves `/api/v1/*`
and `/ws`. A plain-HTTP request that comes through the trusted proxy is redirected to HTTPS. Requests for any
other hostname are refused with 421.

## 5. First run

Open `https://op.<venue>.synology.me`. While no PINs exist, the operator shows first-run setup, which sets
the Operate PIN and the Edit PIN (6 to 12 digits, different from each other). Setup is disabled once the
PINs exist. To change PINs later, an Operate session calls `PUT /api/v1/auth/pins`.

With accounts (section 6), the operate PIN is the booth's PIN. Five wrong PINs from one IP lock that IP out for 15 minutes; each attempt counts as soon as it arrives, so
five sent at once are all the tries an address gets. Fifty wrong PINs from public addresses lock sign-in
for every public address for 15 minutes; addresses on the venue's own network (10/8, 172.16/12, 192.168/16,
loopback, link-local, IPv6 ULA) are never locked by them, so a scanner on the public name cannot lock out the
booth computer or a phone on church Wi-Fi. Each LAN address keeps its own five (design/21 "Authentication"; the
tradeoff is design/28 §4). Lockouts are logged with the IP.

## 6. Accounts: people sign in with Google

Optional. Without this section everyone uses the two PINs. With it, each person signs in to Booth and Decks with their own
Google account, decks can be private, and the operate PIN can be limited to the computer in the booth
([design/34](../docs/design/34-accounts-and-access.md)).

### First

1. Accounts need ordo **0.21.0 or later**. If the hub is older, upgrade it first (section 9): an older one ignores
   what follows and says nothing. `https://op.<venue>.synology.me/api/v1/auth/me` answers with the `version` that runs.
2. Make a backup (section 8), and copy `ordo-*.db` and its `media-manifest-*.json` from `backups/` to **another folder**: the hub deletes
   backups after 30 days. A version of ordo from before accounts does not know what a private deck is and would show it to everyone, so
   to go back to one you need this backup.

### At Google, once

1. Sign in at `https://console.cloud.google.com` with an account that belongs to the church, and make a project, for example
   `ordo`. Under IAM add a second person as owner, so that the church does not lose it with one account.
2. Google Auth Platform → Branding and Audience: the name people will see, an email address for support, **External**, then **Publish
   app**. While it says Testing, only the people listed there can sign in. ordo asks only who somebody is (`openid`, `email`,
   `profile`), never for email. Drive is a set-up of its own ([Files from Google Drive](#files-from-google-drive)).
3. Clients → Create client → **Web application**. Under Authorized redirect URIs, add those for the names
   you use: the first two for `op.` and `decks.`, and the third for the bare name. Adding all three does no harm.

   ```
   https://op.<venue>.synology.me/api/v1/auth/google/callback
   https://decks.<venue>.synology.me/api/v1/auth/google/callback
   https://<venue>.synology.me/api/v1/auth/google/callback
   ```

   A sign-in ends at the name it started from. If Google says `redirect_uri_mismatch`, that name's address is missing here.

4. Google shows the client secret once. Put the ID, the secret, and the admins' email addresses into the project's environment (section 3) and deploy it again.

Google deletes a client that nobody used for six months.

### In ordo

1. An address in `ORDO_ADMIN_EMAILS` opens `https://decks.<venue>.synology.me`, clicks **Continue with Google**, then opens their name menu
   at the top right and selects **People and teams**. Invite others by email address, link, or QR code. Each invitation sets whether they may use Decks, and prepare or run in Booth.
2. On the booth computer: open Settings → Booth computers → **This is the booth computer**. It opens with the operate PIN.
3. When everyone who works from home has an account: in Booth, signed in with your Google account and not with the PIN, open Settings →
   PINs and phones → **Where the booth PIN works**, and choose **On booth computers, and from the church network**. The church network is a way back in when a browser's data was cleared. **Check it first**: open
   that page on a computer that is online through a phone's mobile data, not the church's Wi-Fi. If it says that the visit
   comes from the church network, the router hides where visitors come from; then choose **On booth computers only**. The page lists
   any booth computers that somebody set up with only the PIN; retire those you do not recognize.

What existed before stays open to everyone in Booth and in Decks. What a person creates in Decks from now on is private until they
share it. Ask everyone to save before the change: what somebody typed under a PIN and did not save is offered again only after
signing in with that PIN on the same computer, not to whoever signs in with Google.

### When somebody leaves

Open People, select the person, hand over their files to someone else, and then remove them. **Suspend** shuts them out immediately while keeping their files.
Do not remove or suspend someone during a service they may be running, or you will interrupt it.
Anyone who has run services has also seen the output window URLs, which open the screens without signing in. Reset each screen's link in Booth under Settings → Screens → **Reset link**, outside of a service (each window reopens with the new link).

### When Google, or the only admin, is not available

Whoever is signed in stays signed in, and the booth's PIN needs no internet. To sign one person in without Google, run this on
the NAS (SSH):

```sh
docker exec ordo-hub node /app/apps/hub/dist/main.js signin name@example.org
```

It prints a link that works once, for ten minutes, for the person it names, also as it is written on the bare name. It works for people the hub knows and for the addresses in
`ORDO_ADMIN_EMAILS`.

## 7. Booth computer hosts entries

The booth computer must reach the hub when the WAN is down. Add one line to
`C:\Windows\System32\drivers\etc\hosts` (open Notepad as administrator), using the NAS's LAN address:

```
192.168.1.10  hub.<venue>.synology.me op.<venue>.synology.me decks.<venue>.synology.me stage.<venue>.synology.me out1.<venue>.synology.me out2.<venue>.synology.me out3.<venue>.synology.me out4.<venue>.synology.me out5.<venue>.synology.me out6.<venue>.synology.me
```

Check it with `ping op.<venue>.synology.me`, which must answer from the LAN address. DSM's reverse proxy
listens on the LAN too, and the wildcard certificate still matches.

### iPads, when the internet is gone

An iPad has no hosts file. It asks the church's router for the hub's name, and the router asks the internet. So the router has to know the
answer itself.

1. In the router, find where it keeps names of its own. It is called "Local DNS", "DNS records", "Static DNS" or "Host names".
2. Add each name of the line above with the NAS's LAN address. If the router takes a wildcard, `*.<venue>.synology.me` does it in one line.
3. Give the NAS a fixed address, so that the line stays true.
4. See that iPads get the router as their DNS server, and nothing else beside it. An iPad that also has `8.8.8.8` may ask there.
5. A router that cannot do this: DSM can (package **DNS Server**), and the router then names the NAS as the DNS server for everybody.

**Test it.** Unplug the internet from the router and leave the Wi-Fi on. Wait a minute, open ordo on an iPad's Safari and load a stage page
and the band's page again. Both must come. If they do not, the band still plays: the page opens from what is on the iPad, and the devices hear
each other. But signing in, a guest's code and a stage page will not work until the internet is back.

A private relay or a VPN on an iPad asks for names elsewhere. Turn off **Settings → Wi-Fi → (i) → Limit IP Address Tracking** for the church's
Wi-Fi.

### A weekend away, without the hub

Before you leave, with the internet:

1. On each iPad open the band's page and touch **Am I ready?**. "Charts and PDFs" and "Goes on without the hub" must have their marks.
2. On the booth's computer open Booth and leave it open for a minute, so that it meets the iPads.
3. Take a router. It needs no internet, only its Wi-Fi.

There, on each iPad: **flight mode on**, then **Wi-Fi on**, and choose the router's Wi-Fi. When the iPad says that this Wi-Fi has no internet, choose
**Use Without Internet**. Otherwise it goes to mobile data by itself, and hears nobody.

Chrome policies, the PWA install, and the rest of the booth computer setup are in design/22, "Booth computer setup".

## 8. Backups and restore

- Nightly at 03:00 venue time (Settings → General → Time zone), the hub runs
  `VACUUM INTO /data/backups/ordo-YYYY-MM-DD.db` and writes `media-manifest-YYYY-MM-DD.json`, which lists
  every content hash. A restart after 03:00 does not repeat the day's backup. Backups are kept for 30 days;
  the `ordo-pre-restore-*.db` copies made by `restore` are capped at the newest three.
- **Back up now** under Settings → Backups makes one at once and lists them (`POST /api/v1/backup/run`, `GET /api/v1/backup/list`):
  for an admin, or, on a hub without accounts, with the operate PIN.
- Restore (never during a service):

  ```sh
  docker compose stop ordo-hub
  docker compose run --rm ordo-hub restore 2026-11-01        # or a file name: ordo-2026-11-01.db
  docker compose start ordo-hub
  ```

  `restore` checks the backup's integrity and verifies every media hash in the manifest, then keeps the
  current database as `backups/ordo-pre-restore-<time>.db` before swapping. A database that is damaged is moved
  to `backups/ordo-damaged-<time>.db` instead; delete it when nobody needs it anymore. If any media file is missing
  or its content differs, it refuses to restore. Add `--force` to restore anyway. It also clears the live
  process's copies of the old library in `live.db` (settings, output tokens, recently live plans), so
  the restarted hub serves the restored settings; the live journal and snapshot stay. It ends every person's sign-in, invitation,
  and link to a deck, because the backup may include people, teams, and shares that were removed since: sign in again and look
  through People. The booth computers and the PINs stay.

- A backup is written under a temporary `.partial` name and renamed when complete; a day's backup that
  fails an integrity check (an interrupted run of an older version) is taken again.

## 9. Upgrades

Build the project again: it fetches the newest `edge`. Note first which build runs: `https://op.<venue>.synology.me/api/v1/auth/me`
answers with its `version`, and the newest `sha-<commit>` on Docker Hub is what you are about to get. To roll back, name the earlier
`sha-<commit>` as the image tag and build again. Never upgrade on a Saturday evening or a Sunday. **Never start a version from before accounts on a library that has private decks**:
it does not check permissions and shows them to anyone with the edit PIN. Restore the backup from before
accounts instead. Later versions refuse a library that is too new for them.

Jobs that were running (transcodes, imports) resume after the restart, and imports continue from the last item
they wrote. A job that was running when its process died three times is marked failed instead of retried. The
live state is restored from its snapshot and journal (a damaged snapshot falls back to one of the two before
it). On `SIGTERM` the hub stops within about 2 s even if an output window is frozen.

**From a version before 0.54.0** (a playlist is called a plan since): the first start gives the library its new names, and keeps it as it was in
`ordo.db.before-plans` beside it, so there has to be room for a second `ordo.db`. Before you upgrade, bring every Booth computer that worked without
the hub back to it, and load every Booth, screen and iPad again afterwards. A version from before refuses the library from then on. To go back, stop the hub,
put `ordo.db.before-plans` in the place of `ordo.db`, delete `ordo.db-wal`, `ordo.db-shm` and `live.db`, and start the earlier version: what was changed
since the upgrade is lost.

The first start after upgrading to the two-process hub copies the live state from `ordo.db` into the new
`live.db`. Imports are refused (423) while a plan is live. Large ProPresenter libraries with videos are
best imported from a mounted folder (`/import`); zip uploads hold at most 256 MB of documents in memory and
stream media to disk.

## 10. Diagnostics

`GET /api/v1/diagnostics/export` (Operate role) downloads a zip containing the last 2,000 log lines of
each hub process, the last 500 live journal events, the settings with tokens stripped, the output health
table, and the process states. Container logs are JSON lines (`docker logs ordo-hub`); the `proc` field
says which process wrote them. Output tokens are redacted from logged URLs.

### The two hub processes

The container runs a small supervisor with two children: the **live** process (everything a running
service needs: WebSocket, GO, output config, the live plan's files, the apps) and the **library**
process (editing, media processing, imports, backups). If one crashes it is restarted within a second.

- `docker exec ordo-hub cat /data/supervisor.json` shows each process's PID, state, and restart count.
- `GET /api/v1/health` shows `library: up|down|failed`. `failed` means it crashed more than five times
  in a minute and was left down: the service keeps running, but editing and uploads answer 503. Restart
  the container after the service.
- If the live process crashes more than five times in a minute the container exits and Docker restarts it.

No DSM change is needed for this: port 8080 is still the only entry.

## A TV with Google Cast

Decks can show a deck on a Chromecast or a TV with Google Cast ([design/46](../docs/design/46-google-cast.md)). The TV opens a
page of your hub and draws the slides itself, so the address of Decks must be reachable by the TV over HTTPS with a certificate that browsers trust.

1. In the [Google Cast SDK Developer Console](https://cast.google.com/publish/), choose **Add new application**, then
   **Custom Receiver**. The receiver application URL is `https://decks.<ORDO_DOMAIN>/cast/`, with the slash at the end.
2. Until the application is published, only TVs you register can open it: **Add new device**, with the serial number of the
   Chromecast. Wait until the console says it is ready for testing (about 15 minutes), then restart the Chromecast.
3. Set `ORDO_CAST_APP_ID` to the application ID (eight letters and digits; it is no secret) and restart the hub.
4. In Chrome or Edge on a computer, or Chrome on Android, on the same network as the TV: Decks → **Where to present** →
   **Present on a TV (Google Cast)…**.

Not from an iPhone, an iPad, Safari or Firefox: Google has no Cast for them on the web.

## Files from Google Drive

People can choose Google Slides, PowerPoint and PDF files in Google's own picker, in Decks and in Booth
([design/48](../docs/design/48-google-drive.md)). ordo can open only the files they choose. They have nothing to set up; this is once, for the church,
about ten minutes at `https://console.cloud.google.com`. Use the project of section 6 if there is one; without it, make a project and a
**Web application** client as described there (steps 1 to 3). A hub with PINs only needs the client's ID and no secret.

1. **APIs & Services → Library**: turn on **Google Picker API** and **Google Drive API**.
2. **Google Auth Platform → Data Access → Add or remove scopes**: add `https://www.googleapis.com/auth/drive.file`. It is among
   the non-sensitive ones. Under **Audience** the app must be published: while it says Testing, only the people listed there can use it.
3. **Google Auth Platform → Clients** → your client → **Authorized JavaScript origins**: add the names you use, without a slash at the end.

   ```
   https://op.<venue>.synology.me
   https://decks.<venue>.synology.me
   https://<venue>.synology.me
   ```

4. **APIs & Services → Credentials → Create credentials → API key**. Restrict it. Application restrictions: **Websites**, with the three
   lines below. API restrictions: **Google Picker API**.

   ```
   https://*.<venue>.synology.me/*
   https://<venue>.synology.me/*
   https://docs.google.com/*
   ```

   The last line belongs there: the picker is a page of Google's, and without it the picker says that the key is invalid.

5. Put the key into the project's environment as `ORDO_GOOGLE_PICKER_KEY`, beside `ORDO_GOOGLE_CLIENT_ID`, and deploy it again. Reload Decks: its Import
   page has **Choose from Google Drive…**. If it does not, the hub's log says at its start what is wrong with the setting.

Google may take a few minutes until a new origin or key works. The key is no secret, as every browser that uses the picker gets it, but it works only on the addresses above.
To turn all of this off, remove `ORDO_GOOGLE_PICKER_KEY` and deploy again.

## Building the image

```sh
docker build -t vrwarp/ordo-hub:dev .
docker run --rm -p 8080:8080 -e ORDO_DOMAIN=localhost -v "$PWD/.data:/data" vrwarp/ordo-hub:dev
```

Then open `http://op.localhost:8080`. Chrome resolves `*.localhost` to loopback, so the role origins work
without a reverse proxy.

## Local development

```sh
pnpm install
pnpm --filter @ordo/hub dev       # tsx watch; ORDO_DATA=./.data, ORDO_DOMAIN=localhost by default
ORDO_DEV_PIN=111111:222222 pnpm --filter @ordo/hub dev   # pre-set Operate and Edit PINs (dev only)
```
