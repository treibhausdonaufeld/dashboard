# Treibhaus Dashboard — Operations Runbook

This covers everything an operator needs to set up, run, upgrade and debug
the dashboard. Secrets are referred to by **name only**; real values live
in the deployment's secret store, never in git, tickets or chat.

Contents:

0. [Phase 0 checklist (before first rollout)](#0-phase-0-checklist)
1. [Authentik providers and token exchange](#1-authentik)
2. [Nextcloud: user_oidc, Mail, Polls](#2-nextcloud)
3. [nextcloud-bot service token](#3-nextcloud-bot-service-token)
4. [Meldesystem API](#4-meldesystem-api)
5. [Secret rotation](#5-secret-rotation)
6. [Database migrations](#6-database-migrations)
7. [Backup and restore](#7-backup-and-restore)
8. [Upgrade and rollback](#8-upgrade-and-rollback)
9. [Diagnosing widget errors](#9-diagnosing-widget-errors)
10. [Checking token issuer/audience safely](#10-checking-tokens-safely)
11. [Removed users and group changes](#11-removed-users-and-group-changes)
12. [Upstream API version changes](#12-upstream-api-changes)
13. [Nextcloud External Sites embedding](#13-nextcloud-embedding)
14. [Matrix channels](#14-matrix-channels)

---

## 0. Phase 0 checklist

These checks need the live servers and could not be done while writing the
code. Do them on staging with a **non-admin test user** before enabling
the dashboard for members. Record the outcome (versions, chosen modes) in
the deployment notes.

- [ ] Note the running Authentik version and Nextcloud version.
- [ ] Nextcloud `user_oidc` is installed, the Authentik provider is configured, and **bearer token validation** is enabled for it (see §2). Log in to Nextcloud with the test user through Authentik and confirm the Nextcloud user ID that gets used is the same one the user already had (no duplicate account).
- [ ] Decide `TOKEN_EXCHANGE_MODE` (§1.3) and confirm a token exchanged for the Nextcloud audience is accepted by `curl -H "Authorization: Bearer …" https://wir.treibhausdonaufeld.at/ocs/v2.php/cloud/user?format=json -H "OCS-APIRequest: true"` and returns the test user.
- [ ] Mail app: `GET /ocs/v2.php/apps/mail/account/list` (and mailbox/message list routes) answer with the exchanged token. If they 404, the Mail app is too old: the widget shows "nicht unterstützt" until Mail is updated.
- [ ] Polls app: `GET /ocs/v2.php/apps/polls/api/v1.0/polls` (newer Polls) or `GET /index.php/apps/polls/api/v1.0/polls` (older; used as fallback) returns per-user vote information (`currentUserStatus`). If not, the widget shows "nicht unterstützt".
- [ ] Meldesystem: the Authentik `preferred_username` of the test user matches `persons.authentik` (or the person id) in the Meldesystem; `GET /api/v1/me/issues` with an exchanged token returns that person's issues.
- [ ] nextcloud-bot: `DASHBOARD_API_TOKEN` is set and `GET /api/v1/decisions` with that bearer token works from the dashboard container network. Confirm that showing all decisions/protocols to every dashboard user matches the visibility of the log site (the bot API is not per-user).
- [ ] Embedding: add the dashboard as a Nextcloud External Site and test first login in Firefox, Chrome and Safari (§13).
- [ ] Compare the dashboard look with the live website (fonts, logo, colours) and adjust `src/lib/styles/tokens.css` if needed; `pnpm test` checks contrast.

Gate: the dashboard reads the test user's own calendar through token
exchange **with audience checks enabled**, and the bot/Melde widgets show
data.

## 1. Authentik

### 1.1 Dashboard provider

Create an **OAuth2/OpenID provider** + application:

| Setting                | Value                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Client type            | Confidential                                                                                                          |
| Client ID / secret     | → `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET`                                                                             |
| Redirect URI (strict)  | `https://dashboard.treibhausdonaufeld.at/auth/callback`                                                               |
| Post-logout redirect   | `https://dashboard.treibhausdonaufeld.at/auth/logged-out`                                                             |
| Scopes                 | `openid`, `profile`, `email`, `offline_access`, plus a mapping that emits `groups`                                    |
| Signing key            | an RS256/ES256 key (tokens must be JWTs)                                                                              |
| Subject mode           | stable per user (hashed user ID or user UUID); **do not change later**, dashboard users are keyed by issuer + subject |
| Access token validity  | short (e.g. 10 minutes)                                                                                               |
| Refresh token validity | ≥ `SESSION_ABSOLUTE_HOURS`                                                                                            |

`OIDC_ISSUER` is the provider's issuer URL, e.g.
`https://auth.treibhausdonaufeld.at/application/o/dashboard/`.

Bind a policy to the application so only members can use it. Optionally
also set `OIDC_REQUIRED_GROUPS`; the app then checks the `groups` claim
too (defence in depth).

### 1.2 Downstream providers

Nextcloud (`user_oidc`) and the Meldesystem each have their own Authentik
provider. Their client IDs are the token-exchange **targets**:
`NEXTCLOUD_TOKEN_TARGET` and `MELDESYSTEM_TOKEN_TARGET`. Tokens minted for
them carry that client ID as audience, so neither service needs to accept
the dashboard's own audience.

### 1.3 Token exchange mode

The dashboard supports two ways to obtain a downstream token for the
logged-in user. Configure **one** in Authentik and set
`TOKEN_EXCHANGE_MODE` accordingly.

- **`federated-jwt`** (Authentik "federated OIDC providers"): in the
  Nextcloud provider (and the Meldesystem provider), add the dashboard
  provider under _Federated OIDC providers_. The dashboard then calls the
  token endpoint with `grant_type=client_credentials`,
  `client_id=<target client id>` and its own user access token as
  `client_assertion` (JWT bearer). Authentik issues a token for the same
  user with the target's audience.
- **`rfc8693`**: if the Authentik version supports the OAuth 2.0 Token
  Exchange grant, the dashboard calls
  `grant_type=urn:ietf:params:oauth:grant-type:token-exchange` with
  `audience=<target client id>`, authenticated as the dashboard client.

Trust only the dashboard provider, only on the two target providers.
Never disable audience validation in Nextcloud or the Meldesystem to make
things work.

Exchanged tokens stay in server memory only (never in SQLite, never in
the browser) and are re-minted when they expire.

## 2. Nextcloud

- `user_oidc` with the Authentik provider for Nextcloud. Enable bearer
  token validation for that provider (in recent versions:
  `occ user_oidc:provider <name> --check-bearer=1`, and, if user IDs are
  taken from a claim, set the same unique-UID mapping used for normal
  logins). Do **not** enable automatic provisioning of new users from
  bearer tokens unless that is already the policy for normal logins.
- The dashboard uses only: CalDAV/CardDAV under `/remote.php/dav`, the
  Mail OCS API (envelopes only — subjects, senders, dates; never bodies),
  and the Polls API. It never uses Nextcloud admin credentials.
- In _Settings → Security → Devices & sessions_ each member sees the
  dashboard as one entry, "Treibhaus Dashboard". Nextcloud creates an entry
  for every bearer login, so the dashboard keeps one Nextcloud session per
  user (in memory) and reuses it. A dashboard restart starts a new entry;
  Nextcloud removes the unused one after `remember_login_cookie_lifetime`
  (15 days by default). Revoking the entry is harmless: the next refresh
  logs in again.
- Keep Mail and Polls updated; their API versions are what Phase 0 recorded.

## 3. nextcloud-bot service token

The bot exposes `/api/v1/decisions` and `/api/v1/protocols` (and
`/api/v1/groups`) for the dashboard. Set the same random value as
`DASHBOARD_API_TOKEN` in the bot and `BOT_API_TOKEN` in the dashboard
(`openssl rand -base64 32`).

Rotation:

1. Generate a new value.
2. Update the bot's `DASHBOARD_API_TOKEN` and redeploy the bot.
3. Update the dashboard's `BOT_API_TOKEN` and redeploy.

Between steps 2 and 3 the two bot widgets show "Zugriff verweigert";
nothing else is affected. Data is cached for 5 minutes, so the gap is
usually invisible.

## 4. Meldesystem API

The Meldesystem validates the exchanged token itself (`API_ISSUER`,
`API_AUDIENCE` = the Meldesystem client ID, JWKS from Authentik) and maps
`preferred_username` to `persons.authentik`. Unknown or inactive persons
get 403; the widget then shows "Zugriff verweigert". Fix the mapping in
the Meldesystem admin, not in the dashboard.

## 5. Secret rotation

| Secret                   | Effect of rotation                                                     | Steps                                                                                    |
| ------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `OIDC_CLIENT_SECRET`     | none for users                                                         | Create new secret in Authentik → update env → redeploy                                   |
| `SESSION_ENCRYPTION_KEY` | **all users are logged out** (stored refresh tokens become unreadable) | Generate with `openssl rand -base64 32`, update env, redeploy. Users simply log in again |
| `BOT_API_TOKEN`          | see §3                                                                 |                                                                                          |
| `MATRIX_ACCESS_TOKEN`    | see §14                                                                |                                                                                          |
| `METRICS_TOKEN`          | scraper must be updated                                                |                                                                                          |

Store `SESSION_ENCRYPTION_KEY` in the secret store and back it up
separately from the database backups.

## 6. Database migrations

- Migrations live in `drizzle/` and run automatically at startup, in a
  transaction, before the server listens. A failed migration stops the
  container (it never serves with a half-migrated schema).
- **Always take a backup (§7) before deploying a release with a new
  migration.**
- `/health/ready` reports `database: true` only after migrations succeeded.
- Run exactly one replica: SQLite is single-writer.

## 7. Backup and restore

Data: `/data/dashboard.db` (+ `-wal`/`-shm` while running), on the host at
`/mnt/thd-data/dashboard`. Do not copy the files of a running database;
use the online backup script, which uses SQLite's backup API and verifies
the copy:

```bash
docker exec dashboard node scripts/backup.mjs /data/backups/dashboard-$(date +%F).db
```

Then ship `/mnt/thd-data/dashboard/backups/` with the regular host backup
and prune old copies.

Restore:

1. Stop the container.
2. Move the current `dashboard.db*` files aside.
3. Copy the backup to `/mnt/thd-data/dashboard/dashboard.db` (owned by uid 1000, the `node` user).
4. Start the container and check `/health/ready`.

Restoring with a different `SESSION_ENCRYPTION_KEY` works, but everyone
has to log in again. Test a restore on a fresh volume once before relying
on backups.

## 8. Upgrade and rollback

Upgrade:

1. Backup (§7).
2. Pull the new image tag and recreate the container.
3. Watch logs for `startup` and check `/health/ready`, then open the dashboard.

Rollback:

- Without schema changes in between: redeploy the previous image tag.
- With a new migration: stop, restore the pre-upgrade backup (§7), then
  start the previous image. Older images do not understand newer schemas.

Prefer pinned image tags (commit SHA) over `latest` when Watchtower is used.

## 9. Diagnosing widget errors

Every request has an `x-request-id` (also shown in the widget as
"Referenz"). Logs are JSON lines on stdout:

```bash
docker logs dashboard 2>&1 | grep '<request id>'
```

`widget.fetch` entries contain `source`, `type`, `errorCode`,
`upstreamStatus` and `ms`, never tokens or content.

| errorCode                          | Meaning                                                   | Typical fix                                                      |
| ---------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------- |
| `UPSTREAM_UNAUTHORIZED`            | source rejected the token                                 | token exchange/audience/user mapping (§1, §2, §4)                |
| `UPSTREAM_UNSUPPORTED`             | route missing or response shape unknown                   | upstream app version (§12)                                       |
| `UPSTREAM_TIMEOUT` / `UNAVAILABLE` | source slow or down                                       | check that service; dashboard serves cached data marked as stale |
| `UPSTREAM_INVALID_RESPONSE`        | response failed schema validation                         | upstream contract changed (§12)                                  |
| `NOT_CONFIGURED`                   | missing env (e.g. token target) or broken widget settings | env vars / reconfigure widget                                    |
| `SERVICE_ACCOUNT_REJECTED`         | Matrix rejected the central account's token               | issue a new token (§14)                                          |
| `ROOM_NOT_JOINED`                  | the central account is not in the channel                 | join it (§14) or choose another channel                          |
| `ROOM_ENCRYPTED`                   | the channel is end-to-end encrypted                       | choose an unencrypted channel (§14)                              |

`oidc.*` log entries cover login problems (`oidc.callback_failed`,
`oidc.group_denied`, `oidc.discovery_failed`). With `METRICS_TOKEN` set,
`/metrics` exposes request and per-source widget counters.

## 10. Checking tokens safely

Never paste a full token anywhere. To check issuer/audience of a token you
obtained during debugging, decode only the payload locally:

```bash
cut -d. -f2 <<<"$TOKEN" | tr '_-' '/+' | base64 -d 2>/dev/null | jq '{iss, aud, sub, exp, azp}'
```

Unset the variable afterwards. Expect `aud` = the target client ID for
exchanged tokens and = `OIDC_CLIENT_ID` for the dashboard's own token.

## 11. Removed users and group changes

- Deactivating a user in Authentik stops new logins immediately. An
  existing dashboard session survives until its next token refresh
  (minutes, the access-token lifetime), then ends.
- Group changes take effect at the next login (the `groups` claim is read
  at login). Tool visibility is recomputed from those groups on every page
  load, and so is the right to edit the shared default dashboard
  (`OIDC_ADMIN_GROUPS`) and the mail widget (`MAIL_WIDGET_GROUPS`). To force it, delete the user's sessions:
  `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = '…');`
  (use the `sqlite3` CLI against a stopped copy or via a short maintenance window).
- To erase a user's dashboard data: delete the row in `users`; dashboards,
  widgets, layouts, preferences and sessions cascade. Never delete the row
  with id `shared-dashboard`: it owns the default dashboard everyone sees.

## 12. Upstream API changes

- Widgets validate every upstream response. An incompatible change shows
  "nicht unterstützt"/"unerwartete Antwort" in that widget only; the rest
  keeps working.
- Contract tests in `tests/contract/` describe the expected shapes. When a
  source changes, update the adapter in `src/lib/server/integrations/` and
  its test together.
- The bot and Meldesystem APIs are versioned (`/api/v1`, `version: 1`).
  Breaking changes there need a new version path and a dashboard release.

## 13. Nextcloud embedding

1. In Nextcloud, install **External sites** and add
   `https://dashboard.treibhausdonaufeld.at/?embed=nextcloud`.
2. `EMBED_ALLOWED_ANCESTORS` must contain the Nextcloud origin
   (`https://wir.treibhausdonaufeld.at`); the dashboard sends
   `Content-Security-Policy: frame-ancestors 'self' <ancestors>`.
3. Authentik refuses to be framed, so the first login inside the iframe
   shows "Anmeldung erforderlich" with a button that opens the login in a
   new window. After logging in that window closes and the iframe reloads
   (it polls `/auth/status`). Cookies are `SameSite=Lax`; dashboard and
   Nextcloud are same-site subdomains, so the session cookie is sent in the
   iframe.

Troubleshooting:

- Blank iframe → check the browser console for a `frame-ancestors` error and `EMBED_ALLOWED_ANCESTORS`.
- Login loop in Safari → third-party/partitioned storage: use "Dashboard in neuem Tab öffnen" and report the browser version.
- The service worker is not registered inside the iframe by design.

## 14. Matrix channels

The "Matrix-Kanal" widget reads channels with one central Matrix account.

> Every dashboard user can see every named, unencrypted channel this account
> has joined. Only let it join channels that all members may read.

Setup:

1. Create a dedicated Matrix account, e.g. `dashboard`. Do not use a person's
   account and do not make it a server admin.
2. Issue an access token for it. With Matrix Authentication Service:
   `mas-cli manage issue-compatibility-token dashboard`.
3. Let the account join `#wichtigstes:treibhausdonaufeld.at` and any other
   channel to offer. The dashboard never joins channels itself and does not
   accept invitations.
4. Set `MATRIX_ACCESS_TOKEN` and, if they differ from the defaults,
   `MATRIX_HOMESERVER_URL` (client API) and `MATRIX_PUBLIC_URL` (Element, for
   links). Redeploy.

The shared dashboard gets the widget once, at the bottom, on the first start
with this version; it stays hidden until the token is set. Admins can move or
remove it. Personal dashboards that were already changed are left alone; their
owners add it themselves.

Notes:

- End-to-end encrypted channels cannot be shown, and encryption cannot be
  turned off again for a channel.
- With the history visibility "members only (since they joined)", the widget
  only shows messages sent after the account joined.
- The channel list is cached for 10 minutes. Restart the dashboard to see a
  newly joined channel, or to stop offering one that was left, right away.
- Thread replies and deleted messages are not shown; edited messages show
  their latest text.

Rotation: issue a new token, update `MATRIX_ACCESS_TOKEN`, redeploy, then end
the old session of the account.
