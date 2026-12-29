# Treibhaus Dashboard — Detailed Architecture and Implementation Plan

- **Status:** Approved direction; ready for implementation planning
- **Date:** 2026-12-17
- **Project directory:** `dashboard/`
- **Working title:** Treibhaus Dashboard
- **Proposed public URL:** `https://dashboard.treibhausdonaufeld.at`
- **Primary users:** Members and role-based groups of Treibhaus Donaufeld
- **Implementation constraint:** The dashboard itself must run in one Docker container, with embedded SQLite and no required sidecars

This document is the implementation baseline. It describes the architecture, user experience, upstream changes, data model, security controls, deployment, testing, and delivery sequence. It does not represent completed implementation work.

---

## 1. Goals

The dashboard should be a fast, personal starting page for the digital tools and information used at Treibhaus Donaufeld.

It must:

1. Require automatic OIDC authentication through Authentik before any private dashboard page or API can be accessed.
2. Present a curated navigation containing the important deployed member, organizational, public, and administrative tools.
3. Provide a responsive widget grid in which users can add, remove, move, resize, and configure widgets.
4. Persist every user's dashboard configuration in SQLite and restore it across devices, browser sessions, container updates, and host restarts.
5. Display independent, configurable widgets for:
   - Upcoming Nextcloud calendar events.
   - Upcoming birthdays.
   - Recent decisions from `nextcloud-bot`.
   - Newest protocols from `nextcloud-bot`.
   - The current user's open Meldesystem issues.
   - The current user's latest Nextcloud Mail messages.
   - Recent unanswered Nextcloud polls.
6. Remain usable when one or more upstream services are slow or unavailable.
7. Be installable as a Progressive Web App (PWA).
8. Work both standalone and embedded as a full page in Nextcloud through External Sites.
9. Use the current Treibhaus website typography and brand elements while introducing a distinct, fresh dashboard palette.
10. Build and deploy as one non-root application container with versioned SQLite migrations.

## 2. Non-goals for the initial release

The following are intentionally outside the initial scope:

- Replacing Nextcloud, Meldesystem, `nextcloud-bot`, or any linked application.
- Proxying complete third-party applications through the dashboard.
- Embedding every sidebar tool in an iframe.
- Building a native panel for Nextcloud's own Dashboard app.
- Storing email bodies, complete calendars, contacts, protocols, or issue descriptions in the dashboard database.
- Providing real-time collaboration or WebSocket-based widget updates.
- Adding a separate PostgreSQL, Redis, queue, search, or worker service.
- Allowing arbitrary user-supplied integration URLs or arbitrary HTML/JavaScript widgets.
- Multiple named dashboards per user in the first UI release. The database design will permit them later.
- Editing upstream records. The initial integrations are read-only and link back to the source application.

---

## 3. Working decisions and assumptions

These were part of the approved proposal and are the default implementation decisions:

| Topic | Working decision |
|---|---|
| Public hostname | `dashboard.treibhausdonaufeld.at` |
| Birthday source | Nextcloud Contacts, using CardDAV `BDAY` values |
| Survey source | Nextcloud **Polls**, not Forms |
| “My issues” default | Existing Meldesystem **Meine Meldungen** visibility semantics |
| Nextcloud embedding | Full-page embedding through Nextcloud External Sites |
| Default locale | German (`de-AT`), with localization-ready message catalogs |
| Default timezone | `Europe/Vienna`, configurable per user |
| Theme | Light/dark/system, persisted per user |
| Dashboard count | One shared default dashboard maintained by admins plus one personal dashboard per user; users switch between them |
| Upstream access | Server-side BFF calls only; no upstream tokens in the browser |
| Private offline data | Not cached by the service worker |
| Bot machine authentication | Dedicated read-only service credential |
| Nextcloud/Melde user authentication | Authentik token exchange, preserving the current user |

If surveys are later determined to mean Nextcloud Forms, a separate Forms adapter will be specified before that widget is implemented.

---

## 4. Existing landscape and verified source findings

### 4.1 Configured versions

The local IaC configuration currently specifies:

- **Authentik:** `2026.11.0` in `iac/services/authentik/.env`.
- **Nextcloud:** `nextcloud:35.0.3-fpm` in `iac/services/nextcloud/docker-compose.yml`.

These are configured image tags, not proof of the running container versions. Runtime versions must be checked during Phase 0.

Authentik 2026.11 includes the token-exchange functionality required by the proposed design. Nextcloud 35 supports OIDC bearer validation through `user_oidc`, but the effective Nextcloud OIDC configuration is stored persistently on the server and is not present in this services tree.

### 4.2 `nextcloud-bot` API reality

The current `main` branch exposes these JSON endpoints:

- `GET /api/v1/groups`
- `GET /api/v1/members`
- `GET /api/v1/rooms`

Relevant source files:

- `nextcloud-bot/app/controllers/api.py`
- `nextcloud-bot/app/services/external_api.py`
- `nextcloud-bot/app/main.py`
- `nextcloud-bot/tests/test_external_api.py`

There are currently **no JSON endpoints for decisions or protocols**. Existing `/logbook` and `/protocols` routes return HTML. The dashboard must not scrape those pages.

The bot mirrors Nextcloud data periodically. Its worker commonly runs on a 30-minute interval, configurable through `BotConfig.sleep_minutes`. Consequently, dashboard refreshes do not necessarily mean fresh Nextcloud data and the UI must communicate source freshness where available.

### 4.3 Meldesystem API reality

Meldesystem currently has:

- OIDC browser login/session handling.
- Internal store functions such as `meldungen_von()` and `meldungen_im_bereich()`.
- HTML pages for current-user issues.
- A public health endpoint and an inbound-email endpoint.

It has **no supported JSON endpoint listing the current user's issues**, and its existing API authentication does not validate user bearer tokens.

Relevant source files:

- `meldesystem/meldesystem/main.py`
- `meldesystem/meldesystem/auth.py`
- `meldesystem/meldesystem/store.py`
- `meldesystem/meldesystem/ui/mieter.py`
- `meldesystem/tests/test_store.py`

A small authenticated read-only API must be added. Direct access to Meldesystem's SQLite database from the dashboard is prohibited.

### 4.4 Nextcloud integration reality

Current Nextcloud supports OIDC bearer authentication for API requests through `user_oidc`.

Current Nextcloud Mail source provides read-only OCS routes for:

- Listing the current user's accounts.
- Listing mailboxes for an account.
- Listing the newest messages in a mailbox.

The installed Mail app version and availability of those routes must be verified on the actual server. If they are absent, the preferred solution is to update the Mail app. Private browser-only/CSRF-gated routes must not become an undocumented production dependency without an explicit review.

Nextcloud Polls provides a versioned OCS API. Calendar and contact data are available through CalDAV and CardDAV.

### 4.5 Design source of truth

Use:

- `website/DESIGN.md`
- `website/src/styles/tokens.css`
- `website/src/styles/global.css`
- `website/design/logo/`
- `website/src/components/Logo.astro` as a rendering reference

Do not use the old `iac/services/website/homepage-neu.html` as the current design reference. Its Atkinson Hyperlegible/Bricolage Grotesque draft styling is historical.

There is some source/deployed CSS drift. The checked-in design tokens are the baseline, but the live site should be compared during implementation before exact values are copied.

---

## 5. Architecture overview

### 5.1 Architectural style

Use a **modular SvelteKit monolith with a backend-for-frontend**:

```text
┌────────────────────────────────────────────────────┐
│ Browser: standalone, installed PWA, or NC iframe  │
│ - Session cookie only                              │
│ - Dashboard HTML/CSS/JS                            │
│ - No upstream access tokens                        │
└────────────────────────┬───────────────────────────┘
                         │ same-origin HTTPS
                         ▼
┌────────────────────────────────────────────────────┐
│ One Docker container: SvelteKit + Node.js         │
│                                                    │
│ UI routes and server rendering                     │
│ Authentication hooks and OIDC callbacks            │
│ Dashboard/widget REST endpoints                    │
│ Widget registry and configuration validation       │
│ Upstream integration adapters                      │
│ Bounded in-memory caches                           │
│ SQLite repositories and migrations                 │
└───────┬──────────────┬───────────────┬─────────────┘
        │              │               │
        ▼              ▼               ▼
    Authentik       Nextcloud       Bot / Melde
    login, refresh  DAV/OCS APIs    read-only APIs
    token exchange  user bearer     user/service auth

                         │
                         ▼
              /data/dashboard.db (mounted volume)
```

### 5.2 Core architectural rules

1. The browser talks only to the dashboard origin for widget data.
2. The dashboard server validates the current session and widget ownership on every private request.
3. Upstream credentials and access tokens never reach browser JavaScript, local storage, service-worker caches, or logs.
4. Each upstream integration is isolated behind an adapter with a normalized response schema.
5. A failing widget never prevents the shell or other widgets from rendering.
6. No dashboard runtime code reads another service's SQLite files.
7. No dashboard runtime code scrapes HTML when a structured API can be added.
8. No upstream CORS changes are required for the BFF design.
9. Public links in the sidebar are ordinary links, not authenticated proxy routes.
10. The app remains a single process/single replica in the initial deployment.

### 5.3 Why SvelteKit instead of a separate SPA and API

SvelteKit provides server rendering, server hooks, API routes, static asset generation, and a production Node adapter in one framework. This reduces operational complexity and avoids maintaining two applications and a second HTTP API framework.

The initial SSR response only needs the authenticated user, preferences, tool catalog, dashboard metadata, and widget/layout definitions. It must not wait for upstream widget content.

---

## 6. Technology stack

All dependencies will be pinned through the lockfile. Current stable versions are selected at scaffold time rather than hard-coded in this plan.

| Area | Choice | Notes |
|---|---|---|
| Language | TypeScript, strict mode | Shared server/client types |
| Application | SvelteKit + Svelte | SSR shell and interactive widget UI |
| Runtime | Pinned Node LTS | Production through `adapter-node` |
| Package manager | pnpm, pinned through Corepack | Reproducible lockfile and CI caching |
| Grid | GridStack | Local Svelte lifecycle wrapper; no official wrapper assumed |
| Database driver | `better-sqlite3` | Synchronous, local, low-overhead SQLite access |
| ORM/migrations | Drizzle ORM + Drizzle Kit | Typed schema and committed SQL migrations |
| OIDC | `openid-client` | Discovery, authorization code, PKCE, refresh, token exchange |
| Validation | Zod | Widget config, API payloads, environment parsing |
| Styling | Tailwind CSS + CSS variables | No runtime CSS framework |
| Accessible primitives | Bits UI | Dialogs, menus, drawers, switches |
| Icons | `lucide-svelte` plus existing logo assets | Tree-shaken icon imports |
| DAV | `tsdav` | CalDAV/CardDAV discovery and retrieval |
| Calendar parsing | Standards-based ICS parser with recurrence support | Must handle EXDATE, overrides, all-day events, timezones |
| HTTP | Native `fetch` in server adapters | Abort signals and explicit timeouts |
| Unit testing | Vitest | Repositories, adapters, schemas, utilities |
| Browser testing | Playwright | Desktop/mobile, editing, PWA, embed behavior |
| Accessibility | axe plus manual keyboard/contrast checks | Automated and human verification |
| PWA | Static manifest + explicit SvelteKit service worker | Deliberately excludes private API caching |
| Container | Multi-stage Debian slim Node image | Non-root runtime and native SQLite compatibility |

No Redux, Next.js, Express/Fastify, Redis, or standalone authentication proxy is required inside the dashboard architecture.

---

## 7. User experience and visual design

### 7.1 Brand translation

Retain the current website's:

- **Kumbh Sans Variable**, self-hosted as WOFF2.
- Paper background and white surfaces.
- Dark ink and secondary muted text.
- Thin dividers and restrained shadows.
- Twelve-pixel card radii.
- Strong focus indicators and reduced-motion support.
- Green and light logo variants without recoloring.
- Event-list treatments with clear date typography.

Avoid in the dense operational UI:

- Oversized marketing headlines.
- Tilted photographs.
- Large decorative photo cards.
- Large purple areas.

### 7.2 Proposed dashboard palette

These are candidate tokens, not final unverified color commitments:

| Role | Light candidate | Dark candidate | Purpose |
|---|---|---|---|
| Page | Existing paper `#FAF8F3` | Deep neutral green-black | Main background |
| Surface | `#FFFFFF` | Dark desaturated green-gray | Widgets and panels |
| Secondary surface | Pale eucalyptus `#E4F0EC` | Dark lagoon | Selected/navigation surfaces |
| Primary | Deep lagoon `#245F63` | Light aqua | Primary actions and active states |
| Primary hover | Darker lagoon | Lighter aqua | Hover/pressed states |
| Accent | Warm apricot `#D98B5F` | Muted light apricot | Unread/due-soon/highlight details |
| Brand/link | Existing Treibhaus green | Existing light green | Logo and selected brand accents |
| Text | Existing ink `#1E1C19` | Existing light ink | Primary content |

Implementation requirements:

- Verify all final foreground/background combinations for WCAG AA.
- Do not use apricot for small white text unless contrast passes.
- Keep widget surfaces mostly neutral; do not assign every widget a saturated color.
- Use a dark lagoon desktop sidebar if contrast and visual review confirm the direction.
- Store final values in one token file and reference semantic variables everywhere else.

### 7.3 Desktop shell

The desktop layout contains:

1. Expanded left sidebar, approximately 264 px wide.
2. Optional user-controlled icon-only collapsed mode.
3. Sticky top bar with:
   - Current dashboard title.
   - Global refresh action.
   - Edit-layout toggle.
   - Theme control.
   - User display name/avatar and logout menu.
4. Scrollable main content with a maximum readable width and a 12-column grid.
5. Sidebar sections for member tools, organization, information, and administration.
6. Optional tool filter when the catalog becomes long.

Desktop sidebar collapsed preference is persisted in SQLite. No upstream health request is made merely to render sidebar entries.

### 7.4 Mobile and tablet shell

- Mobile navigation is closed by default.
- A hamburger button opens an accessible drawer with focus trapping, Escape handling, and an overlay.
- Drawer state is ephemeral UI state, not a persisted preference.
- Tablet uses an intermediate grid column count.
- Mobile uses one column while retaining custom ordering and widget-specific height behavior.
- Touch targets are at least 44 px where practical.
- Drag handles are explicit so normal widget scrolling does not start a drag.
- Edit operations remain usable without hover.

### 7.5 Edit-layout mode

View mode is the fast default. Edit mode adds:

- Add-widget button/gallery.
- Drag handles and resize handles.
- Widget configuration menu.
- Duplicate and remove actions.
- Keyboard-accessible move/reorder controls.
- Reset-layout action with confirmation.
- Clear saved/saving/error state.

Removing a widget shows an undo notification. The undo snapshot includes configuration and layouts for all breakpoints.

### 7.6 Widget states

Every widget supports these explicit states:

- `loading`: skeleton matching the final content shape.
- `ready`: current data.
- `empty`: useful explanation and source link, not an error.
- `stale`: previous data plus last-updated indicator while refreshing.
- `not_configured`: configuration action.
- `unauthorized`: upstream reauthorization/reconnect guidance.
- `unavailable`: concise source-specific failure with retry.
- `unsupported`: installed upstream app/version lacks the required API.

Errors never include upstream URLs containing credentials, raw response bodies, access tokens, or private upstream payload content in logs.

### 7.7 Accessibility and localization

- Semantic landmarks and heading hierarchy.
- Skip link to main content.
- Keyboard-operable navigation, menus, dialogs, and widget editing.
- Focus restoration after closing dialogs/drawers.
- Visible focus rings using existing design-system patterns.
- Reduced-motion handling for dragging transitions, skeletons, and drawers.
- Screen-reader announcements for layout save results and widget refresh failures.
- Default `de-AT` formatting and `Europe/Vienna` timezone.
- Localized relative dates plus an exact accessible timestamp.
- User-configurable locale/timezone where practical.

---

## 8. Sidebar tool catalog

The catalog is curated and version-controlled. It is synchronized into a `tools` table at startup, while visibility/order preferences remain user-specific in SQLite.

Each catalog entry defines:

```text
slug
name
url
category
icon
description (optional)
required_authentik_group (optional)
default_visible
default_sort_order
open_in_new_tab = true
```

### 8.1 Recommended member defaults

| Tool | URL | Notes |
|---|---|---|
| Nextcloud / Wir | `https://wir.treibhausdonaufeld.at` | Files and groupware |
| Chat — Element | `https://matrix.treibhausdonaufeld.at` | Matrix SSO through MAS/Authentik |
| Fotos — Immich | `https://pics.treibhausdonaufeld.at` | Direct Authentik OIDC |
| Sharebubble | `https://share.treibhausdonaufeld.at` | OIDC-only member app |
| Meldesystem | `https://melde.treibhausdonaufeld.at` | Direct Authentik OIDC |
| Webmail | `https://webmail.treibhausdonaufeld.at` | Alternative/full mail interface |
| Foodsoft | `https://foodsoft.treibhausdonaufeld.at` | Uses OIDC groups |

FluffyChat (`https://fluffy.treibhausdonaufeld.at`) is available as an optional alternative to Element but should not be a duplicate default entry.

### 8.2 Organization and role-dependent entries

| Tool | URL | Visibility guidance |
|---|---|---|
| Log / Organisation | `https://log.treibhausdonaufeld.at` | Users permitted to access decisions/protocols |
| Hausmeisterei / Vikunja | `https://haus.treibhausdonaufeld.at` | Hausmeisterei/task users |
| Moneyflow | `https://moneyflow.treibhausdonaufeld.at` | Existing authorized users |
| Bank | `https://bank.treibhausdonaufeld.at` | Existing roles such as `Mitglieder`, `UG Buchhaltung`, `Vorstand` |
| Listmonk | `https://list.treibhausdonaufeld.at` | Newsletter administrators only |
| Authentik | `https://auth.treibhausdonaufeld.at` | Account/admin entry according to role |

Existing group signals to reuse where appropriate:

- `Mitglieder`
- `Kinder`
- `Schnupperlinge`
- `UG Hausmeisterei`
- `UG Buchhaltung`
- `Vorstand`
- `admin`

Hiding a sidebar entry is only presentation. The upstream application remains responsible for actual authorization.

### 8.3 Public, optional, and archive entries

- Public website: `https://treibhausdonaufeld.at`
- Bonfire Social: `https://social.treibhausdonaufeld.at`
- Rocket.Chat archive: `https://rc-archiv.treibhausdonaufeld.at`
- Element Call, optional: `https://call.treibhausdonaufeld.at`
- External/public projects such as `cobox.info` and `sharebubble.org`, only if desired

`neu.treibhausdonaufeld.at` is a preview and should not duplicate the normal website entry by default.

### 8.4 Excluded entries

Do not add ordinary sidebar links for:

- Caddy or OAuth2 Proxy.
- Watchtower.
- Matrix backend hosts `m` and `auth-matrix`.
- Matrix RTC internals.
- Avatar hosting.
- Bank proxy.
- Mail autodiscovery endpoints.
- Euro-Office backend/admin.
- Standalone whiteboard infrastructure.
- Legacy `chat.treibhausdonaufeld.at`.
- wg-easy's loopback-only interface.
- Beszel agent infrastructure.

---

## 9. Authentication, sessions, and downstream identity

### 9.1 Authentik application setup

Create a dedicated confidential OAuth2/OIDC provider and application named `dashboard`.

Configuration requirements:

- Authorization-code grant.
- PKCE required.
- Strict redirect URI: `https://dashboard.treibhausdonaufeld.at/auth/callback`.
- Local development redirect registered separately, not with a broad wildcard.
- Scopes: `openid`, `profile`, `email`, `offline_access`.
- Access policy limiting the app to the intended dashboard group(s).
- `groups` claim available to the application.
- Token-exchange grant enabled where required.
- Explicit provider-to-provider trust for Nextcloud and Meldesystem audience targets.

Where configuration is managed as an Authentik blueprint:

- Match the running Authentik schema.
- Use stable natural keys in `identifiers`.
- Use `!KeyOf`/`!Find` references instead of hard-coded database IDs.
- Validate the blueprint offline and with an Authentik dry run.
- Do not invent token-exchange blueprint fields; export or inspect the current 2026.11 schema first.

### 9.2 Login flow

1. A request without a valid session reaches the server hook.
2. The app validates and normalizes the local `return_to` target. External return URLs are rejected.
3. The app creates a short-lived server-side OIDC auth-request record containing hashed state, nonce, encrypted PKCE verifier, return target, and optional embed context.
4. The browser is redirected to Authentik.
5. Authentik automatically completes login if a suitable IdP session exists; otherwise it presents its normal login flow.
6. The callback verifies state, nonce, issuer, signature, audience, expiry, and authorization-code/PKCE exchange results.
7. The app checks required group/policy claims and fails closed.
8. The user is upserted by `(issuer, sub)`.
9. A new opaque session token is generated. Authentication never reuses an old session ID.
10. The refresh token and other necessary credentials are encrypted server-side.
11. The first login creates default preferences, dashboard, widgets, and layouts in one transaction.
12. The browser is redirected only to the validated local return target.

### 9.3 Session model

- Cookie name follows the `__Host-` convention in standalone HTTPS mode.
- Cookie is `HttpOnly`, `Secure`, `Path=/`, with no `Domain` attribute.
- `SameSite=Lax` is the standalone default.
- Only a hash of the opaque session token is stored in SQLite.
- Sessions have both idle and absolute expiration.
- Session tokens are rotated after authentication and privilege-relevant changes.
- Expired auth requests and sessions are cleaned periodically.
- Logout deletes the session and associated credentials, clears the cookie, and uses the configured Authentik end-session behavior.
- Embedded cookie behavior is tested in supported browsers. Any future partitioned/`SameSite=None` variant requires explicit CSRF and privacy review.

### 9.4 Token exchange for Nextcloud

Do not assume that a dashboard access token is accepted by Nextcloud. Its `aud` may identify the dashboard client rather than the Nextcloud client.

The server performs this sequence:

1. Obtain a valid dashboard user access token, refreshing it if necessary.
2. Call Authentik's token endpoint using the token-exchange grant.
3. Target the existing Nextcloud provider by its exact client ID/application identifier.
4. Receive a user-preserving token issued with the Nextcloud provider's issuer, audience, subject mapping, and scopes.
5. Call CalDAV, CardDAV, or OCS using `Authorization: Bearer <exchanged-token>`.
6. Cache the exchanged token only server-side and exchange again after expiry.

Authentik's target Nextcloud provider must explicitly trust the dashboard provider for this exchange. The current user must also pass the Nextcloud application's Authentik policy.

Do not disable Nextcloud's bearer audience check.

### 9.5 Nextcloud `user_oidc` prerequisites

Phase 0 must verify:

- `user_oidc` is installed and enabled.
- Existing Nextcloud users are mapped to the expected stable identity.
- Bearer validation accepts the exchanged Nextcloud-audience token.
- The provider's subject mode does not create duplicate Nextcloud users.
- Required claims are available directly or through configured userinfo validation.
- Existing API permissions and group restrictions remain unchanged.

The dashboard must never use the Nextcloud admin credentials from `nextcloud-bot` for personal widgets.

### 9.6 Token exchange for Meldesystem

Meldesystem's new bearer authentication validates:

- Signature against the expected provider JWKS.
- Issuer for the existing `meldesystem` provider.
- Audience equal to the Meldesystem client ID.
- Expiry and not-before where applicable.
- Active local person mapped through the existing OIDC identity rules.

The dashboard exchanges its user token for a Meldesystem-audience token using the same pattern as Nextcloud.

The API should not silently create a new person during bearer authentication. Unknown or inactive identities receive a clear `403` response until an explicit provisioning policy is approved.

### 9.7 Bot service authentication

Decisions and protocols are community-wide data rather than per-user Nextcloud resources. Use a dedicated credential such as:

- Bot environment: `DASHBOARD_API_TOKEN`.
- Dashboard environment: `BOT_API_TOKEN`.

Requirements:

- Long random secret stored only in deployment secrets.
- Sent as a bearer token by the dashboard backend.
- Constant-time comparison in the bot.
- Permission limited to the new read-only dashboard API routes.
- Independent from organization-import, Nextcloud admin, Authentik admin, and inbound-email credentials.
- No browser exposure and no query-string transport.

The dashboard calls the private internal bot URL where possible. Public Caddy forward-auth behavior remains unchanged unless a separately reviewed machine route is configured.

### 9.8 CSRF and request security

All dashboard mutations require:

- Valid session.
- Origin/Fetch Metadata checks.
- Per-session CSRF token.
- JSON content type and a custom request header where appropriate.
- Authorization check against the target resource's owner.

Do not enable permissive CORS. Widget configuration and layout endpoints remain same-origin.

---

## 10. Widget framework

### 10.1 Registry definition

Each widget type is registered once on server and client with:

```text
type
display name
description
icon
default title
default configuration
configuration schema
configuration UI component
display component
minimum/default/maximum dimensions per breakpoint
default refresh policy
cache policy
required Authentik group or capability (optional)
server data adapter
source-link builder
```

Examples of types:

- `nextcloud-calendar`
- `nextcloud-birthdays`
- `bot-decisions`
- `bot-protocols`
- `meldesystem-issues`
- `nextcloud-mail`
- `nextcloud-polls`

The registry is code-defined and reviewed. Users cannot add arbitrary script, HTML, URL-fetch, or iframe widgets in the initial release.

### 10.2 Configuration versioning

Every `settings_json` payload contains a `version` integer.

- Zod validates settings on every read and write.
- Defaults are applied without mutating unrelated user choices.
- Widget-specific migrations upgrade older configuration payloads.
- Unknown widget types render an unsupported-widget placeholder rather than crashing the dashboard.
- Removed calendars, mailboxes, or groups cause a `not_configured`/reconfigure state, not a silent expansion to all available sources.

### 10.3 Common configuration

Where meaningful, every widget supports:

- Custom title.
- Item count, bounded to a small safe range such as 1–50.
- Refresh interval with a server-enforced minimum.
- Layout size per breakpoint.

Manual refresh is rate-limited per user and widget.

### 10.4 Data flow

1. Browser requests `GET /api/v1/widgets/{id}/data`.
2. Server loads the widget joined through its dashboard and verifies `dashboard.user_id == session.user_id`.
3. Server validates settings.
4. Server computes a cache key containing user/session scope, widget type, normalized configuration, and relevant upstream identity.
5. Fresh cached data is returned immediately.
6. Otherwise the adapter obtains the necessary credentials and fetches upstream data with an abort timeout.
7. The upstream payload is validated and normalized.
8. The response returns data plus `fetchedAt`, optional `sourceFetchedAt`, `stale`, and refresh metadata.
9. Errors become normalized widget errors without affecting other widget requests.

### 10.5 Layout persistence

Store independent layouts for `mobile`, `tablet`, and `desktop`.

- Initialize GridStack only on the client.
- Keep Svelte responsible for widget component lifecycle and GridStack responsible for positioning.
- The local wrapper must cleanly initialize, update, and destroy GridStack without duplicated DOM ownership.
- Save after the completed change, not on every pointer movement.
- Debounce bursts of changes.
- Send all changed rows in one transaction.
- Use a dashboard revision for optimistic concurrency.
- Queue saves so an older response cannot overwrite a newer local layout.
- On conflict, preserve the local snapshot and ask the user to reload/merge rather than silently losing changes.
- New widgets receive a server ID before persistence is considered complete.

### 10.6 Refresh behavior

- No global blocking refresh spinner.
- Refresh only stale widgets on initial load where cached data exists.
- Refresh when a hidden tab becomes visible and data is stale.
- Stagger requests to avoid a thundering herd.
- Bound concurrency per user and upstream host.
- Do not automatically retry unauthorized responses in a loop.
- One upstream `401` causes at most one credential refresh/token-exchange retry.
- Subsequent authorization failures show `unauthorized` without destroying the dashboard session.

---

## 11. Widget specifications

### 11.1 Upcoming Nextcloud calendar events

**Source:** Current user's Nextcloud CalDAV calendars.

**Discovery:**

- Discover calendar homes and collections using the current user's exchanged bearer token.
- Store stable calendar URIs/IDs, not only display names.
- Keep a cached display label/color for presentation and reconfiguration.

**Retrieval:**

- Query only the configured time horizon.
- Retrieve events from selected calendars concurrently with bounded concurrency.
- Expand recurrences correctly, including recurrence overrides and exclusions.
- Handle all-day events, cancelled instances, timezone transitions, and events already in progress.
- Merge all selected calendars, sort by effective start, and only then apply the configured item limit.

**Configuration:**

- Selected calendars; default all usable calendars.
- Event count; suggested default 8.
- Lookahead days; suggested default 30.
- Show/hide location.
- Show/hide description preview.
- Optional calendar-color indicator.

**Display:**

- Day/month/date treatment inspired by the website event lists.
- Title, calendar, start/end or all-day label, optional location.
- Deep link to the relevant Nextcloud Calendar view/event where supported.

**Edge cases:**

- No calendars: empty state with Calendar link.
- A deleted calendar: mark that selection for reconfiguration while retaining other valid selections.
- Leap day and daylight-saving transitions must have dedicated tests.

### 11.2 Birthdays

**Source:** Current user's Nextcloud Contacts through CardDAV.

**Retrieval:**

- Discover configured address books.
- Read contacts with a `BDAY` property.
- Parse full and partial dates.
- Compute the next occurrence in the user's timezone.
- Never infer an age when no birth year is available.

**Configuration:**

- Selected address books.
- Lookahead days; suggested default 60.
- Item count; suggested default 8.
- Optional age display, off by default if privacy review prefers.

**Display:**

- Contact name, birthday/date, optional turning age, and address-book label if useful.
- Link to Nextcloud Contacts.

**Edge cases:**

- February 29 birthdays in non-leap years use a documented, tested rule.
- Partial vCard dates and malformed values are skipped without failing the whole widget.
- Duplicate contacts can be deduplicated by stable UID where available.

### 11.3 Recent bot decisions

**Source:** New `GET /api/v1/decisions` endpoint.

**Semantics:**

- “Recent” means decision/meeting date descending.
- Do not use `Decision.updated_at` as the primary meaning; reparsing an old protocol can update it.
- Apply a deterministic secondary sort by decision ID.
- Optionally filter expired decisions through `valid_until`.

**Configuration:**

- Group name, default all.
- Count; suggested default 5.
- Active-only toggle.
- Refresh interval appropriate for a periodically synchronized source.

**Display:**

- Title, concise escaped text preview, group, decision date.
- Link to the bot decision/protocol view or a validated external link.

Raw markdown or HTML is never injected unsanitized. The initial widget renders plain-text previews.

### 11.4 Newest bot protocols

**Source:** New `GET /api/v1/protocols` endpoint.

**Semantics:**

- Meeting date descending with `page_id` as deterministic tie-breaker.
- Exclude future protocols by default.
- “Newest protocol” means newest meeting, not latest edit/version of one protocol.

**Configuration:**

- Group.
- Count; suggested default 5.
- Include-future toggle, default off.

**Display:**

- Protocol title, group, meeting date, preview, decision/attendee counts if available.
- Link to `/protocols/{page_id}/view` on the bot.

The API does not expose raw protocol-version history or attachments for this widget.

### 11.5 My open Meldesystem issues

**Source:** New `GET /api/v1/me/issues` endpoint using a user-audience token.

**Default semantics:**

- `relation=mine` uses the same selection as the existing `/` “Meine Meldungen” page.
- Open means `status != 'erledigt'`.
- This is broader than strictly `reporter_id == current person` and may include same-Top or additional-contact visibility.

**Configuration:**

- Relationship:
  - `mine` — default existing behavior.
  - `reported` — strictly self-reported.
  - `responsible` — existing room-responsibility behavior.
- Status selection limited to open states for the initial widget.
- Count; suggested default 8.

**Display:**

- Ticket number, title, status, urgency, room/Top where appropriate, updated date.
- Link to `https://melde.treibhausdonaufeld.at/meldung/{ticket-id}`.

**Assignment limitation:**

Do not label the default feed “assigned to me.” Existing assignment is stored on measures, not tickets, and being a measure assignee does not automatically grant ticket visibility. An `assigned` relation requires a separate product and authorization decision.

### 11.6 Latest Nextcloud Mail

**Source:** Current user's Nextcloud Mail through OCS.

Expected current-source routes:

```text
GET /ocs/v2.php/apps/mail/account/list
GET /ocs/v2.php/apps/mail/ocs/mailboxes?accountId={accountId}
GET /ocs/v2.php/apps/mail/ocs/mailboxes/{mailboxId}/messages?limit={n}&view=singleton
```

Every OCS request uses the required OCS headers, JSON acceptance, and the exchanged bearer token.

**Retrieval:**

- Verify endpoint support on the installed app.
- List accounts and selected mailboxes.
- Default to INBOX mailboxes only.
- Fetch a bounded number of envelopes per selected mailbox.
- Merge by message date descending and then apply the configured overall limit.
- Fetch metadata only, never message bodies or HTML.

**Configuration:**

- Accounts.
- Mailboxes.
- Count; suggested default 8.
- Unread-only toggle.

**Display:**

- Sender, subject, date, unread indicator, account/mailbox label.
- Deep link to Nextcloud Mail using supported IDs/routes.

**Empty/unsupported distinction:**

- HTTP success with zero accounts means “No mail accounts configured.”
- Missing OCS route or app capability means `unsupported`, not “no accounts.”
- A user with no mailboxes must not cause repeated failing message requests.

### 11.7 Unanswered Nextcloud polls

**Source:** Nextcloud Polls OCS API, principally:

```text
GET /ocs/v2.php/apps/polls/api/v1.0/polls
```

**Filtering:**

- Current user can view and answer the poll.
- Poll is not archived.
- Poll is not expired.
- Current user has no votes according to the installed API's current-user status fields.
- Validate the exact installed response rather than relying on an assumed fixture.

**Configuration:**

- Count; suggested default 5.
- Sort by newest created or closing soon.
- Refresh interval.

**Display:**

- Poll title, owner if appropriate, created/expiry date, answer count where non-sensitive.
- Link to the poll in Nextcloud.

Partially answered polls are excluded from the default “not yet answered” interpretation. A separate “needs completion” feed would be a future feature.

---

## 12. Required upstream API contracts

Work in this section occurs in the respective existing repositories, not inside the dashboard container.

### 12.1 New bot decisions endpoint

```text
GET /api/v1/decisions?limit=5&group={optional-group}&active_only=false
Authorization: Bearer <dashboard-service-token>
```

Rules:

- `limit` defaults to 5 and is bounded, for example 1–50.
- Group filtering is exact and uses the existing group name semantics.
- Sort by parsed decision/meeting date descending and decision ID descending.
- Return plain text fields, not template HTML.
- Use `Cache-Control: no-store` on the upstream response; dashboard caching is handled separately.

Proposed response:

```json
{
  "generated_at": "2026-12-17T12:00:00Z",
  "source_synced_at": null,
  "decisions": [
    {
      "id": 123,
      "title": "Example decision",
      "text": "Plain-text decision preview",
      "date": "2026-12-15",
      "group_name": "Example group",
      "valid_until": null,
      "context": null,
      "url": "https://log.treibhausdonaufeld.at/..."
    }
  ]
}
```

The example values are illustrative only.

Implementation touch points:

- `app/services/external_api.py`
- `app/controllers/api.py`
- `app/main.py`
- `app/templates/api_docs.html`
- `tests/test_external_api.py`

### 12.2 New bot protocols endpoint

```text
GET /api/v1/protocols?limit=5&group={optional-group}&include_future=false
Authorization: Bearer <dashboard-service-token>
```

Rules:

- Bounded limit.
- Meeting date descending, `page_id` descending.
- Consistent future exclusion regardless of group filtering.
- Plain-text preview and public links only.

Proposed item fields:

```text
page_id
title
date
time
location_type
group
preview
attendee_count
decision_count
url
collectives_url (optional)
```

Update the hand-written OpenAPI document and the test that currently asserts the exact old path set.

### 12.3 New Meldesystem current-user issues endpoint

```text
GET /api/v1/me/issues?relation=mine&status=open&limit=8
Authorization: Bearer <meldesystem-user-token>
```

Rules:

- `relation`: `mine`, `reported`, or `responsible`.
- `status=open` maps to all statuses other than `erledigt`.
- `limit` bounded, for example 1–50.
- Sort by updated/created time with deterministic ticket-ID tie-breaker.
- Reuse store visibility functions rather than duplicating broad visibility rules where possible.
- Return no description, contact details, notes, attachments, or measure history in the list response.

Proposed response:

```json
{
  "generated_at": "2026-12-17T12:00:00Z",
  "issues": [
    {
      "id": "2026-12-001",
      "title": "Example issue",
      "status": "neu",
      "urgency": "normal",
      "room": null,
      "top": null,
      "created_at": "2026-12-16T10:00:00Z",
      "updated_at": "2026-12-16T10:00:00Z",
      "url": "https://melde.treibhausdonaufeld.at/meldung/2026-12-001"
    }
  ]
}
```

Add contract and authorization tests for:

- Anonymous rejection.
- Wrong issuer/audience rejection.
- Inactive/unknown user handling.
- Open-status filtering.
- All three relationship modes.
- Foreign-ticket data not leaking through list results.
- Limit validation and deterministic ordering.

---

## 13. Dashboard HTTP API

All routes below except health and auth callbacks require authentication.

### 13.1 Bootstrap and preferences

```text
GET   /api/v1/bootstrap
GET   /api/v1/tools
PATCH /api/v1/me/preferences
PATCH /api/v1/me/tools
```

Bootstrap includes:

- Safe user profile fields.
- Preferences.
- Default dashboard metadata.
- Widget definitions/configuration and layouts.
- Visible tool catalog.

It does not include upstream widget data or credentials.

### 13.2 Dashboard and layout

```text
GET   /api/v1/dashboards/current
PATCH /api/v1/dashboards/{dashboardId}
PUT   /api/v1/dashboards/{dashboardId}/layout
POST  /api/v1/dashboards/{dashboardId}/reset-layout
```

Layout updates include the expected dashboard revision. Successful writes return the new revision.

### 13.3 Widgets

```text
GET    /api/v1/widgets/catalog
POST   /api/v1/dashboards/{dashboardId}/widgets
PATCH  /api/v1/widgets/{widgetId}
DELETE /api/v1/widgets/{widgetId}
GET    /api/v1/widgets/{widgetId}/data
GET    /api/v1/widgets/{widgetId}/options?kind={calendars|addressbooks|accounts|mailboxes|groups}
```

The options endpoint discovers valid upstream choices server-side. Users select IDs from these choices; they cannot provide arbitrary fetch URLs.

### 13.4 Error format

Use a consistent error shape:

```json
{
  "error": {
    "code": "UPSTREAM_UNAVAILABLE",
    "message": "The source is currently unavailable.",
    "retryable": true,
    "requestId": "..."
  }
}
```

Internal logs may associate the request ID with normalized upstream status/errors, but must not log email subjects, contact values, tokens, or complete upstream payloads.

### 13.5 Authorization rules

- Every widget query joins through its dashboard and checks ownership.
- Every dashboard mutation checks ownership.
- The shared dashboard (owned by the internal user `shared-dashboard`) is readable by everyone; only `OIDC_ADMIN_GROUPS` members may change it, others receive `403`.
- Tool group restrictions are checked server-side as well as filtered in UI.
- IDs are unguessable UUIDs, but unguessability is not treated as authorization.
- User A requesting User B's widget ID receives `404` or an equivalent non-enumerating response.

---

## 14. SQLite data model

IDs are UUID strings. Timestamps are stored consistently as UTC epoch milliseconds or another single documented representation; external APIs expose ISO-8601 strings.

### 14.1 `users`

```text
id                  TEXT PRIMARY KEY
issuer              TEXT NOT NULL
subject             TEXT NOT NULL
username            TEXT
display_name        TEXT
email               TEXT
created_at          INTEGER NOT NULL
updated_at          INTEGER NOT NULL
last_login_at       INTEGER
UNIQUE (issuer, subject)
```

Email and username are profile attributes, not identity keys.

### 14.2 `user_preferences`

```text
user_id              TEXT PRIMARY KEY REFERENCES users(id)
theme                TEXT NOT NULL DEFAULT 'system'
locale               TEXT NOT NULL DEFAULT 'de-AT'
timezone             TEXT NOT NULL DEFAULT 'Europe/Vienna'
sidebar_collapsed    INTEGER NOT NULL DEFAULT 0
install_note_dismissed INTEGER NOT NULL DEFAULT 0
use_personal_dashboard INTEGER NOT NULL DEFAULT 0
default_dashboard_id TEXT
updated_at           INTEGER NOT NULL
```

### 14.3 `oidc_auth_requests`

```text
state_hash               TEXT PRIMARY KEY
nonce                    TEXT NOT NULL
code_verifier_encrypted  TEXT NOT NULL
return_to                TEXT NOT NULL
embed_context            TEXT
created_at               INTEGER NOT NULL
expires_at               INTEGER NOT NULL
```

Records are single-use and short-lived.

### 14.4 `sessions`

```text
id                   TEXT PRIMARY KEY
token_hash           TEXT NOT NULL UNIQUE
user_id              TEXT NOT NULL REFERENCES users(id)
groups_json          TEXT NOT NULL
created_at           INTEGER NOT NULL
last_seen_at         INTEGER NOT NULL
idle_expires_at      INTEGER NOT NULL
absolute_expires_at  INTEGER NOT NULL
```

### 14.5 `oidc_credentials`

```text
session_id                TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE
refresh_token_encrypted   TEXT
access_token_encrypted    TEXT
access_token_expires_at   INTEGER
scopes                    TEXT NOT NULL
updated_at                INTEGER NOT NULL
```

Exchanged Nextcloud/Melde tokens may be held in memory keyed by session and audience. If persisted later, they must use equivalent encryption and expiry handling.

### 14.6 `dashboards`

```text
id           TEXT PRIMARY KEY
user_id      TEXT NOT NULL REFERENCES users(id)
name         TEXT NOT NULL
is_default   INTEGER NOT NULL DEFAULT 1
revision     INTEGER NOT NULL DEFAULT 1
settings_json TEXT NOT NULL
created_at   INTEGER NOT NULL
updated_at   INTEGER NOT NULL
```

Add indexes for user/default lookup. Each user has one personal dashboard; the shared one belongs to the internal user `shared-dashboard`.

### 14.7 `widgets`

```text
id            TEXT PRIMARY KEY
dashboard_id  TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE
type          TEXT NOT NULL
title         TEXT NOT NULL
settings_json TEXT NOT NULL
created_at    INTEGER NOT NULL
updated_at    INTEGER NOT NULL
```

### 14.8 `widget_layouts`

```text
widget_id  TEXT NOT NULL REFERENCES widgets(id) ON DELETE CASCADE
breakpoint TEXT NOT NULL CHECK (breakpoint IN ('mobile','tablet','desktop'))
x          INTEGER NOT NULL
y          INTEGER NOT NULL
w          INTEGER NOT NULL
h          INTEGER NOT NULL
PRIMARY KEY (widget_id, breakpoint)
```

Coordinates and dimensions are validated against registry constraints before persistence.

### 14.9 `tools`

```text
slug                     TEXT PRIMARY KEY
name                     TEXT NOT NULL
url                      TEXT NOT NULL
category                 TEXT NOT NULL
icon                     TEXT NOT NULL
description              TEXT
required_authentik_group TEXT
default_visible          INTEGER NOT NULL
default_sort_order       INTEGER NOT NULL
enabled                  INTEGER NOT NULL
updated_at               INTEGER NOT NULL
```

### 14.10 `user_tool_preferences`

```text
user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
tool_slug   TEXT NOT NULL REFERENCES tools(slug) ON DELETE CASCADE
hidden      INTEGER NOT NULL DEFAULT 0
sort_order  INTEGER
PRIMARY KEY (user_id, tool_slug)
```

### 14.11 Database operating rules

- Enable `foreign_keys=ON` for every connection.
- Use WAL mode and a tested busy timeout.
- Use transactions for first-login initialization, layout batches, and multi-table preference changes.
- Maintain indexes for session expiry, dashboard ownership, and widget lookup.
- Run one application replica.
- Do not store upstream content caches in SQLite in the initial release.
- Encrypt credentials with authenticated encryption and a key supplied outside the database.
- Back up the encryption secret separately; a database backup without it cannot restore sessions/tokens.

### 14.12 Migration lifecycle

1. Define/update the Drizzle schema.
2. Generate a named SQL migration.
3. Review generated SQL manually, especially deletes and renames.
4. Commit migration and snapshot files.
5. Test migration from an empty database.
6. Test migration from the previous released schema with representative data.
7. Test that startup applies no migration twice.
8. Back up before production upgrade.
9. Apply pending migrations at startup before opening the HTTP listener.
10. Fail readiness and startup visibly on migration errors.

Applied migrations are never edited. Rollbacks use a reviewed forward migration or a deliberate restore procedure, not automatic destructive downgrades.

---

## 15. Caching, resilience, and performance

### 15.1 Initial-load performance

The authenticated shell performs only local database work and safe OIDC/session checks. It never waits for upstream calendar, mail, bot, poll, or issue calls.

Performance techniques:

- SSR shell and navigation.
- Versioned immutable static assets.
- Brotli/gzip through existing Caddy compression.
- Self-hosted subset Kumbh Sans WOFF2 with sensible `font-display`.
- Tree-shaken icons.
- Lazy-loaded widget configuration dialogs and rarely used editing code.
- No global client state library.
- No per-tool health checks during navigation rendering.
- No large markdown renderer or email HTML renderer in the initial bundle.

Target budget: approximately **200 KB compressed initial JavaScript**, measured in CI and adjusted only with an explicit reason.

### 15.2 Server cache policy

Suggested starting values:

| Source | Fresh TTL | Notes |
|---|---:|---|
| Calendar | 60 seconds | Per user and selected-calendar config |
| Mail | 60 seconds | Per user and selected-mailbox config |
| Polls | 60 seconds | Per user |
| Meldesystem | 60 seconds | Per user and relation config |
| Bot decisions | 5 minutes | Shared only when group visibility rules permit |
| Bot protocols | 5 minutes | Shared only when group visibility rules permit |
| Birthdays | 6 hours | Per user/address-book config |
| Discovered source options | 5–15 minutes | Invalidated on relevant configuration errors |

Rules:

- Cache keys include normalized configuration.
- Private entries are scoped to the correct user/session and never shared.
- Cache size and entry count are bounded.
- Cached data is memory-only by default.
- Stale-while-revalidate is allowed for transient upstream failures.
- Stale data is not served after an upstream authorization failure without making the authorization state clear.
- Manual refresh bypasses fresh cache but is rate-limited.

### 15.3 Timeouts and failure isolation

- Every upstream call has an `AbortSignal` timeout.
- Initial target: 4–6 seconds depending on source.
- Bound concurrency per session and upstream host.
- Do not retry non-idempotent operations; initial integrations are read-only.
- Avoid automatic retry storms and exponential request amplification.
- Render other widgets normally when one source times out.
- Upstream sources are not part of container readiness.

### 15.4 Suggested measurable budgets

These are release targets, not claims about unimplemented code:

- No upstream fetch in the critical SSR path.
- Cached bootstrap server response below 100 ms server-side under normal local load.
- Initial compressed JavaScript at or below the agreed bundle budget.
- Layout drag/resize performs no network request until the completed/debounced save.
- A slow source times out into an isolated widget error without blocking the rest.
- Lighthouse/accessibility checks run against an authenticated test session before release.

---

## 16. PWA design

### 16.1 Manifest

Provide:

- Name and short name.
- Stable `id`.
- `start_url` and `scope` within the dashboard origin.
- `display: standalone`.
- Background and theme colors from final tokens.
- SVG and PNG icons, including 192/512 and maskable variants.
- Apple touch icon and appropriate metadata.
- Optional shortcuts to Dashboard and Edit layout only if they are useful and authenticated safely.

### 16.2 Service worker policy

Cache:

- Compiled immutable JS/CSS assets.
- Static icons, logo, and fonts.
- A public, non-sensitive offline page.

Never cache:

- Authenticated dashboard HTML.
- Bootstrap or widget API responses.
- Email, contact, event, issue, poll, protocol, or decision data.
- OIDC callbacks, access tokens, refresh tokens, or session responses.

Navigations to protected pages use the network. When offline, show the public offline fallback rather than an old authenticated page.

### 16.3 Updates and installation

- Display an install action only when supported by the browser.
- Provide basic iOS Add-to-Home-Screen guidance where necessary.
- Prompt for service-worker updates only when no unsaved layout/configuration operation is active.
- Do not unexpectedly reload during dragging or dialog editing.
- Test standalone launch, session expiry, and return through Authentik.

---

## 17. Nextcloud embedding

### 17.1 Initial integration method

Use Nextcloud's **External Sites** app to embed the dashboard as a full page.

Configure:

- Dashboard URL with an explicit embed context, for example `?embed=nextcloud`.
- Nextcloud group restrictions matching the intended audience.
- Dashboard icon and display name.
- Device visibility according to desired mobile behavior.

### 17.2 Dashboard embed mode

Embed mode may:

- Remove redundant standalone branding/header elements.
- Retain the responsive sidebar and widget functions.
- Force external tool links to open in a new tab.
- Avoid an install-as-PWA prompt inside the iframe.

Embed mode does not bypass authentication and cannot be used to relax authorization.

### 17.3 Framing security

- Set CSP `frame-ancestors` to `'self'` and the exact Nextcloud public origin, initially `https://wir.treibhausdonaufeld.at`.
- Do not use wildcard frame ancestors.
- Remove conflicting `X-Frame-Options` for the dashboard route.
- Do not weaken Authentik's own login-frame protections.
- Do not propagate tokens through `postMessage` or iframe URLs.
- If `postMessage` is later used for sizing, validate `origin` and message schema.

### 17.4 Embedded login fallback

Some browsers or fresh sessions may block iframe authentication cookies or IdP framing.

Behavior:

1. Show only a minimal non-sensitive “Authentication required” view.
2. Offer a button that opens the dashboard login at the top level.
3. After successful login, return to Nextcloud or reload the embedded page.
4. Preserve standalone login as the always-supported fallback.

A native Nextcloud Dashboard panel would require a separate Nextcloud companion app and is a future project.

---

## 18. Security and privacy requirements

### 18.1 Credential handling

- Encrypt stored OIDC credentials with authenticated encryption.
- Keep the encryption key in deployment secrets, not SQLite or the repository.
- Never log Authorization headers, cookies, token responses, PKCE values, or client secrets.
- Redact sensitive fields from structured errors by default.
- Never place credentials in widget configuration JSON.
- Never reuse Nextcloud admin credentials for personal data.
- Use separate bot service credentials with minimal scope.

### 18.2 Browser security

Recommended response protections:

- Strict Content Security Policy with explicit `frame-ancestors`.
- `X-Content-Type-Options: nosniff`.
- Conservative `Referrer-Policy`.
- Restrictive `Permissions-Policy` for unused camera/microphone/geolocation features.
- HTTPS and HSTS at Caddy.
- No third-party analytics, fonts, scripts, or CDN dependency.
- No upstream HTML injection; Svelte escaping remains enabled.

COOP/COEP/CORP choices must be tested against Nextcloud embedding rather than copied indiscriminately.

### 18.3 Input and SSRF protections

- Integration base URLs come only from validated server environment configuration.
- Users select source IDs discovered by the server; they cannot submit arbitrary upstream URLs.
- Validate all path identifiers before constructing upstream URLs.
- Permit only expected HTTPS link schemes in generated deep links.
- Render previews as text; sanitize any future rich-text rendering with a reviewed allowlist.
- Bound item counts, mailbox/account selections, refresh frequency, and configuration payload sizes.

### 18.4 Data minimization

Persist:

- User identity/profile basics.
- Preferences and tool ordering.
- Dashboard/widget/layout configuration.
- Sessions and encrypted credentials needed for authentication.

Do not persist by default:

- Email bodies or envelopes beyond the in-memory cache.
- Contact records.
- Calendar event content.
- Full issue descriptions or notes.
- Protocol markdown/version history.
- Poll response details.

### 18.5 Privacy in operations

- No private payload contents in application/access logs.
- Metrics use route/source/status/duration labels only, never user email, subject, event title, or ticket title.
- Backups are access-controlled and encrypted according to existing infrastructure policy.
- Session and auth-request cleanup is scheduled and tested.
- Logout/session deletion removes associated stored credentials.

---

## 19. Docker and deployment design

### 19.1 Image

Use a multi-stage Dockerfile:

1. **Dependency/build stage:** install pinned Node/pnpm, dependencies, generate/build SvelteKit.
2. **Production dependency stage:** install only production dependencies with the lockfile.
3. **Runtime stage:** slim Node image, non-root user, production build, migrations, static assets, and required production modules.

Runtime characteristics:

- `NODE_ENV=production`.
- Non-root UID/GID.
- `/data` owned and writable only as required by the app user.
- Read-only root filesystem where compatible.
- Small writable tmpfs for temporary files.
- `no-new-privileges`.
- Dropped Linux capabilities.
- Single application process.
- HTTP healthcheck implemented without adding unnecessary tools.

### 19.2 Production Compose

Add `iac/services/dashboard/compose.yaml` during implementation, following existing conventions:

```text
image: ghcr.io/treibhausdonaufeld/dashboard:latest
restart: unless-stopped
env_file: deployment-specific secret file
volume: /mnt/thd-data/dashboard:/data
network: external caddy
no published host port
Caddy host/compression/reverse_proxy labels
Watchtower opt-in label
single replica
```

Do not add `oauth2_snippet` as the primary authentication mechanism. Native app OIDC is required for user identity, sessions, and token exchange. Adding forward-auth on top would complicate callback/API behavior and must not happen accidentally through copied labels.

### 19.3 Environment variables

Exact names are finalized during implementation; expected categories are:

```text
PUBLIC_ORIGIN
DATABASE_PATH=/data/dashboard.db
OIDC_ISSUER
OIDC_CLIENT_ID
OIDC_CLIENT_SECRET
OIDC_REQUIRED_GROUP
SESSION_SECRET / token-encryption secret settings
NEXTCLOUD_INTERNAL_URL
NEXTCLOUD_PUBLIC_URL=https://wir.treibhausdonaufeld.at
NEXTCLOUD_TOKEN_TARGET
MELDESYSTEM_INTERNAL_URL
MELDESYSTEM_PUBLIC_URL=https://melde.treibhausdonaufeld.at
MELDESYSTEM_TOKEN_TARGET
BOT_INTERNAL_URL=http://nc-bot:8000
BOT_PUBLIC_URL=https://log.treibhausdonaufeld.at
BOT_API_TOKEN
EMBED_ALLOWED_ANCESTORS
LOG_LEVEL
```

Secrets are documented by variable name only. `.env` files and production credentials are never committed.

### 19.4 Health endpoints

- `/health/live`: process is running; no external dependency checks.
- `/health/ready`: migrations completed and SQLite can execute a trivial query.

Do not mark the container unready because Nextcloud, Authentik API targets, bot, or Meldesystem are temporarily unavailable. Authentication failures are handled at request time; widget failures remain isolated.

### 19.5 Logging and metrics

- Structured logs with request ID, route, normalized status, duration, and integration source.
- No sensitive query strings or request bodies.
- Optional internal metrics endpoint, not publicly exposed without authentication/network restriction.
- Track widget adapter durations and error rates without private labels.
- Track migration version and process start without exposing configuration secrets.

### 19.6 Backup and restore

- Back up `/mnt/thd-data/dashboard` using a SQLite-safe online backup operation, not an arbitrary copy of an active DB/WAL pair.
- Include backup/restore instructions in the runbook.
- Securely back up the credential-encryption secret separately.
- Test restoring to a fresh volume before production reliance.
- Keep a single-writer/single-replica deployment.
- Do not add a Litestream sidecar to the base deployment because of the one-container requirement.

---

## 20. Proposed repository structure

```text
dashboard/
├── PLAN.md
├── README.md
├── Dockerfile
├── .dockerignore
├── .env.example
├── package.json
├── pnpm-lock.yaml
├── svelte.config.js
├── vite.config.ts
├── drizzle.config.ts
├── compose.yaml                    # local development only, if useful
├── config/
│   └── tools.json
├── drizzle/
│   ├── 0000_initial/
│   └── ...
├── src/
│   ├── app.html
│   ├── hooks.server.ts
│   ├── service-worker.ts
│   ├── routes/
│   │   ├── (app)/
│   │   │   ├── +layout.server.ts
│   │   │   ├── +layout.svelte
│   │   │   └── +page.server.ts
│   │   ├── auth/
│   │   ├── api/v1/
│   │   ├── health/live/
│   │   ├── health/ready/
│   │   └── offline/
│   └── lib/
│       ├── components/
│       │   ├── navigation/
│       │   ├── grid/
│       │   └── ui/
│       ├── widgets/
│       │   ├── calendar/
│       │   ├── birthdays/
│       │   ├── decisions/
│       │   ├── protocols/
│       │   ├── issues/
│       │   ├── mail/
│       │   └── polls/
│       ├── styles/
│       │   ├── tokens.css
│       │   └── global.css
│       └── server/
│           ├── auth/
│           ├── db/
│           │   ├── schema.ts
│           │   ├── client.ts
│           │   └── repositories/
│           ├── integrations/
│           │   ├── authentik/
│           │   ├── nextcloud/
│           │   ├── bot/
│           │   └── meldesystem/
│           ├── cache/
│           └── widgets/
├── static/
│   ├── manifest.webmanifest
│   ├── icons/
│   └── fonts/
└── tests/
    ├── unit/
    ├── contract/
    ├── integration/
    └── e2e/
```

---

## 21. Testing strategy

### 21.1 Unit tests

Cover:

- Environment parsing and fail-fast configuration.
- Drizzle repositories and transaction behavior.
- Session hashing, expiry, rotation, and cleanup.
- Credential encryption/decryption and wrong-key failures.
- OIDC return-target validation and open-redirect prevention.
- Group authorization checks.
- Widget configuration defaults, validation, and migrations.
- Cache-key isolation and stale behavior.
- Layout validation and revision conflicts.
- Calendar recurrence, overrides, exclusions, all-day events, and timezone changes.
- Birthday partial dates, leap days, and age suppression without a year.
- Poll unanswered/open filtering.
- Decision/protocol date sorting and future filtering.
- Mail merging across accounts/mailboxes.
- Meldesystem open-status and relationship normalization.

### 21.2 Upstream contract tests

Use sanitized recorded fixtures and schema validation for:

- Nextcloud CalDAV/CardDAV responses.
- Nextcloud Mail OCS envelopes.
- Nextcloud Polls current-user status.
- Bot decisions/protocols.
- Meldesystem issues.

Bot and Meldesystem API changes receive their own upstream tests and OpenAPI updates before dashboard adapter completion.

### 21.3 Real integration checks

Against a staging or carefully controlled test account:

- Authentik dashboard login and refresh.
- Token exchange for Nextcloud audience.
- Token exchange for Meldesystem audience.
- Nextcloud bearer calls for DAV, Mail, and Polls.
- A user with no mail accounts.
- A user with multiple calendars and partial birthday dates.
- A user with answered, unanswered, expired, and archived polls.
- A user with restricted Bot/Melde access.
- Source updates and cache invalidation.

Do not run write operations against production source data for these read-only tests.

### 21.4 Authorization and security tests

- Direct anonymous access to every private route.
- API returns `401`; pages redirect appropriately.
- User A cannot read/update/delete User B's dashboard or widget IDs.
- Required-group removal takes effect according to session policy.
- Wrong token issuer/audience rejected.
- CSRF and bad Origin rejected on every mutation.
- External return URLs rejected.
- Session fixation prevented.
- `frame-ancestors` permits only configured parents.
- Service worker contains no private response cache entries.
- Logs and errors contain no tokens or private content fixtures.

### 21.5 Browser and responsive tests

Playwright scenarios:

- First login creates a usable default dashboard.
- Add, configure, duplicate, remove, and undo a widget.
- Drag and resize on desktop.
- Reorder on mobile without accidental page scrolling.
- Layouts survive reload and container restart.
- Mobile layout changes do not overwrite desktop coordinates.
- Two-device revision conflict is surfaced safely.
- Sidebar drawer keyboard/focus behavior.
- Upstream failure affects only one widget.
- Standalone PWA install/launch behavior.
- Nextcloud iframe rendering and top-level login fallback.

Use representative desktop, tablet, and phone viewports, including approximately 390 px mobile width.

### 21.6 Accessibility tests

- Automated axe scan for principal pages/dialogs.
- Keyboard-only completion of all core tasks.
- Focus restoration and screen-reader labels.
- Light/dark contrast review.
- Reduced-motion behavior.
- 200% zoom and narrow-screen reflow.
- Touch target review.

### 21.7 Migration and operational tests

- Empty database startup.
- Upgrade from every supported previous migration state.
- Restart with no pending migrations.
- Backup and restore to a fresh volume.
- Readiness failure on invalid/missing migration state.
- Container runs as non-root with read-only root filesystem.
- External source outage does not affect liveness/readiness.

### 21.8 CI checks

At minimum:

```text
format check
lint
TypeScript/Svelte checks
unit tests
contract tests
production build
migration tests
bundle-size check
Docker image build
container smoke test
```

Playwright and real integration suites may run in separate CI jobs/environments. Publish images only through the agreed release workflow.

---

## 22. Implementation phases and delivery gates

### Phase 0 — Verify runtime contracts and resolve blockers

Tasks:

- [ ] Confirm actual running Authentik and Nextcloud versions.
- [ ] Inspect effective Nextcloud apps and `user_oidc` provider configuration without exposing secrets.
- [ ] Verify stable Nextcloud account mapping with a non-admin test user.
- [ ] Verify Mail OCS routes on the installed Mail app.
- [ ] Verify Polls API response and unanswered semantics.
- [ ] Configure and test Authentik token exchange to Nextcloud.
- [ ] Confirm Meldesystem token target and identity mapping design.
- [ ] Confirm the exact “my issues” relations to ship.
- [ ] Confirm Bot group-visibility requirements and service-token route.
- [ ] Prototype GridStack lifecycle, touch behavior, breakpoint persistence, and Svelte component ownership.
- [ ] Prototype Nextcloud iframe cookies/CSP and top-level login fallback.
- [ ] Compare checked-in website tokens with the live site and finalize the dashboard palette.

Gate:

- Token exchange successfully reads a test user's Nextcloud data without disabling audience checks.
- Required Mail/Polls APIs are known and versioned.
- Bot/Melde API contracts are agreed.
- Grid and iframe prototypes have no unresolved fundamental blocker.

### Phase 1 — Add required upstream APIs

Tasks in `nextcloud-bot`:

- [ ] Add dedicated dashboard read-only credential validation.
- [ ] Add decisions schema/adapter/route.
- [ ] Add protocols schema/adapter/route.
- [ ] Ensure deterministic date ordering and consistent future filtering.
- [ ] Update hand-written OpenAPI and docs.
- [ ] Add handler, filtering, authentication, and contract tests.
- [ ] Build and deploy a testable image.

Tasks in `meldesystem`:

- [ ] Add OIDC bearer validation for the expected issuer/audience.
- [ ] Add active-person resolution without unintended provisioning.
- [ ] Add `/api/v1/me/issues` with `mine`, `reported`, and `responsible` relations.
- [ ] Return a minimal versioned response schema.
- [ ] Add authentication, visibility, filtering, and ordering tests.
- [ ] Build and deploy a testable image.

Gate:

- Both APIs pass their own tests and can be called using the intended machine/user credentials.
- No HTML scraping or direct cross-service DB access is needed.

### Phase 2 — Scaffold application and design system

Tasks:

- [ ] Scaffold strict TypeScript SvelteKit project.
- [ ] Add formatting, linting, type checks, Vitest, Playwright, and CI.
- [ ] Add pnpm lockfile and production adapter configuration.
- [ ] Import Kumbh Sans and approved logo assets.
- [ ] Define semantic light/dark dashboard tokens.
- [ ] Build app shell, responsive sidebar, top bar, menus, dialogs, and empty states.
- [ ] Add curated `config/tools.json` and group mapping.
- [ ] Add initial accessibility checks.

Gate:

- Static shell works at mobile/tablet/desktop sizes and passes initial keyboard/contrast review.

### Phase 3 — Authentication, persistence, and widget core

Tasks:

- [ ] Implement Authentik provider/application configuration.
- [ ] Implement OIDC auth requests, callback validation, and user upsert.
- [ ] Implement encrypted credentials and opaque SQLite sessions.
- [ ] Enforce auth on all private pages/APIs.
- [ ] Implement CSRF/origin protections and logout.
- [ ] Add initial Drizzle schema and migration.
- [ ] Add first-login default dashboard/preferences/widgets transaction.
- [ ] Implement bootstrap/preferences/tools APIs.
- [ ] Implement widget registry and configuration schemas.
- [ ] Implement widget CRUD/options/data route authorization.
- [ ] Implement GridStack wrapper, add/remove/drag/resize/edit mode, undo, and per-breakpoint persistence.
- [ ] Implement layout revision/conflict handling.

Gate:

- A user can authenticate, edit a dashboard, restart the container, and recover the exact configuration.
- Cross-user authorization and migration tests pass.

### Phase 4 — Nextcloud integrations

Tasks:

- [ ] Implement shared Nextcloud OCS/DAV client with token exchange, timeouts, and normalized errors.
- [ ] Implement calendar discovery/options and event adapter.
- [ ] Implement CardDAV address-book discovery and birthdays adapter.
- [ ] Implement Mail account/mailbox/message adapters and no-account handling.
- [ ] Implement Polls adapter and unanswered filtering.
- [ ] Add per-user caches and configuration-aware invalidation.
- [ ] Build all four display/configuration widgets.
- [ ] Add fixture and real test-user integration tests.

Gate:

- All Nextcloud widgets work using user-preserving tokens and never admin credentials.
- No private data appears in browser storage/service-worker caches.

### Phase 5 — Bot and Meldesystem integrations

Tasks:

- [ ] Implement bot service-token client and shared permitted caches.
- [ ] Implement decisions and protocols widgets with group options and source freshness.
- [ ] Implement Meldesystem token exchange/client.
- [ ] Implement issue relationship configuration and minimal display.
- [ ] Add source-specific unavailable/unauthorized/unsupported states.
- [ ] Complete upstream and dashboard contract tests.

Gate:

- All requested widget types are functional and independently refresh/fail.

### Phase 6 — PWA and Nextcloud embedding

Tasks:

- [ ] Add manifest, icons, standalone metadata, and install UX.
- [ ] Add static-only service worker and public offline page.
- [ ] Verify no private response is cached.
- [ ] Add explicit embed presentation mode.
- [ ] Configure exact CSP frame ancestors.
- [ ] Configure Nextcloud External Sites entry and group restrictions.
- [ ] Test fresh-session and third-party-cookie fallback behavior.

Gate:

- Dashboard is installable and usable standalone and through Nextcloud External Sites.

### Phase 7 — Hardening and production rollout

Tasks:

- [ ] Finalize multi-stage non-root Dockerfile.
- [ ] Add production Compose/IaC and Caddy labels.
- [ ] Add health endpoints, structured logs, and optional internal metrics.
- [ ] Add migration/backup/restore runbook.
- [ ] Complete security, accessibility, responsive, performance, and failure testing.
- [ ] Verify bundle and response-time budgets.
- [ ] Add CI image build/publish workflow and release documentation.
- [ ] Deploy to staging and run the acceptance checklist with real test users.
- [ ] Back up production data before migration/release.
- [ ] Deploy one production replica and monitor widget/source errors.

Gate:

- All acceptance criteria pass and rollback/restore instructions are tested.

---

## 23. Release acceptance criteria

### Authentication and authorization

- [ ] No private dashboard page or API is anonymously accessible.
- [ ] Existing Authentik sessions produce automatic dashboard login where browser policy permits.
- [ ] Required Authentik groups are enforced by Authentik and the app.
- [ ] Nextcloud/Melde calls preserve the current user and validate token audience.
- [ ] Users cannot access one another's dashboard or widget data by ID.

### Dashboard editing and persistence

- [ ] Users can add, remove, drag, resize, duplicate, and configure widgets.
- [ ] Mobile, tablet, and desktop layouts persist independently.
- [ ] Configuration survives reload, container recreation, and migration.
- [ ] Layout saves are transactional and protected against stale multi-device overwrites.
- [ ] Removal undo and reset-layout behavior work reliably.

### Data correctness

- [ ] Calendar selection, recurrence expansion, merging, and limit behavior are correct.
- [ ] Birthdays handle partial dates and leap years correctly.
- [ ] Decisions and protocols are ordered by meeting/decision date, not parser update time.
- [ ] Future protocols follow one consistent rule.
- [ ] Issues follow the selected Meldesystem relationship and exclude completed tickets.
- [ ] Mail merges selected mailboxes and does not fetch bodies.
- [ ] Users with no mail accounts see an empty state rather than an error.
- [ ] Polls shown as unanswered are open and have no current-user votes.

### Resilience and performance

- [ ] Initial shell does not wait for upstream services.
- [ ] Each widget loads and fails independently.
- [ ] Every upstream request has a timeout and bounded concurrency.
- [ ] No service-worker cache contains private data.
- [ ] Initial JavaScript remains within the agreed bundle budget.

### UX and accessibility

- [ ] Sidebar is expanded on desktop and an accessible drawer on mobile.
- [ ] Core editing tasks work with keyboard and touch.
- [ ] Light/dark themes meet contrast requirements.
- [ ] Reduced-motion and 200% zoom behavior are usable.
- [ ] Final UI uses Kumbh Sans and approved Treibhaus logo assets.

### Deployment and operations

- [ ] Production runs as one non-root container with no required sidecars.
- [ ] Migrations run before the server accepts traffic.
- [ ] `/data` persistence and SQLite-safe backup/restore are tested.
- [ ] Liveness/readiness do not depend on widget sources.
- [ ] Logs contain no tokens or private widget content.
- [ ] Standalone PWA and Nextcloud embedding both pass the supported-browser checklist.

---

## 24. Operational runbook topics

The implementation must add operator documentation covering:

1. Required Authentik providers, policies, redirect URLs, and token-exchange trust.
2. Required Nextcloud `user_oidc`, Mail, and Polls versions/settings.
3. Bot service-token rotation.
4. Dashboard OIDC secret and credential-encryption-key rotation.
5. Database migration procedure.
6. SQLite online backup and restore.
7. Container upgrade and rollback.
8. Diagnosing widget errors by request ID and source.
9. Verifying token issuer/audience without printing full tokens.
10. Handling a removed/revoked user or Authentik group.
11. Recovering from Nextcloud/Melde API version changes.
12. Nextcloud External Sites and iframe login troubleshooting.

---

## 25. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Nextcloud OIDC not configured for bearer APIs | Personal Nextcloud widgets cannot authenticate | Phase 0 runtime check; configure `user_oidc`; test stable account mapping |
| Dashboard token has wrong audience | Nextcloud/Melde reject API calls | Authentik token exchange; never disable audience checks |
| Subject mapping creates duplicate users | Data appears missing or belongs to another account | Test existing user mapping before rollout; key dashboard users by issuer/sub |
| Installed Mail lacks OCS list routes | Mail widget cannot use supported API | Verify version; update Mail or explicitly build a reviewed companion OCS endpoint |
| Bot/Melde APIs are unavailable | Four requested widgets cannot be completed | Implement upstream APIs early with contract tests; do not scrape HTML/read DB files |
| Bot mirror is stale | User assumes decisions/protocols are real-time | Display source freshness and use sensible refresh intervals |
| Iframe cookies or IdP framing fail | Embedded first login breaks | Top-level authentication fallback; test supported browsers |
| GridStack and Svelte fight over DOM | Widget duplication/lifecycle bugs | Phase 0 prototype and a small, tested lifecycle wrapper |
| Mobile drag interferes with scrolling | Poor mobile usability | Explicit edit mode and handles; one-column mobile layout; touch tests |
| Multi-device layout writes conflict | Lost user configuration | Dashboard revision, transactional batches, conflict UI |
| SQLite lock/corruption or unsafe backup | Dashboard unavailable/data loss | Single replica, WAL/busy timeout, online backup and restore tests |
| Sensitive data leaks through caches/logs | Privacy/security incident | Static-only service worker, memory-only private cache, redaction, security tests |
| Token exchange trust is too broad | Dashboard can mint unintended downstream tokens | Exact provider trust, target application policies, minimal scopes, documentation |
| Widget JSON schema evolves | Old dashboards break after upgrade | Settings version field and widget config migrations |
| Watchtower deploys an unverified release | Unexpected production regression | Tested CI release workflow, migration backups, controlled tagging and monitoring |

---

## 26. Future enhancements after the initial release

These should not delay the core delivery:

- Multiple named dashboards and dashboard templates.
- Native Nextcloud Dashboard companion panel.
- Nextcloud Forms adapter in addition to Polls.
- Optional Deck tasks, notifications, or unified search widgets.
- Server-sent events for efficient update hints.
- User-created links/text widgets with strict sanitization.
- Admin UI for managing the tool catalog and group mappings.
- Optional service health overview for administrators.
- Fine-grained offline read-only mode after a separate privacy design review.
- Shared/team dashboards with explicit ownership and permissions.
- Additional language catalogs beyond German.

---

## 27. Reference links and local sources

### Local project sources

- Dashboard target repository: `dashboard/`
- Deployment conventions: `iac/services/melde/compose.yml`
- Caddy/forward-auth: `iac/services/caddy-proxy/caddyfile`
- Authentik version/config: `iac/services/authentik/`
- Nextcloud deployment: `iac/services/nextcloud/docker-compose.yml`
- Bot API: `nextcloud-bot/app/controllers/api.py`
- Bot response models: `nextcloud-bot/app/services/external_api.py`
- Bot decisions: `nextcloud-bot/app/controllers/logbook.py`
- Bot protocols: `nextcloud-bot/app/controllers/protocols.py`
- Meldesystem auth: `meldesystem/meldesystem/auth.py`
- Meldesystem visibility/store: `meldesystem/meldesystem/store.py`
- Design system: `website/DESIGN.md`
- Design tokens: `website/src/styles/tokens.css`
- Website global styles: `website/src/styles/global.css`

### Upstream documentation consulted during planning

- Nextcloud OIDC authentication and bearer validation:  
  https://docs.nextcloud.com/server/stable/admin_manual/configuration_user/user_auth_oidc.html
- Nextcloud `user_oidc` README:  
  https://github.com/nextcloud/user_oidc
- Nextcloud External Sites:  
  https://docs.nextcloud.com/server/stable/admin_manual/configuration_server/external_sites.html
- Nextcloud Polls API:  
  https://github.com/nextcloud/polls/blob/main/docs/API_v1.0.md
- Nextcloud Mail OCS controllers:  
  https://github.com/nextcloud/mail/tree/main/lib/Controller
- Authentik token exchange:  
  https://docs.goauthentik.io/add-secure-apps/providers/oauth2/token_exchange/
- SvelteKit deployment/service workers:  
  https://svelte.dev/docs/kit/adapter-node  
  https://svelte.dev/docs/kit/service-workers
- GridStack API:  
  https://github.com/gridstack/gridstack.js
- Drizzle SQLite migrations:  
  https://orm.drizzle.team/docs/migrations

---

## 28. Definition of done for the plan itself

This plan is complete when the implementation team can determine:

- What belongs inside the one dashboard container.
- Which changes are required in other repositories.
- How Authentik authenticates both the dashboard and downstream user API calls.
- How every requested widget obtains, filters, caches, and displays its data.
- How dashboard configuration and responsive layouts are persisted.
- How standalone PWA and Nextcloud embedding handle private data and login.
- How the system is built, tested, deployed, backed up, and restored.

The next action is Phase 0 implementation work; no application code or deployment changes are implied by this document alone.
