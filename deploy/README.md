# Deploying the ordo hub on a Synology NAS

The hub is a single container (`vrwarp/ordo-hub`) that serves the API, the WebSocket and the operator,
output and stage apps. TLS is terminated by DSM's reverse proxy. Background: `docs/design/22-deployment.md`
and `docs/design/21-security.md`.

## 1. Hostnames and certificate (do this first)

The apps run on separate origins under your DDNS name, written `<venue>.synology.me` below:

| Host                                 | Serves                     |
| ------------------------------------ | -------------------------- |
| `op.<venue>.synology.me`             | Operator app (also `hub.`) |
| `out1.` … `out6.<venue>.synology.me` | Output windows             |
| `stage.<venue>.synology.me`          | Stage display              |
| `decks.<venue>.synology.me`          | Decks, for speakers        |

1. DSM, Control Panel, External Access, DDNS: confirm the name and that `op.<venue>.synology.me` resolves
   from outside the LAN.
2. DSM, Control Panel, Security, Certificate: add a Let's Encrypt certificate for `<venue>.synology.me`
   with the wildcard `*.<venue>.synology.me`. If DSM refuses the wildcard, see design/22 for the
   Cloudflare fallback. Only `ORDO_DOMAIN` changes.

## 2. Data folder

Create `/volume1/docker/ordo/data`. The container runs as uid 1000 (`node`), so give that uid write
access (File Station, Properties, Permission, or `sudo chown -R 1000:1000 /volume1/docker/ordo/data`
over SSH). Inside it the hub creates:

| Path               | What                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ordo.db`          | The library: presentations, playlists, media records, settings, PINs and sessions (with `-wal` and `-shm` beside it)                                       |
| `live.db`          | The live process's own database: the live journal and snapshots, and its copies of the library's settings and recently live playlists (with `-wal`/`-shm`) |
| `supervisor.json`  | Pids, states and restart counts of the two hub processes, rewritten on every change (informative only)                                                     |
| `media/`, `fonts/` | Content-addressed files                                                                                                                                    |
| `uploads/`         | Uploads in progress (resumable uploads keep theirs for 7 days; temp files of interrupted ones are removed at start)                                        |
| `tmp/`             | Scratch files of running jobs (emptied at start)                                                                                                           |
| `backups/`         | Nightly and on-demand database backups with their media manifests                                                                                          |

Include `/volume1/docker/ordo/data` in the venue's Hyper Backup task. The nightly backups in
`backups/` plus the content-addressed `media/` and `fonts/` folders make up a complete backup. `live.db` is
not part of a backup: it holds the state of a service in progress, which a restore does not bring back.

## 3. Compose project

Container Manager, Project, Create, with `deploy/compose.yaml` from this repo.

The `image` tag must be one that is published on [Docker Hub](https://hub.docker.com/r/vrwarp/ordo-hub/tags),
or the pull fails with `manifest unknown`. Each merge to `main` publishes `sha-<commit>`, which never changes
(use one of these for a venue), and moves `edge` to the same build. `vX.Y.Z` and `latest` exist only once a
version tag has been pushed to the repository.

Set:

| Variable             | Value                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORDO_DOMAIN`        | `<venue>.synology.me`                                                                                                                                                                    |
| `ORDO_TRUSTED_PROXY` | `172.16.0.0/12` (requests from DSM's reverse proxy arrive from the Docker bridge). Only these addresses may set `X-Forwarded-For`/`-Proto`                                               |
| `ORDO_TZ`            | The venue's IANA time zone, e.g. `America/Los_Angeles`. Seeds Settings → General → Time zone on first run; that setting is the one source afterwards (countdowns and the nightly backup) |
| `ORDO_ALLOWED_HOSTS` | Optional, comma separated. Extra host names the hub answers for besides `ORDO_DOMAIN` and its labels, `localhost` and loopback; any other `Host` gets 421                                |
| `ORDO_PORT`          | `8080`, the port inside the container; leave it. For another NAS port change only the left-hand number in `ports` (`127.0.0.1:6736:8080`) and the reverse proxy's destination            |
| `ORDO_IMPORT_ROOTS`  | Optional, colon separated. Folders `POST /import/pro7 {path}` may read from (default `/data/import:/import`)                                                                             |

The container publishes only `127.0.0.1:8080`, so the hub is reachable only through the reverse proxy.
Never set `ORDO_DEV_PIN` in production.

## 4. DSM reverse proxy rules

Control Panel, Login Portal, Advanced, Reverse Proxy. Create one rule per hostname: `op`, `hub`, `decks`,
`stage`, `out1` … `out6`.

| Field                                  | Value                                                               |
| -------------------------------------- | ------------------------------------------------------------------- |
| Source protocol / hostname / port      | HTTPS / `<name>.<venue>.synology.me` / 443, enable HSTS             |
| Destination protocol / hostname / port | HTTP / `localhost` / 8080                                           |
| Custom header (Create, WebSocket)      | adds `Upgrade: $http_upgrade` and `Connection: $connection_upgrade` |
| Custom header                          | `X-Forwarded-Proto: https`                                          |
| Custom header                          | `X-Forwarded-Host: $host`                                           |
| Advanced Settings, proxy timeouts      | 3600 s (connect, send and read), so WebSockets are not cut          |
| Advanced Settings, max body size       | large enough for video uploads, or use the resumable upload API     |

Assign the wildcard certificate to every rule (Security, Certificate, Settings).

The hub picks the app by the `Host` label: `op`/`hub` serve the operator, `out<k>` serve the output app,
`stage` serves the stage display. Behind the proxy the browser's host arrives in `X-Forwarded-Host`, which
the hub honours only from `ORDO_TRUSTED_PROXY` addresses. Every host serves `/api/v1/*` and `/ws`. A
plain-HTTP request that comes through the trusted proxy is redirected to HTTPS. Requests for any other
host name are refused with 421.

## 5. First run

Open `https://op.<venue>.synology.me`. While no PINs exist, the operator shows first-run setup, which sets
the Operate PIN and the Edit PIN (6 to 12 digits, different from each other). Setup is disabled once the
PINs exist. To change PINs later, an Operate session calls `PUT /api/v1/auth/pins`.

Five wrong PINs from one IP lock that IP out for 15 minutes; each attempt counts as soon as it arrives, so
five sent at once are all the tries an address gets. Fifty wrong PINs from public addresses lock the login
for every public address for 15 minutes; addresses on the venue's own network (10/8, 172.16/12, 192.168/16,
loopback, link-local, IPv6 ULA) are never locked by them, so a scanner on the public name cannot lock out the
venue PC or a phone on church Wi-Fi. Each LAN address keeps its own five (design/21 "Authentication"; the
trade-off is design/28 §4). Lockouts are logged with the IP.

## 6. Presentation PC hosts entries

The presentation PC must reach the hub when the WAN is down. Add one line to
`C:\Windows\System32\drivers\etc\hosts` (open Notepad as administrator), using the NAS's LAN address:

```
192.168.1.10  hub.<venue>.synology.me op.<venue>.synology.me decks.<venue>.synology.me stage.<venue>.synology.me out1.<venue>.synology.me out2.<venue>.synology.me out3.<venue>.synology.me out4.<venue>.synology.me out5.<venue>.synology.me out6.<venue>.synology.me
```

Check it with `ping op.<venue>.synology.me`, which must answer from the LAN address. DSM's reverse proxy
listens on the LAN too, and the wildcard certificate still matches.

Chrome policies, the PWA install and the rest of the PC setup are in design/22, "Presentation PC setup".

## 7. Backups and restore

- Nightly at 03:00 venue time (Settings → General → Time zone), the hub runs
  `VACUUM INTO /data/backups/ordo-YYYY-MM-DD.db` and writes `media-manifest-YYYY-MM-DD.json`, which lists
  every content hash. A restart after 03:00 does not repeat the day's backup. Backups are kept for 30 days;
  the `ordo-pre-restore-*.db` copies made by `restore` are capped at the newest three.
- Operate role: `POST /api/v1/backup/run` makes an on-demand backup and `GET /api/v1/backup/list` lists
  them.
- Restore (never during a service):

  ```sh
  docker compose stop ordo-hub
  docker compose run --rm ordo-hub restore 2026-11-01        # or a file name: ordo-2026-11-01.db
  docker compose start ordo-hub
  ```

  `restore` checks the backup's integrity and verifies every media hash in the manifest, then keeps the
  current database as `backups/ordo-pre-restore-<time>.db` before swapping. If any media file is missing
  or its content differs, it refuses to restore. Add `--force` to restore anyway. It also clears the live
  process's copies of the old library in `live.db` (settings, output tokens, recently live playlists), so
  the restarted hub serves the restored settings; the live journal and snapshot stay.
- A backup is written under a temporary `.partial` name and renamed when complete; a day's backup that
  fails an integrity check (an interrupted run of an older version) is taken again.

## 8. Upgrades

Change the image tag in the project and redeploy. Never upgrade on a Saturday evening or a Sunday. Jobs
that were running (transcodes, imports) resume after the restart; imports continue from the last item they
wrote; a job that was running when its process died three times is failed instead of retried. The live
state is restored from its snapshot and journal (a damaged snapshot falls back to one of the two before
it). On `SIGTERM` the hub stops within about 2 s even if an output window is frozen. The first start after
upgrading to the two-process hub copies the live state from `ordo.db` into the new `live.db`. Imports are refused (423) while a playlist is live; large
ProPresenter libraries with videos are best imported from a mounted folder (`/import`), zip uploads hold
at most 256 MB of documents in memory and stream media to disk.

## 9. Diagnostics

`GET /api/v1/diagnostics/export` (Operate role) downloads a zip containing the last 2,000 log lines of
each hub process, the last 500 live journal events, the settings with tokens stripped, the output health
table, and the process states. Container logs are JSON lines (`docker logs ordo-hub`); the `proc` field
says which process wrote them. Output tokens are redacted from logged URLs.

### The two hub processes

The container runs a small supervisor with two children: the **live** process (everything a running
service needs: WebSocket, GO, output config, the live playlist's files, the apps) and the **library**
process (editing, media processing, imports, backups). If one crashes it is restarted within a second.

- `docker exec ordo-hub cat /data/supervisor.json` shows each process's pid, state and restart count.
- `GET /api/v1/health` shows `library: up|down|failed`. `failed` means it crashed more than five times
  in a minute and was left down: the service keeps running, but editing and uploads answer 503. Restart
  the container after the service.
- If the live process crashes more than five times in a minute the container exits and Docker restarts it.

No DSM change is needed for this: port 8080 is still the only entry.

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
