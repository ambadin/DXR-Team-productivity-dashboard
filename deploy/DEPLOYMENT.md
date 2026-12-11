# Containerizing and hosting the DXR Team Productivity Hub

Follows the *Developer Podman Containerization and Local Validation Guide* and the *Team-FSA Linux Hosting and NGINX Operations Guide*
(mail of 15 Oct 2026). Target: the shared FSA Linux server, rootless Podman + Quadlet, host NGINX in front.

> **Status: image 1.0.1 built and validated locally with Podman (see 3a).** The Quadlet and NGINX files have not been run on the Linux server yet.
> Items marked **TBC** need a real value or an admin decision.

## 1. What gets deployed

| Item | Value |
|---|---|
| Application name | `dxr-productivity-hub` |
| Architecture | one container (Node 22, Express) - no database, no queue. State is derived from TFS on demand |
| Image | `localhost/dxr-productivity-hub:<version>` (version from `package.json`, never `latest`) |
| Container port | 3000 |
| Private host port | `127.0.0.1:28405` - **TBC, proposed** |
| Public HTTPS port | `8407` on `<server-hostname>` - **TBC, proposed** (8401, 8403, 8404, 8405 and 8406 are already listening on the host) |
| Health endpoint | `GET /healthz` (200 `{"status":"ok"}` once data is loaded) |
| Needs outbound access to | the TFS server (HTTPS) |
| Secrets | `TFS_PAT`, `SUMMARY_TOKEN` as named Podman secrets |
| Persistent data | named volume `dxr-productivity-hub-data` on `/app/data` (optional Excel history, `overrides.json`, `sprint-months.json`) |

The ports above are placeholders: check the registry (`deployed-app-ports.xlsx`) and the server (`ss -ltn | grep -E ':(8407|28405)\b'`),
then change them in the Quadlet and the NGINX conf if they are taken.

## 2. Build and export (on the developer machine)

```powershell
# one-time: install Podman Desktop / Podman for Windows and start the machine
podman machine init
podman machine start

# builds localhost/dxr-productivity-hub:<version> for linux/amd64 and writes dist/*.tar + .sha256
.\deploy\build-release.ps1
```

Equivalent manual commands:

```powershell
podman build --format docker --platform linux/amd64 -t localhost/dxr-productivity-hub:1.0.1 -f Containerfile .
podman save -o dist/dxr-productivity-hub-1.0.1.tar localhost/dxr-productivity-hub:1.0.1
```

`.containerignore` keeps `.env`, keys, `node_modules`, tests, docs and the internal Excel/overrides out of the build context.
Do not bake secrets into the image; the PAT is only ever supplied at run time.

## 3. Local validation (required before release)

Use the exact tag that will go to Linux.

```powershell
podman load -i dist/dxr-productivity-hub-1.0.1.tar
podman images

# use throw-away secrets for the local run
"<your-tfs-pat>" | podman secret create dxr-productivity-hub-tfs-pat -
"local-test-token" | podman secret create dxr-productivity-hub-summary-token -

podman volume create dxr-productivity-hub-data
# edit TFS_URL in deploy/.env.example (or a copy) before using it as --env-file
podman run -d --name dxr-hub-test `
  -p 127.0.0.1:28405:3000 `
  --env-file deploy/.env.example `
  --secret dxr-productivity-hub-tfs-pat,type=env,target=TFS_PAT `
  --secret dxr-productivity-hub-summary-token,type=env,target=SUMMARY_TOKEN `
  -v dxr-productivity-hub-data:/app/data `
  --read-only --cap-drop=ALL --security-opt no-new-privileges --pids-limit 200 `
  localhost/dxr-productivity-hub:1.0.1

curl.exe http://127.0.0.1:28405/healthz                      # -> {"status":"ok",...}
curl.exe http://127.0.0.1:28405/api/meta                     # teams, months, tfs.errors should be []
curl.exe -o NUL -w "%{http_code}" http://127.0.0.1:28405/all-teams-productivity-report/local-test-token   # 200
podman healthcheck run dxr-hub-test
podman exec dxr-hub-test id                                   # uid=1000(node), not root
podman stats --no-stream dxr-hub-test                         # record CPU/RAM for the resource plan
podman restart dxr-hub-test; curl.exe http://127.0.0.1:28405/healthz   # restart behaviour
podman logs dxr-hub-test
```

Open `http://127.0.0.1:28405/` and check: home tiles, a team page, month switching, charts, tooltips, the summary page.
Record the commands, health responses, image tag and the `podman stats` numbers in the hand-off.
Clean up: `podman rm -f dxr-hub-test; podman secret rm dxr-productivity-hub-tfs-pat dxr-productivity-hub-summary-token`.

Things this validation must confirm (they could not be tested without Podman):

- the container starts read-only (`--read-only`) and still writes to `/app/data`;
- a new named volume is seeded with `data/sprint-months.json` (`podman exec dxr-hub-test ls /app/data`);
- the server can reach TFS from inside the container and trusts its certificate (see "Internal CA" below);
- memory stays under the `MemoryMax=512M` starting value.

## 3a. Validation record (image 1.0.1, run 9 Dec 2026 on Podman 5.8.10 / WSL, linux/amd64)

| Check | Result |
|---|---|
| Image archive | `dist/dxr-productivity-hub-1.0.1.tar` (312 MB), SHA256 `c9106acaf15bef0be1d51c46b41a579bee9c02ccd762607dd9ad26062a9de271` |
| Runs as non-root | `uid=1000(node)` |
| `--read-only` root filesystem | writing `/app` fails ("Read-only file system"); writing `/app/data` works |
| Named volume seeded | `sprint-months.json` present on first start |
| `GET /healthz` and `podman healthcheck run` | `{"status":"ok"}`, exit 0, also after `podman restart` |
| UI assets | `/`, `/js/app.js`, `/vendor/chart.js` all 200 |
| TFS from inside the container | `/api/meta` -> `tfs.errors: []`, Oct-Dec 2026 loaded for all 10 teams; Nov totals 348 stories planned / 183 done, as on the developer PC |
| Summary page | secret token 200, wrong token 404 |
| Secrets | `TFS_PAT`, `SUMMARY_TOKEN` supplied as Podman secrets; none in the image |
| CPU / RAM | ~5-8 % CPU while loading TFS; memory not reported by the WSL VM, **measure with `podman stats` on the server** |

Not testable locally (the WSL Podman VM has no cgroup `pids` controller): `--pids-limit` / `PidsLimit=200`. It is set in the Quadlet and
must be confirmed on the server (`systemctl --user show dxr-productivity-hub.service -p MemoryMax,CPUQuota` and `podman inspect ... PidsLimit`).

Finding fixed during validation: a secret created with a trailing newline (PowerShell pipe) made the summary token not match. 1.0.1 trims
whitespace from `SUMMARY_TOKEN` and `TFS_PAT`. Create secrets with `printf '%s'` (Linux) or from a file without a newline.

## 4. Server layout (as `team-fsa`)

```
/home/team-fsa/apps/dxr-productivity-hub/
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ images/    # release archives (keep previous ones for rollback)
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ quadlet/   # editable source of the Quadlet files
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ conf/      # dxr-productivity-hub.conf for the admins to install into NGINX
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ secrets/   # restricted source files for Podman secrets (chmod 700)
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ certs/     # internal CA file, if needed
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ docs/      # this runbook and release notes
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ backups/   # local backup staging (chmod 700)
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ .env.example
Ã¢â€â€Ã¢â€â‚¬Ã¢â€â‚¬ .env       # non-secret runtime config (chmod 600)
```

```bash
mkdir -p ~/apps/dxr-productivity-hub/{images,quadlet,conf,secrets,certs,docs,backups}
chmod 700 ~/apps/dxr-productivity-hub/secrets ~/apps/dxr-productivity-hub/backups
```

Copy in: the `.tar` and `.sha256` -> `images/`, `deploy/quadlet/*` -> `quadlet/`, `deploy/conf/*` -> `conf/`,
`deploy/.env.example` -> `.env.example` and `.env`, this file -> `docs/`.

## 5. First deployment

```bash
cd ~/apps/dxr-productivity-hub
sha256sum -c images/dxr-productivity-hub-1.0.1.tar.sha256
cp .env.example .env && chmod 600 .env       # then edit TFS_URL (and any other non-secret value)

# secrets: write the values into restricted files, create the secrets, then shred the files you do not need to keep
umask 077
printf '%s' '<tfs-pat>'           > secrets/tfs-pat
printf '%s' "$(openssl rand -hex 8)" > secrets/summary-token
podman secret create dxr-productivity-hub-tfs-pat          secrets/tfs-pat
podman secret create dxr-productivity-hub-summary-token    secrets/summary-token
podman secret ls

podman load -i images/dxr-productivity-hub-1.0.1.tar
podman images

mkdir -p ~/.config/containers/systemd
cp quadlet/* ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start dxr-productivity-hub.service
systemctl --user status 'dxr-productivity-hub*' --no-pager
curl -s http://127.0.0.1:28405/healthz
```

The summary page address is `https://<host>:<public-port>/all-teams-productivity-report/<contents of secrets/summary-token>`.
Rotating the TFS token later: update `secrets/tfs-pat`, `systemctl --user stop dxr-productivity-hub`, `podman secret rm dxr-productivity-hub-tfs-pat`
(this application's secret only), recreate it, then start the service and check `/api/meta` for `tfs.errors`.

Persistence across logouts is a one-time admin task (`sudo loginctl enable-linger team-fsa`).

## 6. Request to the platform admins

Send the platform admins:

- Application: **DXR Team Productivity Hub**, owner: *(name)*.
- Public HTTPS port **8407** (TBC) and private loopback port **28405** (TBC); container port 3000.
- Hostname `<server-hostname>` (existing certificate - no new certificate needed unless a separate hostname is wanted).
- NGINX config: `~/apps/dxr-productivity-hub/conf/dxr-productivity-hub.conf` - please install it and reload NGINX.
  The file has placeholders for the existing certificate directives. Routes: everything under `/`; `/api/events` is Server-Sent Events
  (no buffering, long read timeout - already in the file).
- Health endpoint: `/healthz`. Upload size: none (1 MB limit set). WebSocket: not used.
- Whether access should be limited to the internal network (the dashboard has **no login**; an `allow/deny` block is prepared, commented out).
- Internal CA: if the server does not trust the CA that signed the TFS certificate, request the CA file for `certs/internal-ca.pem`
  and uncomment the two marked lines in the Quadlet.
- Network: the host must be able to reach the TFS server over HTTPS (outbound).

## 6a. Deployment record (9 Dec 2026)

- Image `localhost/dxr-productivity-hub:1.0.1` running as `dxr-productivity-hub.service` (user `team-fsa`), healthy; ~40-60 MB RAM of the 512 MB ceiling, ~2.5 % CPU, `PidsLimit=200`, read-only root, non-root user.
- NGINX: `/etc/nginx/sites-available/dxr-productivity-hub.conf` (symlinked in `sites-enabled`), public port **8407**, shared certificate
  `/etc/nginx/tls/<HOST>/`, UFW rule `8407/tcp` added, `nginx -t` OK, reloaded; the other apps (8401, 8403-8406) still return 200.
- URL: `https://<server-hostname>:8407/`; summary page `/all-teams-productivity-report/<token>`.
- The host has an outbound proxy (`http(s)_proxy`); use `curl --noproxy '*'` when testing loopback on the server.

## 7. Operations

```bash
systemctl --user status dxr-productivity-hub.service --no-pager
journalctl --user -u dxr-productivity-hub.service -n 100 --no-pager
podman ps -a && podman stats --no-stream
curl -s http://127.0.0.1:28405/healthz
```

The data refreshes from TFS every two days and on every restart (`systemctl --user restart dxr-productivity-hub.service`).
Never delete images, volumes or secrets during an incident unless the exact target and recovery plan are confirmed.

**Upgrade** (no database, so no migration):

```bash
podman load -i images/dxr-productivity-hub-1.1.0.tar
sed -i 's#dxr-productivity-hub:1.0.1#dxr-productivity-hub:1.1.0#' quadlet/dxr-productivity-hub.container
cp quadlet/* ~/.config/containers/systemd/ && systemctl --user daemon-reload
systemctl --user restart dxr-productivity-hub.service && curl -s http://127.0.0.1:28405/healthz
```

**Rollback**: set `Image=` back to the previous tag (the old archive stays in `images/`), copy the Quadlet, `daemon-reload`, restart.
No data restore is needed because nothing the app owns changes between versions.

**Backup / restore** - the only local state is the data volume (optional Excel, overrides, `sprint-months.json`); everything else is
re-read from TFS:

```bash
podman volume export dxr-productivity-hub-data -o ~/apps/dxr-productivity-hub/backups/data-$(date +%F).tar
# restore
systemctl --user stop dxr-productivity-hub.service
podman volume import dxr-productivity-hub-data ~/apps/dxr-productivity-hub/backups/data-<date>.tar
systemctl --user start dxr-productivity-hub.service
```

**Editing the sprint calendar or adding the Excel history**: `podman cp sprint-months.json dxr-productivity-hub:/app/data/`
(picked up within seconds, no restart). The workbook goes in the same way as `/app/data/Developer_Productivity_Status.xlsx`
and is optional; without it only TFS months (Oct 2026 onwards) are shown.

## 8. Release checklist (from the guides)

- [x] Linux amd64 image built and validated locally with Podman (section 3a)
- [ ] Versioned archive + checksum supplied
- [ ] No secrets in the image or in git (`.env`, workbook and overrides are ignored)
- [ ] `TFS_PAT` and `SUMMARY_TOKEN` are named Podman secrets
- [ ] Only `127.0.0.1:<private-port>` is published
- [ ] Quadlet has the volume dependency (`Requires=` + `After=`), health check, `Restart=always`, `PidsLimit`, `MemoryMax`, `CPUQuota`
- [ ] Resource evidence: record `podman stats` from section 3 (no load test has been run; the load is a few users reading cached data)
- [ ] Backup / restore / upgrade / rollback documented (section 7); migrations: none
- [ ] Ports registered and approved; NGINX conf + TLS handed to the admins; final URL recorded

## 9. Open points

1. **No authentication.** Anyone who can reach the HTTPS port can read the dashboard (the summary page is protected only by its token).
   Decide whether network restriction in NGINX is enough or whether SSO is needed.
2. **Shared secret in the mail.** The 12 Oct email contains the `team-fsa` password in clear text. Ask the admins to rotate it and
   move to SSH keys; it is deliberately not stored anywhere in this project.
3. **Public repository.** The GitHub repo is public. Keep `deploy/.env.example` placeholder-only and never commit the TFS address or tokens.
