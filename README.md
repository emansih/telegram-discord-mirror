# telegram-discord-bot

Mirrors posts from a list of Telegram channels into Discord channels.

- **Telegram:** [TDLib](https://core.telegram.org/tdlib) 1.8.66, Telegram's official client library, via [`tdl`](https://github.com/Bannerets/tdl) + `prebuilt-tdlib`
- **Discord:** [discord.js](https://discord.js.org) v14
- **TypeScript**, ESM, Node 24. State in SQLite via built-in `node:sqlite` — no native modules to compile.

---

## Read this first

**This logs in as a real Telegram user account, not a bot.**

A Telegram *bot* can only read channels where it has been added as an administrator, and only a channel admin can add it. Since the point here is mirroring channels you merely follow, a bot token cannot work — and neither can `setWebhook`, which changes only *how* Bot API updates are delivered, not *which* ones you are eligible for. Reading third-party channels requires MTProto with a user account.

Three consequences:

1. **This is a "userbot".** Telegram may rate-limit or ban accounts whose automation looks abusive. This one is strictly read-only, never joins or leaves anything on its own, and always waits out `FLOOD_WAIT` in full. **Use a dedicated second account**, not your main one.
2. **The account must already have joined every channel you mirror.** The bot will not join them for you.
3. **The session directory is a credential.** `TD_DATABASE_DIR` holds a logged-in Telegram session. It is gitignored — keep it that way, and treat a backup of it like a password.

## What it does

| | |
|---|---|
| Text posts | Rendered as an embed, author = channel name, linked to the original post |
| Long posts | Split across multiple embeds at paragraph boundaries, nothing truncated |
| Photos, video, documents, audio, voice, stickers | Downloaded from Telegram and re-uploaded to Discord |
| Albums (media groups) | Reassembled into a single Discord message |
| Files over the upload limit | Not uploaded; a note plus a `t.me` link is posted instead |
| Polls | Question and options rendered as text |
| Other content types | Posted as a short stub with a permalink, never silently dropped |

Deliberately **not** included: edit mirroring, delete mirroring, and backfill of messages posted while the bot was offline. See [Extending](#extending).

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

Go to <https://my.telegram.org> → **API development tools**, signed in as the dedicated account. Create an app and note the `api_id` and `api_hash`.

### 3. Discord bot

At <https://discord.com/developers/applications>: **New Application** → **Bot** → **Reset Token** and copy it. No privileged gateway intents are needed — the bot only writes.

Invite it with the `bot` scope and these permissions: **View Channel**, **Send Messages**, **Embed Links**, **Attach Files**.

### 4. Configure

```bash
cp .env.example .env
```

Fill in `TG_API_ID`, `TG_API_HASH`, and `DISCORD_TOKEN`.

### 5. Log in to Telegram

```bash
pnpm run login
```

Enter the phone number, the code Telegram sends, and the 2FA password if the account has one. This writes the session into `TD_DATABASE_DIR` and only needs doing once.

### 6. Find your channel IDs

`config.json` keys on the **numeric** chat id, not the `@username` — usernames can change, ids cannot. Two ways to get one:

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

### 7. Map channels to Discord

```bash
cp config.example.json config.json
```

```jsonc
{
  "maxUploadBytes": 10485760,   // 10 MiB (Discord free tier). Boost L2: 52428800. L3: 104857600.
  "albumWindowMs": 1500,        // how long to wait for the rest of a media group
  "routes": [
    {
      "label": "Example Channel",
      "telegramChatId": -1001234567890,
      "discordChannelId": "112233445566778899"
    }
  ]
}
```

Routes key on the **numeric** Telegram chat id — usernames can change, ids cannot. Get the Discord channel id with Developer Mode → right-click a channel → **Copy Channel ID**. Several Telegram channels may point at the same Discord channel; each Telegram channel may appear only once.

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
TDLib update ──► filter ──► normalize ──► dedup claim ──► album buffer ──► per-channel queue ──► Discord
```

| File | Role |
|---|---|
| [src/telegram/client.ts](src/telegram/client.ts) | TDLib setup, auth guard, chat priming, update stream |
| [src/telegram/normalize.ts](src/telegram/normalize.ts) | TDLib message → `MirrorMessage` |
| [src/telegram/media.ts](src/telegram/media.ts) | Bounded media download, size guard, cleanup |
| [src/discord/client.ts](src/discord/client.ts) | Login, channel resolution, permission preflight |
| [src/discord/publisher.ts](src/discord/publisher.ts) | Embed and attachment rendering within Discord's limits |
| [src/mirror/albums.ts](src/mirror/albums.ts) | Media-group reassembly |
| [src/mirror/queue.ts](src/mirror/queue.ts) | Per-channel serial delivery with retry |
| [src/mirror/router.ts](src/mirror/router.ts) | Routing + the delivery pipeline |
| [src/types.ts](src/types.ts) | `MirrorMessage`, the seam between the two halves |

A few decisions worth knowing:

- **Live-only.** `startedAt` is captured before subscribing and anything older is dropped, because TDLib replays cached messages on connect.
- **Chat priming is mandatory.** TDLib only emits updates for chats it has loaded, so `loadChats` plus a `getChat` per route runs at startup. Skipping it produces the confusing failure where the client connects cleanly and no message ever arrives.
- **Dedup is per Telegram message**, claimed before album buffering, so a reconnect that redelivers an album cannot re-post it.
- **Ordering** is preserved per Discord channel by a serial queue; separate channels still run concurrently.
- **`getMessageLink`** builds `t.me` permalinks. TDLib message ids are the server id shifted left by 20 bits, so links cannot be built by string concatenation.

---

## Verifying

Work through this after first run:

| Case | Expected |
|---|---|
| Plain text post | Embed, channel name as author, text as description |
| Post over 4096 chars | Split across embeds, nothing lost |
| Single photo + caption | One message, image inline in the embed |
| Album of 3–5 photos | **One** Discord message, all images, caption once |
| Document under the limit | Uploaded as an attachment |
| Document over the limit | No upload; "over the limit" note plus a working `t.me` link |
| Media with no caption | Embed with no description, no crash |
| Sticker | Posted as a file (`.tgs` is Lottie JSON and will not render — expected) |
| Poll | Question and options as readable text |

Resilience:

- Restart mid-run → messages sent while down are **not** mirrored (live-only), and nothing is double-posted.
- Drop the network for a minute → TDLib reconnects on its own, with no duplicates.
- Point a route at a channel the bot cannot post in → a startup error naming the channel and the missing permission.

---

## Extending

The pieces left out are all small additions, and the schema already accommodates them:

- **Edit mirroring** — handle `updateMessageEdited`; the `seen` table already stores the Discord message id to edit.
- **Delete mirroring** — handle `updateDeleteMessages`, same lookup.
- **Backfill** — record the last mirrored message id per channel and fetch newer ones at startup before subscribing. Bound it, or a long outage will flood Discord.
- **Formatting** — `formatText()` in [src/telegram/normalize.ts](src/telegram/normalize.ts) currently returns Telegram's plain text. Entity → Discord-markdown conversion goes there and nowhere else.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `Telegram session is not authorized` | Run `pnpm run login` (or `login:docker` in the container). |
| Starts cleanly but nothing mirrors | The account has not joined the channel, or the id is wrong. Re-run `pnpm run list-chats`. |
| `None of the configured channels could be loaded` | Same as above, for every route. |
| `missing permission(s)` at startup | Grant the bot View Channel, Send Messages, Embed Links, Attach Files in that channel. |
| Files never upload | `maxUploadBytes` is above what your server allows. Free tier is 10 MiB. |
| `tdjson.dll` errors in Docker | Host `node_modules` leaked into the image. Confirm `.dockerignore` lists `node_modules` and rebuild with `--no-cache`. |
