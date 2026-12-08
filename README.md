# telegram-discord-bot

Mirrors posts from Telegram channels and Bluesky profiles into Discord channels.

- **Telegram:** [TDLib](https://core.telegram.org/tdlib) 1.8.71, Telegram's official client library, via [`tdl`](https://github.com/Bannerets/tdl) + `prebuilt-tdlib`
- **Bluesky:** [`@atproto/api`](https://github.com/bluesky-social/atproto/tree/main/packages/api), Bluesky's official SDK
- **Discord:** [discord.js](https://discord.js.org) v14
- **TypeScript**, ESM, Node 24. State in SQLite via built-in `node:sqlite` — no native modules to compile.

Either source can be used on its own. A Bluesky-only mirror needs no Telegram
credentials and no login step.

---

## Read this first

This section is about **Telegram only**. Bluesky mirroring is unauthenticated
public reads — there is no account, no session file, and nothing to protect.

**Telegram mirroring logs in as a real user account, not a bot.**

A Telegram *bot* can only read channels where it has been added as an administrator, and only a channel admin can add it. Since the point here is mirroring channels you merely follow, a bot token cannot work — and neither can `setWebhook`, which changes only *how* Bot API updates are delivered, not *which* ones you are eligible for. Reading third-party channels requires MTProto with a user account.

Three consequences:

1. **This is a "userbot".** Telegram may rate-limit or ban accounts whose automation looks abusive. This one is strictly read-only, never joins or leaves anything on its own, and always waits out `FLOOD_WAIT` in full. **Use a dedicated second account**, not your main one.
2. **The account must already have joined every channel you mirror.** The bot will not join them for you.
3. **The session directory is a credential.** `TD_DATABASE_DIR` holds a logged-in Telegram session. It is gitignored — keep it that way, and treat a backup of it like a password.

## What it does

Both sources:

| | |
|---|---|
| Text posts | The text is the message body (full chat width, so tables stay readable); a small embed under it carries the channel or account name linked to the original post, the timestamp and any image |
| Long posts | Split across multiple messages (2000 characters each) at paragraph boundaries, nothing truncated; the embed sits under the last one |
| Mentions and links | `@everyone`/`@here`/user and role mentions in a post never ping, and links are wrapped so Discord does not add its own preview |
| Media | Downloaded from the source and re-uploaded to Discord, so it survives upstream deletion |
| Files over the upload limit | Not uploaded; a note plus a link to the original is posted instead |
| Unknown content types | Posted as a short stub with a permalink, never silently dropped |
| Accent colour | Telegram blue or Bluesky blue, so mixed channels are easy to read |

Telegram only:

| | |
|---|---|
| Photos, video, documents, audio, voice, stickers | Re-uploaded |
| Albums (media groups) | Reassembled into a single Discord message |
| Polls | Question and options rendered as text |
| Your own messages | Skipped by default; `includeOutgoing: true` mirrors them too |

Bluesky only:

| | |
|---|---|
| Images | Up to 4 per post (or up to 20 in a gallery), re-uploaded from the CDN |
| Shortened links | Expanded back to the full URL — Bluesky stores a truncated URL in the post text and the real one in a facet |
| Quote posts | Rendered as a blockquote with the quoted author, text and permalink |
| Link cards | Rendered as a titled link plus the card thumbnail |
| Video | Thumbnail plus a "watch on Bluesky" link — Bluesky serves video as an HLS playlist, which Discord cannot host |
| Reposts | Skipped by default; `includeReposts: true` mirrors them with a 🔁 marker and the original author as the embed author |

Deliberately **not** included: edit mirroring, delete mirroring, and backfill of posts made while the bot was offline (beyond the one-time `seedCount` on a profile's first run). See [Extending](#extending).

---

## Setup

### 1. Install

This project uses **pnpm**, pinned via the `packageManager` field. If you don't have it:

```bash
corepack enable pnpm
```

```bash
pnpm install
```

`package-lock.json` and `yarn.lock` are gitignored on purpose — a second lockfile would drift from the one the Dockerfile and CI build from.

### 2. Telegram API credentials

**Skip this if you only want Bluesky.**

Go to <https://my.telegram.org> → **API development tools**, signed in as the dedicated account. Create an app and note the `api_id` and `api_hash`.

Bluesky needs no equivalent: reads go to the public AppView at
`https://public.api.bsky.app` unauthenticated.

### 3. Discord bot

At <https://discord.com/developers/applications>: **New Application** → **Bot** → **Reset Token** and copy it. No privileged gateway intents are needed — the bot only writes.

Invite it with the `bot` scope and these permissions: **View Channel**, **Send Messages**, **Embed Links**, **Attach Files**.

### 4. Configure

```bash
cp .env.example .env
```

Fill in `DISCORD_TOKEN`. Add `TG_API_ID` and `TG_API_HASH` only if you are mirroring
Telegram — startup fails with a pointed message if a Telegram route is configured
without them, and ignores them entirely if not.

### 5. Log in to Telegram

**Skip this if you only want Bluesky.**

```bash
pnpm run login
```

Enter the phone number, the code Telegram sends, and the 2FA password if the account has one. This writes the session into `TD_DATABASE_DIR` and only needs doing once.

### 6. Find your source IDs

**Bluesky:**

```bash
pnpm run resolve-bluesky ingress.com https://bsky.app/profile/bsky.app
```

Prints the DID, handle, display name and post count, plus a ready-to-paste route
block. Read-only and unauthenticated, so it works before anything else is set up.

Prefer the **DID** over the handle in `config.json`. Handles are domain names and do
change; the DID never does, and dedup plus the poll position key on whatever `actor`
says. A route configured with a handle keeps working, but renaming the account
resets its position (and re-seeds `seedCount` posts).

**Telegram:** `config.json` keys on the **numeric** chat id, not the `@username` — usernames can change, ids cannot. Two ways to get one:

**If you know the @username or t.me link:**

```bash
pnpm run resolve-chat RGNNTicker @IUENG https://t.me/somechannel
```

Prints the id, title, kind (channel / supergroup / bot), and whether the account has joined — plus a ready-to-paste route block. This works even for public chats you have **not** joined yet, so you can check an id before subscribing. It warns when you are not a member, because TDLib only delivers updates for chats the account is actually in.

**To browse everything the account can see:**

```bash
pnpm run list-chats
```

Lists every chat, channels first. **If a channel you want is missing, the account has not joined it** — join it in a Telegram client and re-run.

For a **private** channel (a `t.me/+hash` invite) there is no public username to resolve: join it first, then use `list-chats`.

Channel ids look like `-1001064978090` — a `-100` prefix on the internal id. Bot and user DMs are plain positive numbers such as `2122119958`. Both are valid in `config.json`.

### 7. Map sources to Discord

```bash
cp config.example.json config.json
```

```jsonc
{
  "maxUploadBytes": 10485760,   // 10 MiB (Discord free tier). Boost L2: 52428800. L3: 104857600.
  "albumWindowMs": 1500,        // how long to wait for the rest of a Telegram media group
  "routes": [
    {
      "source": "telegram",
      "label": "Example Channel",
      "telegramChatId": -1001234567890,
      "discordChannelId": "112233445566778899",
      "includeOutgoing": false      // optional, this is the default
    },
    {
      "source": "bluesky",
      "label": "Ingress",
      "actor": "ingress.com",     // handle, DID, or a bsky.app profile URL
      "discordChannelId": "112233445566778899",
      "filter": "posts_and_author_threads",   // optional, this is the default
      "includeReposts": false,                // optional, this is the default
      "seedCount": 3                          // optional, this is the default
    }
  ]
}
```

`source` may be omitted on a Telegram route — routes written before Bluesky support
keep working unchanged.

Get the Discord channel id with Developer Mode → right-click a channel → **Copy
Channel ID**. Several sources may point at the same Discord channel; each source may
appear only once.

**Telegram route options:**

| Key | Default | Meaning |
|---|---|---|
| `telegramChatId` | — | Numeric chat id. Channels are `-100`-prefixed negatives; bot and user DMs are plain positives |
| `includeOutgoing` | `false` | Also mirror messages **the logged-in account sends** in this chat. Mainly for DM routes — the default mirrors only what the other side sends, which is half a conversation. Both directions carry the chat name as the embed author, so they are not distinguished in Discord |

Sending still never happens from here: `includeOutgoing` only stops the mirror from
discarding your own messages when they arrive as updates, whichever device you sent
them from. Messages sent while the bot was down are not backfilled.

**Bluesky route options:**

| Key | Default | Meaning |
|---|---|---|
| `actor` | — | Handle (`ingress.com`), DID, or `https://bsky.app/profile/<actor>` |
| `filter` | `posts_and_author_threads` | Also accepts `posts_no_replies` (top-level posts only) or `posts_with_replies` (including replies to other people) |
| `includeReposts` | `false` | Mirror reposts, marked 🔁, with the original author as the embed author |
| `seedCount` | `3` | Posts to mirror the **first time** a profile is seen, newest-first. `0` starts silent. Everything older is skipped permanently |

`seedCount` applies once per profile, ever. It exists so a new mirror visibly works
without dumping a whole backlog into a live channel — the position is then recorded
and only newer posts are mirrored, across restarts and redeploys.

### 8. Run

```bash
pnpm run dev
```

---

## Deploying with Docker

[docker-compose.yml](docker-compose.yml) pulls the prebuilt image published by CI — it does not build locally:

```yaml
image: ghcr.io/emansih/telegram-discord-mirror:latest
```

Two things matter for a Windows-dev → Linux-deploy split:

1. **Dependencies are installed inside the image.** `prebuilt-tdlib` picks a platform-specific binary at install time, so a `node_modules` built on Windows would put `tdjson.dll` inside a Linux container. `.dockerignore` excludes `node_modules` so this cannot happen by accident.
2. **The session lives on a volume.** `TD_DATABASE_DIR` is bind-mounted from `./td-session`, so the login survives restarts and image updates. Note the leading `./` — without it Docker uses a named volume instead and ignores that folder.

Put `.env` and `config.json` on the host next to `docker-compose.yml` — both are gitignored, so they never ship inside the image. Then authorise once, interactively, because Telegram needs to send you a code:

```bash
docker compose run --rm bot pnpm run login:docker
```

**This login step is required before the first `docker compose up -d`.** A fresh
`td-session` directory has no account in it, and the bot exits with *"Telegram session is
not authorized"*. Use `login:docker`, not `login` — the latter runs through `tsx`,
which is a devDependency and is absent from the production image.

Then start it detached:

```bash
docker compose up -d
```

### Moving an existing session

Instead of logging in again on the server, an already-authorised session can be copied
across — it is just a directory, and it is portable between Windows and Linux.

**Stop every instance first.** TDLib holds an exclusive lock on `td.binlog` and writes
to it continuously; copying a live one gives you a torn file.

The only file that matters is **`td.binlog`** — it holds the auth key. `db.sqlite*` is a
rebuildable cache and `files/` is downloaded media; both can be skipped.

Copy it straight into the bind-mounted directory beside `docker-compose.yml`:

```bash
scp td-data/td.binlog user@server:/path/to/deploy/td-session/td.binlog
```

Then make it writable by the container's user:

```bash
chown -R 1000:1000 td-session mirror-state
```

The `chown` matters: the image runs as the unprivileged `node` user (uid 1000), and
TDLib needs **write** access to `td.binlog`. A root-owned copy is readable but not
writable, so TDLib falls back to an empty session and reports "not authorized" — the
same symptom as never having logged in.

```bash
docker compose up -d
```

To verify what the container actually sees:

```bash
docker compose run --rm --entrypoint sh bot -c 'id && ls -la /data/td'
```

`td.binlog` should be listed and owned by uid 1000.

> **The leading `./` in the compose mounts is load-bearing.** `./td-session:/data/td` is
> a bind mount to the directory beside the compose file; `td-session:/data/td` — no dot —
> is a *named volume* that Docker manages elsewhere and that silently ignores any
> same-named folder you created. That mistake looks exactly like never having logged in.

Three cautions:

- **`td.binlog` is a credential.** Anyone holding it is logged into that Telegram account. Move it over SSH, delete the copy afterwards, and never commit it or bake it into an image.
- **Do not run both copies at once.** Two mirrors on one account means every post lands in Discord twice, and the two binlogs diverge.
- Logging in fresh on the server is usually cleaner: it registers a *separate* device you can revoke independently from Telegram → Settings → Devices, and nothing sensitive crosses the network.

```bash
docker compose logs -f bot
```

The session persists across `docker compose restart` and `docker compose up -d` from then on.

To build from local source instead — useful when testing a change before pushing — override the image:

```bash
docker compose build && docker compose up -d
```

...after adding `build: .` back alongside `image:` in the compose file.

---

## Continuous delivery

[.github/workflows/docker.yml](.github/workflows/docker.yml) builds and publishes the image on every push to `main` (and on demand from the Actions tab).

It pushes to **GitHub Container Registry**, which needs no secrets — the built-in `GITHUB_TOKEN` handles authentication. Two tags per build:

| Tag | Use |
|---|---|
| `ghcr.io/emansih/telegram-discord-mirror:latest` | Always the newest build of `main` |
| `ghcr.io/emansih/telegram-discord-mirror:sha-<short>` | Immutable — pin deployments to this |

The Dockerfile runs `pnpm install --frozen-lockfile` and `tsc`, so a dependency or type error fails the workflow. The image is a build gate as well as an artifact.

### Updating a running deployment

`pull_policy: always` means `up -d` fetches the newest `:latest` rather than reusing a stale local copy:

```bash
docker compose up -d
```

The `login:docker` step is still a one-off — the session lives in `./td-session` on the host, so a new image does not invalidate it.

To freeze a known-good build, pin the immutable tag instead of `:latest`:

```yaml
image: ghcr.io/emansih/telegram-discord-mirror:sha-1a2b3c4
```

**GHCR packages are private by default**, so the first pull on the server will 401 unless you either make the package public (repo → Packages → the package → Package settings → Change visibility) or authenticate with a personal access token carrying `read:packages`:

```bash
echo "$GITHUB_PAT" | docker login ghcr.io -u emansih --password-stdin
```

### Variations

- **arm64 (Graviton, Pi, Ampere):** add `platforms: linux/amd64,linux/arm64` to the build step. Both `prebuilt-tdlib` and `tdl` ship arm64 glibc binaries, so it works — but the arm64 leg builds under QEMU emulation and is much slower.
- **Docker Hub instead of GHCR:** set `REGISTRY: docker.io`, change `images:` to `<user>/telegram-discord-mirror`, and give `login-action` `username: ${{ secrets.DOCKERHUB_USERNAME }}` / `password: ${{ secrets.DOCKERHUB_TOKEN }}`.
- **Skip rebuilds for docs-only commits:** add `paths-ignore: ['**.md']` under `on.push`.

---

## How it works

```
TDLib update  ─┐
               ├─► normalize ─► dedup claim ─► album buffer ─► per-channel queue ─► Discord
Bluesky poll  ─┘
```

Both sources produce `MirrorMessage`; everything downstream of that is shared.

| File | Role |
|---|---|
| [src/types.ts](src/types.ts) | `MirrorMessage`, `MirrorSource`, `MediaFetcher` — the seam every source implements |
| [src/media.ts](src/media.ts) | Filename sanitizing and image sniffing, shared by both normalizers |
| [src/telegram/client.ts](src/telegram/client.ts) | TDLib setup, auth guard, chat priming, update stream |
| [src/telegram/normalize.ts](src/telegram/normalize.ts) | TDLib message → `MirrorMessage` |
| [src/telegram/media.ts](src/telegram/media.ts) | Bounded TDLib download, size guard, cleanup |
| [src/bluesky/client.ts](src/bluesky/client.ts) | Unauthenticated `AtpAgent`, profile priming, the poll loop and watermark |
| [src/bluesky/normalize.ts](src/bluesky/normalize.ts) | Feed item → `MirrorMessage`, embed views, link-facet expansion |
| [src/bluesky/media.ts](src/bluesky/media.ts) | Bounded HTTPS fetch into the staging dir |
| [src/discord/client.ts](src/discord/client.ts) | Login, channel resolution, permission preflight |
| [src/discord/publisher.ts](src/discord/publisher.ts) | Message body, attribution embed and attachment rendering within Discord's limits |
| [src/mirror/albums.ts](src/mirror/albums.ts) | Media-group reassembly (Telegram only in practice) |
| [src/mirror/queue.ts](src/mirror/queue.ts) | Per-channel serial delivery with retry |
| [src/mirror/router.ts](src/mirror/router.ts) | Routing + the delivery pipeline |
| [src/db.ts](src/db.ts) | `seen_posts` dedup + id map, `source_state` poll watermark |

A few decisions worth knowing:

- **Live-only.** Telegram captures `startedAt` before subscribing and drops anything older, because TDLib replays cached messages on connect. Bluesky records a watermark instead — see below.
- **Priming is mandatory.** TDLib only emits updates for chats it has loaded, so `loadChats` plus a `getChat` per route runs at startup; skipping it produces the confusing failure where the client connects cleanly and no message ever arrives. Bluesky's equivalent resolves each handle to a DID and proves the profile exists.
- **Bluesky needs a *persisted* watermark, Telegram does not.** TDLib replays a cache, so an in-memory mark suffices. A poller has no replay: without `source_state` on disk, every restart would re-post everything published since the process started. The watermark also outlives the 7-day dedup retention, which is what keeps long downtime safe.
- **The routing key for Bluesky is the DID**, resolved at startup — never the configured handle, because handles are mutable.
- **Dedup is per post**, claimed before album buffering, so a Telegram reconnect that redelivers an album cannot re-post it and an overlapping poll cannot re-post a dispatched post.
- **Ordering** is preserved per Discord channel by a serial queue; separate channels still run concurrently. Bluesky emits oldest-first so Discord order matches posting order.
- **Permalinks.** `getMessageLink` builds `t.me` links, because TDLib message ids are the server id shifted left by 20 bits and cannot be concatenated. Bluesky links are plain string composition from the AT-URI record key.
- **Media is always re-uploaded, never hot-linked.** Bluesky hands back CDN URLs that could be embedded directly, which would be less code — but a mirror whose images vanish when the upstream post is deleted is not a mirror.

---

## Verifying

```bash
pnpm test
```

205 checks over rendering and album merging, both normalizers, album-collector
timing, filename sanitizing, the SQLite dedup and legacy migration, and the Bluesky
poll's cold-start and watermark behaviour. The Bluesky normalizer runs against real
`getAuthorFeed` responses captured in [test/fixtures](test/fixtures), so every embed
branch is exercised by real data rather than by shapes invented to match the code.
No network and no Discord connection.

Then work through this after first run:

| Case | Expected |
|---|---|
| Plain text post | Text as the message body, with a small embed under it (source name as linked author, timestamp) |
| Post over 2000 chars | Split across messages, nothing lost; only the last carries the embed |
| Single photo + caption | One message: caption as the body, image inline in the embed |
| Telegram album of 3–5 photos | **One** Discord message, all images, caption once |
| Bluesky post with 4 images | **One** Discord message, all four attached |
| Document over the limit | No upload; "over the limit" note plus a working link |
| Media with no caption | Just the embed and image, no body, no crash |
| Sticker | Posted as a file (`.tgs` is Lottie JSON and will not render — expected) |
| Poll | Question and options as readable text |
| Bluesky quote post | Blockquote naming the quoted author, with its permalink |
| Bluesky link card | Titled link plus the card thumbnail |
| Bluesky video | Thumbnail plus a "Watch video on Bluesky" link |

Resilience:

- Restart mid-run → Telegram messages sent while down are **not** mirrored (live-only); Bluesky picks up from its watermark and does not re-post the seed.
- Restart twice in a row → no duplicates from either source, and no second seeding.
- Drop the network for a minute → TDLib reconnects on its own; a failed Bluesky poll leaves the watermark alone and retries with backoff.
- Point a route at a channel the bot cannot post in → that route is skipped with a loud banner naming the channel and the missing permission, and the others keep running.

---

## Extending

The pieces left out are all small additions, and the schema already accommodates them:

- **Edit mirroring** — handle `updateMessageEdited`; `seen_posts` already stores the Discord message id to edit.
- **Delete mirroring** — handle `updateDeleteMessages`, same lookup.
- **Telegram backfill** — record the last mirrored message id per channel and fetch newer ones at startup before subscribing. Bound it, or a long outage will flood Discord. Bluesky already works this way via `source_state`.
- **Formatting** — `formatText()` in [src/telegram/normalize.ts](src/telegram/normalize.ts) returns Telegram's plain text. Entity → Discord-markdown conversion of *inline* formatting goes there. (Telegram rich messages are the exception for block structure — tables, lists, quotes — which [src/telegram/richMessage.ts](src/telegram/richMessage.ts) renders as Discord markdown, without converting inline styling.) The Bluesky side deliberately expands *link* facets only, since those carry a URL the text does not.
- **Another source** — implement `MirrorSource` and a `MediaFetcher` from [src/types.ts](src/types.ts), add a route variant to `routeSchema`, a `SOURCE_STYLE` entry, and wire it in `main()`. Nothing under `discord/` or `mirror/` should need touching.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `Telegram session is not authorized` | Run `pnpm run login` (or `login:docker` in the container). |
| `TG_API_ID ... must be set because config.json contains at least one Telegram route` | Add the credentials, or drop the Telegram routes to run Bluesky-only. |
| Starts cleanly but nothing Telegram mirrors | The account has not joined the channel, or the id is wrong. Re-run `pnpm run list-chats`. |
| Telegram DM mirrors only the other side | Expected. Set `"includeOutgoing": true` on that route to mirror your own messages too. |
| `None of the configured channels could be loaded` | Same as above, for every route. |
| `None of the ... Bluesky profile(s) could be resolved` | Bad `actor`. Check it with `pnpm run resolve-bluesky <handle>`. |
| Bluesky route is quiet | Expected — nothing is posted until the account posts again. `seedCount` only ever applies on a profile's first run. Set `LOG_LEVEL=debug` to see each poll. |
| Bluesky re-seeded after a config edit | The `actor` string changed, which changes the state key. Use the DID so this cannot happen. |
| Bluesky video posts only a thumbnail | Expected. Bluesky serves video as an HLS playlist, which Discord cannot host; the post carries a watch link. |
| `missing permission(s)` at startup | Grant the bot View Channel, Send Messages, Embed Links, Attach Files in that channel. |
| Files never upload | `maxUploadBytes` is above what your server allows. Free tier is 10 MiB. |
| `tdjson.dll` errors in Docker | Host `node_modules` leaked into the image. Confirm `.dockerignore` lists `node_modules` and rebuild with `--no-cache`. |
