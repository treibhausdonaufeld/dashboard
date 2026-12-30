# Treibhaus Dashboard

A personal start page for members of the Treibhaus Donaufeld: upcoming
appointments, birthdays, the latest decisions and protocols, open
Meldesystem issues, recent mail and open polls, plus a sidebar with the
community's tools. Everyone starts on a shared default dashboard maintained
by admins and can switch to a personal one, whose widgets they arrange per
screen size (mobile, tablet, desktop). It runs as a website, an installable app (PWA), and
inside Nextcloud through External Sites.

The full design is in [PLAN.md](PLAN.md). Operations are in
[docs/RUNBOOK.md](docs/RUNBOOK.md).

## Architecture in one paragraph

One container runs a SvelteKit app (adapter-node) that acts as a
backend-for-frontend. It logs users in with Authentik (OIDC, authorization
code + PKCE) and keeps an opaque, HttpOnly session cookie. The browser
never sees an upstream token: the server stores the Authentik tokens
encrypted (AES-256-GCM) in SQLite and exchanges them for short-lived,
audience-bound tokens for Nextcloud and the Meldesystem. The nextcloud-bot
dashboard API is read with a shared read-only service token, Matrix channels
with the token of a central account. Dashboards,
widgets and layouts live in SQLite (`/data`), with Drizzle migrations
applied at startup.

```
Browser ── /api/v1/* (session cookie + CSRF header) ──> SvelteKit BFF ──> Nextcloud (CalDAV/CardDAV/OCS)
                                                            │        ──> Meldesystem /api/v1/me/issues
                                                            │        ──> nextcloud-bot /api/v1/decisions|protocols
                                                            │        ──> Matrix homeserver /_matrix/client/v3
                                                            └── SQLite (/data/dashboard.db)
```

## Widgets

| Widget                 | Source                                                 | Auth to source                          |
| ---------------------- | ------------------------------------------------------ | --------------------------------------- |
| Kalender               | Nextcloud CalDAV                                       | exchanged user token                    |
| Geburtstage            | Nextcloud CardDAV                                      | exchanged user token                    |
| E-Mail (headers only)  | Nextcloud Mail OCS                                     | exchanged user token                    |
| Umfragen               | Nextcloud Polls                                        | exchanged user token                    |
| Meldungen              | Meldesystem `/api/v1/me/issues`                        | exchanged user token                    |
| Beschlüsse, Protokolle | nextcloud-bot `/api/v1/decisions`, `/api/v1/protocols` | `BOT_API_TOKEN`                         |
| Matrix-Kanal           | Matrix client-server API                               | `MATRIX_ACCESS_TOKEN` (central account) |

Each widget loads and fails on its own; a slow source never blocks the page.

## Shared and personal dashboard

The user menu (top right) switches between **Standard**, the dashboard
shared by everyone, and **Mein Dashboard**, the user's own. Members of
`OIDC_ADMIN_GROUPS` (default `admin`) also see "Standard bearbeiten"
there; their changes to widgets, settings and layout apply to everyone on the
next page load. For everybody else the server refuses changes to it.

- Widgets always load with the viewer's own account, so personal widgets
  (mail, issues, polls) show each member their own data.
- The big screen sets the order of the widgets: left to right, then down.
  Reordering there rearranges tablet and phone the same way. Changes made on
  a tablet or phone only apply to that screen size, until the order on the
  big screen changes again.
- The Matrix widget shows the newest message of a channel, by default
  `#wichtigstes:treibhausdonaufeld.at`. Add it several times for several
  channels; its title takes the channel's name and can be changed. Channels are
  read with one central account, never the member's own: **everyone can see
  every unencrypted channel that account has joined**. Without
  `MATRIX_ACCESS_TOKEN` the widget does not exist. Setup: runbook §14.
- The mail widget and the Webmail link only exist for members of
  `MAIL_WIDGET_GROUPS` (default `Mail`, comma-separated, empty = everyone).
- Calendars and address books an admin selects are matched to each member's
  view of the same Nextcloud share. Members without access see a note.
  Mail accounts and folders cannot be preselected.
- A personal dashboard starts as a copy of the shared one at the moment of
  switching, until its owner changes it.

## Development

Requirements: Node 22.17+, pnpm 10 (`corepack enable`).

```bash
pnpm install
```

```bash
cp .env.example .env
```

Without Authentik, set `DEV_AUTH=true` in `.env` and open
`http://localhost:5173/auth/dev-login`. Dev login is refused whenever
`NODE_ENV=production`.

```bash
pnpm dev
```

Optional fake nextcloud-bot and Matrix homeserver for local data (port 3999, token `test-token`):

```bash
node tests/e2e/mock-upstreams.mjs
```

### Checks

```bash
pnpm check && pnpm lint && pnpm test
```

```bash
pnpm build && pnpm bundle:check
```

End-to-end tests build on `pnpm build` and start the server with dev login
and the fake bot:

```bash
pnpm test:e2e
```

### Database migrations

The schema is in `src/lib/server/db/schema.ts`. After changing it:

```bash
pnpm db:generate
```

Commit the generated SQL in `drizzle/`. Migrations run automatically on
startup, before the server accepts requests.

## Configuration

All settings are environment variables, documented in
[.env.example](.env.example). In production `PUBLIC_ORIGIN` must be https and
`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and
`SESSION_ENCRYPTION_KEY` are required; the container refuses to start
without them. The tool sidebar is configured in
[config/tools.json](config/tools.json).

## Deployment

Build the image from the `Dockerfile` (CI publishes
`ghcr.io/treibhausdonaufeld/dashboard`). It runs as the non-root `node`
user, stores data in `/data` and exposes port 3000 with
`/health/live` and `/health/ready`. See
[deploy/compose.prod.example.yml](deploy/compose.prod.example.yml) and the
runbook.

## Related repositories

- [nextcloud-bot](https://github.com/treibhausdonaufeld/nextcloud-bot): decisions/protocols API (`DASHBOARD_API_TOKEN`).
- [meldesystem](https://github.com/treibhausdonaufeld/meldesystem): `/api/v1/me/issues` with Authentik bearer tokens.
