# The hub in Docker (FR-6.14)

The hub binds beyond loopback inside a container — loopback would make it unreachable, which is the
one thing a container must not be. That is exactly the case that needs a credential, so the image
generates one on the first start and keeps it in the data volume: a restart must not invalidate the
clients that already saved it.

## Three lines

```sh
docker compose up -d                                  # image + named volume, from docker-compose.yml
docker compose logs hub | head -20                    # the address and the credential
# paste address + credential into the extension (or an MCP client)
```

Without compose:

```sh
docker run -d --name bluepencil-hub \
  -p 127.0.0.1:8787:8787 -v bluepencil-notes:/data \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  ghcr.io/popoboxxo/bluepencil:0.15.0
docker logs bluepencil-hub | head -20
```

Then, from your machine:

```sh
curl -s http://localhost:8787/api/v1/bluepencil/config | jq .
```

`{base}/health` and `{base}/config` need no credential (FR-6.10, #109), which is what makes them
usable as probes: `/health` answers the liveness fields, `/config` also reports the name, **which**
credential the hub asks for and the binding the process actually has. The image's `HEALTHCHECK`
uses `/health`, the cheaper of the two; `/config` remains the richer status read.

The `HEALTHCHECK` builds its URL from the **environment** (`$BLUEPENCIL_PORT$BLUEPENCIL_BASE`), not
from the runtime arguments. If you start the hub with `--port` or `--base`, set
`BLUEPENCIL_PORT` / `BLUEPENCIL_BASE` to the same values as well — otherwise the probe keeps calling
the default URL and the container reports `unhealthy` while the hub is running fine.

## What the container does on start

`docker/entrypoint.sh` is the entrypoint, and it does three things a plain `CMD node server.js` cannot:

1. **It binds `0.0.0.0`** — reachable from outside, which is the point of a container.
2. **It generates the shared secret when none was handed in**, stores it in
   `/data/.bluepencil-auth` (mode `0600`) and reuses it afterwards. This happens **even when
   `BLUEPENCIL_TOKEN_KEY` is set** — the hub then accepts both credentials and an operator can add
   token signing without locking out clients that already hold the secret. The first start prints a
   freshly generated secret in one line so it can be pasted into the extension; later starts only
   name the file, because a secret in every log line is a secret on every laptop that ever ran
   `docker logs`. A `0`-byte secret file counts as "not present" and is regenerated; a file that
   cannot be written (read-only mount, missing directory) aborts the start with a message naming
   `BLUEPENCIL_AUTH_SECRET`/`BLUEPENCIL_SECRET_FILE` instead of continuing with an unexported
   secret.
3. **It prints the address and the MCP endpoint** (`POST {base}/mcp`).

Hand a shared secret in and it is used instead of generating one — with or without a token key.
Keep that value stable across container re-creations, otherwise every restart invalidates every
client: write it once to an `.env` file (or a Docker secret) rather than generating it per start:

```sh
printf 'BLUEPENCIL_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env   # once, not per start
docker compose up -d
```

The entrypoint always persists a shared secret unless `BLUEPENCIL_AUTH_SECRET` is handed in.
Token acceptance is additive, not a replacement: setting `BLUEPENCIL_TOKEN_KEY` does not disable
the secret, and there is no opt-out switch for it. `BLUEPENCIL_AUTH_SECRET=""` does not disable it
either — an empty value counts as unset, so the entrypoint generates or reuses the file.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `BLUEPENCIL_NAME` | container hostname | How the hub introduces itself in `{base}/config` — a readable entry beats a container id |
| `BLUEPENCIL_PORT` | `8787` (inside) | Port the hub listens on; map it with `-p 127.0.0.1:<outside>:8787` |
| `BLUEPENCIL_BASE` | `/api/v1/bluepencil` | Base path of the API |
| `BLUEPENCIL_STORE` | `/data/notes.bluepencil.json` | Where the note set lives — keep it inside `/data` |
| `BLUEPENCIL_APP` | `bluepencil hub` | Identity reported as `/config.app`; a registry peer must match it |
| `BLUEPENCIL_ENVIRONMENT` | `dev` | The one environment this hub is the store of record for. **Closed enum: `dev`, `staging`, `live`** — any other value (e.g. `qs`) exits 1 at startup, which looks like a silent restart loop under `--restart unless-stopped`. `/config` and the startup banner name the accepted values. |
| `BLUEPENCIL_REGISTRY` | – | Registry file; makes `/mcp` an aggregate and `/config` report `federates:true` (the hub stays the store of record) |
| `BLUEPENCIL_AUTH_SECRET` | generated | Shared secret; every client sends it in `x-bluepencil-auth`. Generated into `BLUEPENCIL_SECRET_FILE` even when `BLUEPENCIL_TOKEN_KEY` is set — a hub with both accepts **both** credentials |
| `BLUEPENCIL_TOKEN_KEY` | – | Signed per-device tokens (`Authorization: Bearer …`), individually revocable. Does not replace the shared secret; configure it *in addition* to keep both doors open |
| `BLUEPENCIL_ADMIN_SECRET` | – | Opt-in admin surface at `{base}/admin`; at least 16 characters, or the hub refuses to start |
| `BLUEPENCIL_SECRET_FILE` | `/data/.bluepencil-auth` | Where the generated secret is kept (reused on the next start). A `0`-byte file counts as not present and is regenerated; if it cannot be written the container refuses to start rather than run with an unpersisted secret |

### Credentials and their headers

| Credential | Sent in | Accepted on |
|---|---|---|
| shared secret (`BLUEPENCIL_AUTH_SECRET`) | `x-bluepencil-auth: <secret>` | the notes routes (`/notes`, `/notes/{id}`, `/notes/bulk-delete`, `/notes/{id}/messages`) |
| signed token (`BLUEPENCIL_TOKEN_KEY`) | `Authorization: Bearer <token>` | the notes routes, same set |
| admin secret (`BLUEPENCIL_ADMIN_SECRET`) | `x-bluepencil-admin: <secret>` | the admin surface, plus the notes routes as a second credential — never `/mcp` |

A hub accepts as many of these as are configured; `{base}/config` names the strongest one, and
`{base}/admin/status` lists all of them (`auth: "token+secret"`, `credentials: ["token","secret"]`).
The admin secret is an operator credential, not a client one: alone it does not turn the client gate
on. No route echoes a *configured* credential value; `POST {base}/admin/devices` deliberately
returns the freshly minted token once, because the hub keeps only its id.

Extra arguments go straight to the hub, e.g. a read-only hub with a Markdown mirror:

```yaml
command: ["--read-only", "--mirror", "/data/notes.md"]
```

## The admin surface (optional)

`--admin-secret` (or `BLUEPENCIL_ADMIN_SECRET`, at least 16 characters) adds an operator page and
the routes behind it. Without it the surface does not exist: `{base}/admin` falls through to the
ordinary 404, so the container looks exactly like a hub that never had the feature.

```sh
# once: mint the operator credentials into a file, not into the run command
printf 'BLUEPENCIL_ADMIN_SECRET=%s\nBLUEPENCIL_TOKEN_KEY=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > bluepencil.env
chmod 0600 bluepencil.env

docker run -d --name bluepencil-hub -p 127.0.0.1:8787:8787 -v bluepencil-notes:/data \
  --env-file bluepencil.env \
  ghcr.io/popoboxxo/bluepencil:0.15.0
```

The same two credentials can be exported into the shell and passed with `-e` instead of through
`--env-file`. They must stay stable across re-creations, so supply the values you minted above
rather than generating new ones inline — a re-minted `BLUEPENCIL_TOKEN_KEY` invalidates every token
already issued:

```sh
set -a; . ./bluepencil.env; set +a
docker run -d --name bluepencil-hub -p 127.0.0.1:8787:8787 -v bluepencil-notes:/data \
  -e BLUEPENCIL_ADMIN_SECRET \
  -e BLUEPENCIL_TOKEN_KEY \
  ghcr.io/popoboxxo/bluepencil:0.15.0
```

The shared secret is deliberately absent here: the entrypoint generates it into the volume and
reuses it on every start, which is already the stable form. Inlining
`-e BLUEPENCIL_AUTH_SECRET="$(openssl rand -hex 32)"` into `docker run` instead would mint a new
secret on every container re-creation, so every client that saved the old one loses access. If you
must supply it yourself, append a stable `BLUEPENCIL_AUTH_SECRET=…` to `bluepencil.env` (or mount a
Docker secret) — never generate it inline.

At `{base}/admin` (`/admin/` is the same page) the operator:

- **mints per-device tokens** — this needs `--token-key`; without a signing key the page says so
  and offers the shared secret instead;
- **revokes by `jti`** — live at once. Devices minted here stay revoked after a restart through
  `devices.json`; an id from `bluepencil token` needs `--revoked-tokens` for that;
- **reads status and activity** — version, environment, credential mode, the number of issued
  client credentials, whether token issuing and durable revocation are available, and when each
  credential kind was last accepted (see below).

Issued ids are recorded in `devices.json` next to the store (for example `/data/devices.json` next
to `/data/notes.bluepencil.json`). The token itself is shown once and never stored; the hub keeps
the id. A token minted with `bluepencil token` is not listed there, but it can still be revoked by
its jti. That file is a list of **issued credentials**, one row per token — not a list of connected
clients; the page labels it accordingly. It also records which devices were revoked, and the hub enforces
that at every start: keep it with the store, and if it is damaged a hub with a token key does not start.
Deleting it forgets those revocations, unless `--revoked-tokens` holds them too.

The **Apps** tab keeps `apps.json` in the same directory (`/data/apps.json`): which page origins belong
to which app. Include it in your backups of the `/data` volume. A lost file reads as an empty list,
because a missing file is the normal start; a damaged file is reported and never overwritten.

An operator keeps using the Apps tab (`PUT {base}/admin/apps`). A token issued with the `apps`
scope can add one app atomically via `POST {base}/apps` (`{name, origins}`, limits and origin rules
unchanged); that route is the only client write on the app list, never accepts the admin secret and
refuses tokens without `apps`. `GET {base}/apps` accepts `read` or an `apps`-only token.

**What the surface can and cannot see.** It records note writes, the credentials issued from this
page and the last acceptance time per credential kind: `presence: { "token": …, "secret": … }` in
`GET {base}/admin/status`, each an ISO-8601 timestamp or `null`. The stamp is set by the shared
authentication gate, so it covers both doors (the notes API and `POST {base}/mcp`) and a reader that
only fetches notes becomes visible. It is written at most once a minute per kind, kept in memory
only (a restart resets it) and never contains a credential value. The hub does **not** list
connected clients: one shared secret makes two browsers indistinguishable, and there is no session
state to count. The `devices` field in that JSON keeps its historical name for compatibility; it is
the number of issued-credential records.

The admin credential is its own header (`x-bluepencil-admin`) and is **not** a client credential:
it is admitted as a second credential on the notes routes only, never on `/mcp`. It also does not
turn authentication on — a hub without `--auth-secret`/`--token-key` still has no client gate.

Security caveats:

- **Keep the surface on loopback or behind a dedicated origin.** It mints and revokes the
  credentials other clients use; publishing it is publishing the key ring.
- **Terminate TLS in front of it.** The image has no TLS of its own, and the admin secret crosses
  the wire on every request.
- **The probes and the journal are public.** `GET {base}/health`, `GET {base}/config` and
  `GET {base}/journal` are answered without a credential, and so is the CORS `OPTIONS` preflight on
  the API routes (when `--cors` is set); the probes carry no note data, but the journal does — it
  names the audited `noteId`, the `actor` and a `summary`. Do not expose a hub on an untrusted
  network and expect the audit trail to stay private.
- **The admin throttle keys on the socket peer address.** Behind a reverse proxy all operators
  share one budget (10 failures per 5 minutes), because every request arrives from the proxy's
  address. Bind the admin surface to a dedicated origin/loopback, or set a separate trust boundary
  accordingly.

## Binding beyond loopback without a credential (G1)

The image ships a credential on purpose: `docker/entrypoint.sh` generates a shared secret on the
first start (or uses the one you hand in) and always persists it, because binding `0.0.0.0` inside a
container is only safe when the port is gated. That is the supported shape.

A hub you start **yourself** with a non-loopback `--host` (`0.0.0.0`, a LAN address) and **no**
`--auth-secret`/`--token-key` is nevertheless still allowed — existing LAN and lab setups keep
working — but it is never silent. Every start writes this line to `stderr`:

```text
bluepencil server: WARNING (unauthenticated_non_loopback): this hub is bound to 0.0.0.0 and accepts
requests without a credential, so notes, the journal location and the author identity are readable
by anyone who can reach the port. Set --auth-secret or --token-key. This warning is not suppressed
by --quiet.
```

`--quiet` does **not** suppress it: a warning an operator can switch off is not a warning. Accepting
this bind accepts the exposure — for anyone who can reach the port:

- **Every note is readable and writeable.** Without a credential the notes API has no gate at all;
  there is no read-only mode unless you also pass `--read-only`.
- **`GET {base}/journal` is public on purpose.** It names the audited `noteId`, the `actor` and a
  `summary`, and it reports the journal `location` — and, on the `git` backend, the commit `author`
  identity. FR-6.7 records that as an **accepted risk**, not an oversight; do not try to "close" it
  by gating the route, because a history a reader cannot fetch is not a trail.
- **The image has no TLS.** On any path that is not a trusted local network, terminate TLS in front
  of the hub (Traefik, Caddy, nginx) and keep the hub itself on loopback behind that proxy: the
  shared secret and the admin secret both travel in headers on every request, and plain HTTP on a
  shared segment is a note and credential leak.

The safe default stays what the image does: publish only the port the proxy needs, hand in a stable
`BLUEPENCIL_AUTH_SECRET` (or let the entrypoint generate one), and keep a credential-free hub on
`127.0.0.1` where only this machine can reach it.

## Widening, TLS and digest pinning (G11)

The shipped `docker-compose.yml` is closed by default:

- **The published port is loopback.** `ports: ["127.0.0.1:${BLUEPENCIL_PORT:-8787}:8787"]` renders
  to `127.0.0.1:8787:8787`; `docker compose config` shows it. Nothing outside this machine can
  reach the hub until you change that line.
- **The image is pinned to an exact version** (`ghcr.io/popoboxxo/bluepencil:0.15.0`), never
  `:latest`, so a restart does not silently change the code under an operator.
- **The container runs hardened:** `read_only: true`, `tmpfs: ["/tmp"]`,
  `cap_drop: ["ALL"]`, `security_opt: ["no-new-privileges:true"]`. The only writable paths are the
  `/data` volume (store and generated credential) and `/tmp`. The entrypoint creates what it needs
  there, so the hardening needs no extra flags.

**Widening is an explicit edit, never a default.** To publish on all host interfaces:

```yaml
services:
  hub:
    ports:
      - "0.0.0.0:${BLUEPENCIL_PORT:-8787}:8787"   # exposes the hub to your network
```

Do that only behind a TLS-terminating reverse proxy and with a stable credential. The image has no
TLS: on anything but a trusted local network, terminate TLS in front of the hub (Traefik, Caddy,
nginx), keep the hub itself on loopback, and let the proxy be the only listener. The shared secret,
the admin secret and every note travel in plain HTTP otherwise.

**Digest pinning is recommended for production, not the compose default.** A version tag is
reproducible across platforms while a digest also freezes the exact image bytes. For a production
deployment, resolve and pin the digest:

```sh
docker buildx imagetools inspect ghcr.io/popoboxxo/bluepencil:0.15.0
# image: ghcr.io/popoboxxo/bluepencil:0.15.0
# digest: sha256:<64 hex>
```

```yaml
image: ghcr.io/popoboxxo/bluepencil@sha256:<64 hex>   # production: exact bytes
```

The root compose file keeps the version tag so that `docker compose pull` follows the documented
release line without an edit per release; the digest is the stricter opt-in for a deployment that
must not move at all.

## The viewer — a second port, off by default

Since 0.14.0 the viewer is a **second listener with its own origin**, not a path on the hub port. It
is off unless configured, needs its own published port, and needs an explicit origin in this image.
Nothing about it is a default: the shipped compose file carries the second mapping only as a
comment, so nothing is published until an operator uncomments it.

```yaml
services:
  hub:
    ports:
      - "127.0.0.1:${BLUEPENCIL_PORT:-8787}:8787"
      - "127.0.0.1:${BLUEPENCIL_VIEWER_PORT:-8788}:8788"   # opt-in, loopback only
    volumes:
      - bluepencil-notes:/data
      - "./dist:/viewer:ro"                                # the built layer bundles
    environment:
      BLUEPENCIL_ADMIN_SECRET: "${BLUEPENCIL_ADMIN_SECRET:?set the viewer's operator secret}"
    command: ["--viewer", "--viewer-port", "8788",
              "--viewer-assets", "/viewer", "--viewer-allow", "app.example.com",
              "--viewer-origin", "https://view.example.com"]
```

The same flag set ships as a commented `command:` example in `docker-compose.yml`, next to the
commented second port mapping. Use both or neither.

**--viewer-origin is required in this image.** `docker/entrypoint.sh` hands the hub `--host
0.0.0.0`, and the viewer inherits that bind unless `--viewer-host` overrides it. A wildcard bind
(`0.0.0.0`, `::`, `""`) names no address that a URL could carry, so the hub refuses to start with
`viewer_origin_required` instead of deriving `http://0.0.0.0:8788`. Give it the public origin
(`--viewer-origin https://view.example.com`, or `BLUEPENCIL_VIEWER_ORIGIN`), or bind the viewer to
loopback on purpose with `--viewer-host 127.0.0.1` when a proxy on the same host terminates TLS. No
origin is ever derived from an unspecified address. The start banner repeats this as soon as
`BLUEPENCIL_VIEWER_PORT` is set: a viewer port, and the origin it will demand.

**Two ports, two origins.** The hub keeps its port and its credential-gated API; the viewer gets a
port and an origin of its own, so a proxied page never shares an origin with the notes API. The
operator still starts from the hub: open `{base}/viewer/start` on the hub origin and the one-time
ticket moves the browser to the viewer origin. The viewer content paths (`/viewer`,
`/view`, `/viewer/assets/*`, `/viewer/bookmarklet.txt`) exist only on the viewer port — the
hub answers them with `404`, even with `--root`.

**Reverse proxy and TLS.** The image has no TLS. Terminate it at the proxy and pass the *public*
origin, so the launcher and the session cookie name the address a browser can actually open:

```yaml
# Traefik / Caddy / nginx in front of both ports, TLS terminated there:
command: ["--viewer", "--viewer-port", "8788",
          "--viewer-assets", "/viewer", "--viewer-allow", "*.example.com",
          "--viewer-origin", "https://view.example.com"]
```

The viewer session cookie is `HttpOnly` and belongs to the viewer origin. If the viewer answers on
the same hostname as the hub (only the port differs), the two share a cookie jar and the start
writes `viewer_cookie_shared_host` to `stderr`; prefer a dedicated viewer hostname so a session
never travels to the hub port. `--cors '*'` is rejected together with `--viewer`, and `--cors` must
not name the viewer origin. The `HEALTHCHECK` stays on the hub port — the viewer has no separate
probe.

**Which variables apply** (a flag wins over the environment):

| Variable | Meaning |
|---|---|
| `BLUEPENCIL_VIEWER` | turns the viewer on; strict boolean (`true`/`1`), `false`/`0` is off |
| `BLUEPENCIL_VIEWER_PORT` | **required** when the viewer is on; must not reuse the hub port on the same bind address |
| `BLUEPENCIL_VIEWER_HOST` | bind address of the second listener; default resolves to `--host` (`0.0.0.0` in this image) |
| `BLUEPENCIL_VIEWER_ORIGIN` | public origin, e.g. `https://view.example.com`; mandatory for a wildcard bind |
| `BLUEPENCIL_VIEWER_ASSETS` | directory with the built layer bundles — mount `./dist` read-only |
| `BLUEPENCIL_VIEWER_ALLOW` | comma-separated hosts the viewer may fetch (`app.example.com`, `*.example.com`) |
| `BLUEPENCIL_VIEWER_PUBLIC_URL` | deprecated alias for `BLUEPENCIL_VIEWER_ORIGIN` (one release period) |

`--viewer` also requires `--admin-secret` (`BLUEPENCIL_ADMIN_SECRET`), `--viewer-assets` and at
least one host in `--viewer-allow`. Without them the hub refuses to start rather than run a
half-configured viewer; the `viewer_origin_required` refusal above is the same contract, one step
earlier. `--viewer-ttl` (session lifetime, default 8 h, `60..604800`) is flag-only and has no
environment variable.

## Hub of Hubs

An aggregating hub reads several leaf hubs over one `/mcp` door; the leaves stay independent stores
of record. The runnable example is
[`examples/federation/docker-compose.yml`](../examples/federation/docker-compose.yml):

| Service | Role | Port |
|---|---|---|
| `hub-dev` | leaf hub, store of record for `dev` | `127.0.0.1:8787:8787` |
| `hub-staging` | leaf hub, store of record for `staging` | `127.0.0.1:8788:8787` |
| `hub-aggregator` | hub with `--registry --no-self`; only `/mcp` aggregates | `127.0.0.1:8790:8787` |

The browser talks to `hub-dev` and `hub-staging` directly, exactly as to a single hub. The
aggregator is for an agent: `/notes` on it stays local and, with `--no-self`, empty; only `/mcp`
fans out. It has no notes volume, because it is not a store of record. Do not expose it on a public
interface — this shape gives it no credential.

**The registry mount.** The aggregator mounts the registry read-only and passes it with `--registry`:

```yaml
volumes:
  - "./instances.json:/etc/bluepencil/instances.json:ro"
command: ["--store", "/tmp/aggregator.json",
          "--host", "0.0.0.0", "--port", "8787", "--base", "/api/v1/bluepencil",
          "--name", "hub-aggregator", "--app", "my-web-tool",
          "--registry", "/etc/bluepencil/instances.json",
          "--no-self", "--read-only", "--allow-insecure"]
environment:
  BP_DEV_TOKEN: "${BP_DEV_TOKEN:?BP_DEV_TOKEN is required (see .env.example)}"
  BP_STAGING_TOKEN: "${BP_STAGING_TOKEN:?BP_STAGING_TOKEN is required (see .env.example)}"
```

Every `base` in that file must include the API path, e.g.
`http://hub-dev:8787/api/v1/bluepencil`; a bare origin is not the API base and the start fails.
The file is a security boundary and is checked **before** it is read:

```sh
chmod 0600 instances.json
```

Any group/world bit is `invalid_registry` (exit 4). The file must also be owned by the
container's process user: the image runs as uid 1000 (`node`), so either `chown 1000:1000` the
file or set `user:` / `BLUEPENCIL_UID`/`BLUEPENCIL_GID` to the host uid/gid that owns it. A file
owned by another user with the default `user: 1000` is refused the same way.

**Health and ordering.** The image built from this repository defines a `HEALTHCHECK` against
`{base}/health`, which needs no credential since #109 (0.11.3); the federation example still pins
`0.10.3`, where `/health` is gated, so its compose healthchecks use `{base}/config` until the pin
moves. The aggregator uses `depends_on: service_healthy`, so it does not try to verify peers
before they answer. A peer that is merely unreachable at start does not take the aggregator down
(it starts degraded and reports `partial`); a registry, identity or nesting error is a start
refusal (exit 4) and `restart: on-failure:5` stops the loop after a few attempts.

**The four image variables.** In this shape the entrypoint still derives the hub; `BLUEPENCIL_STORE`
selects the leaf's file in its volume, `BLUEPENCIL_NAME` makes its `/config` entry readable,
`BLUEPENCIL_APP` is the identity a registry peer must match, and `BLUEPENCIL_ENVIRONMENT` is the one
environment that leaf is the store of record for. The aggregator overrides the default entrypoint
with the `bluepencil-hub` wrapper and supplies its own `--store`/`--host`/`--port`/`--base`; it needs
no credential *file*, because the registry resolves its `auth: { "env": … }` references from the
`BP_DEV_TOKEN`/`BP_STAGING_TOKEN` environment entries shown above.

**The federator is stdio-only.** It is never a Compose service: Compose cannot keep it alive without
an attached MCP client, and without stdin it exits at EOF. Start it per session with `-i` on the
same network:

```sh
docker run -i --rm --network bluepencil-federation \
  --user "$(id -u):$(id -g)" \
  --env-file .env \
  --no-healthcheck \
  -v ./instances.json:/etc/bluepencil/instances.json:ro \
  ghcr.io/popoboxxo/bluepencil:0.15.0 bluepencil-federator \
  --registry /etc/bluepencil/instances.json --read-only --allow-insecure
```

`--allow-insecure` is needed because the peers are plain `http` on a private Docker network; it
admits RFC1918/ULA/CGNAT addresses but never link-local or cloud-metadata targets. `--env-file .env`
supplies the registry credentials (`BP_DEV_TOKEN` and `BP_STAGING_TOKEN` — both instance entries
reference them), `--user` keeps the `0600` owner check satisfied when the host uid differs from the
image's `node` user, and `--no-healthcheck` disables the image's hub-only `/health` probe: a
federator has no HTTP endpoint and would otherwise report `unhealthy` forever.

**Both bins are in the image.** It ships `dist/server.js` and `dist/federator.js` behind the
`bluepencil-hub` and `bluepencil-federator` wrappers. The default entrypoint stays the hub: a first
positional argument that names one of those two wrappers dispatches to it (so
`docker run … bluepencil-federator …` works), and any other argument is passed to the hub as before.

## The honest limits

- **No TLS in the image.** A hub on your own network is comparable to the file it writes; anything
  beyond that belongs behind a reverse proxy (Traefik, Caddy, nginx) that terminates TLS. The
  credential is not a substitute for transport encryption on an untrusted path.
- **A bind mount ignores the image's ownership.** The image prepares `/data` for uid 1000 (`node`),
  and a *named* volume inherits that. A host bind mount does not, so it needs `chown 1000:1000` on the
  host first — otherwise the hub cannot write its store. A `--revoked-tokens /data/revoked.json` that does
  not exist yet is created at the first start of an empty volume. If `/data` already holds the store or
  `devices.json`, create it first (`echo '[]' > /data/revoked.json`); otherwise the hub does not start.
- **One writer per store file.** Two hubs on the same file is two truths fighting; run one container
  per store.
- **`latest` tracks the newest stable release.** Prerelease tags publish `<version>` and `hub` only.

## Updating

The **named volume is the hub**: keep `-v bluepencil-notes:/data`, or the notes *and* the generated
shared secret are gone and every client has to be re-paired.

```sh
docker compose pull && docker compose up -d     # root docker-compose.yml, published image
docker compose up -d --force-recreate           # only if you added a bind mount and its files changed
```

The shipped root `docker-compose.yml` mounts a named volume, not a bind mount, so a normal image
update needs no second command. If you bind-mount `server.js` itself, replacing the file and even
re-creating the container can leave the **old process** alive and healthy while reporting the old
`version` in `GET {base}/config`: the code is read at process start, and Compose does not always
restart a container for a bind-mount change. For that layout use
`docker restart <container>` and then read the version back. `--force-recreate` is only needed for
image/Compose changes. Compose also does not adopt a hand-started container: with `container_name`
set, `up` fails on the name conflict, so `docker rm -f bluepencil-hub` first (the volume survives). Accept the update only
when `GET {base}/config` reports the new `version`, `GET {base}/health` answers 200 (with the
credential when the hub needs one) and the notes are still listed.

## Which image tags exist

| Tag | Meaning |
|---|---|
| `:<version>` | Exactly the released version, e.g. `:0.5.0` |
| `:hub` | The same image under its role name |
| `:latest` | The newest stable release (never a prerelease) |

The image is built and started by CI on every change, so a broken Dockerfile fails the pull request
that caused it instead of the release. The `image` job starts each wrapper bin and checks its **own**
banner (`bluepencil-hub --version`, `bluepencil-federator --version`), so an image that ships only
the hub is caught before release. Provenance and an SBOM are attached by the release workflow
(`docker buildx imagetools inspect ghcr.io/popoboxxo/bluepencil:<version>`).
