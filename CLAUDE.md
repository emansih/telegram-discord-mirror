# CLAUDE.md

Agent-facing notes for this repo. [README.md](README.md) is the user-facing setup guide —
this file is the hard-won stuff: why things are the way they are, and the traps that cost
real debugging time. Read it before changing anything under `src/`.

## What this is

Mirrors posts from Telegram channels **and Bluesky profiles** into Discord channels.
TypeScript, ESM, Node 24. Either source works alone.

- **Telegram:** TDLib 1.8.71 via `tdl` v8 + `prebuilt-tdlib` (+ `tdlib-types` aliased, see below)
- **Bluesky:** `@atproto/api` v0.33.3 — Bluesky's own SDK, ESM-only, `engines: node >=22`
- **Discord:** discord.js v14
- **State:** `node:sqlite` (built in — deliberately no native module to compile)
- **Package manager:** pnpm 10.6.2, pinned via `packageManager`. `package-lock.json` and `yarn.lock` are gitignored so a stray `npm install` cannot create a second, drifting lockfile.
- **Deploy:** GHCR image `ghcr.io/emansih/telegram-discord-mirror`, built by CI on push to `main`, pulled by `docker-compose.yml`. Repo is `emansih/telegram-discord-mirror` (note: differs from this directory's name, and the image name derives from the *repo*).

## The founding constraint — do not "simplify" this to the Bot API

The owner is **not an administrator of the source channels**. A Telegram *bot* only
receives messages from channels where it is a member, and only a channel admin can add
it. `setWebhook` changes *how* Bot API updates are delivered, never *which* ones you are
eligible for — so no bot-token design can ever read these channels.

Hence MTProto with a **real user account** (a "userbot"). Consequences that must be kept:

- Strictly read-only. Never join, leave, post, or mark-read. Always honour `FLOOD_WAIT` in full — hammering through it is what escalates to an account ban.
- The account must already have joined a chat for TDLib to deliver its updates.
- `TD_DATABASE_DIR` (`td.binlog`) **is a credential** — a full login to that account. Gitignored; keep it that way.

None of this applies to Bluesky. Reads go to the **public AppView**
(`https://public.api.bsky.app`) unauthenticated: no app password, no session
directory, nothing on disk that is a credential, no ban risk. If you find yourself
adding Bluesky auth, stop — `getAuthorFeed`, `getProfile` and the image CDN are all
public, and a login would only add a secret to protect.

### On "use the official SDK"

Three different answers, so check which platform is being discussed:

- **Telegram → TDLib is genuinely Telegram's own.** Already used.
- **Bluesky → `@atproto/api` is genuinely Bluesky's own** (`bluesky-social/atproto`, MIT). Already used. Prefer its generated namespaces and `isView`-style guards over hand-rolled `$type` string comparisons.
- **Discord → there is no official SDK.** discord.js is third-party and Discord publishes no bot SDK at all. Don't go hunting for one; it doesn't exist.

## Deliberate product decisions — don't "fix" these

Each was an explicit owner choice. Re-adding any of them is a regression.

| Decision | Notes |
|---|---|
| **Live-only, no backfill** | Telegram: `startedAt` is captured *before* subscribing; anything older is dropped, because TDLib replays cached messages on connect. Bluesky: a persisted watermark, plus a one-time `seedCount` (default 3) on a profile's first run — an explicit owner choice so a new mirror visibly works without dumping a backlog. |
| **No edit or delete mirroring** | `seen` already stores the Discord message id, so adding either is ~one handler. Not wanted yet. |
| **Plain bot messages; body in `content`, embed for attribution only** | One bot identity (no webhooks). The post body goes in message **content** (2000-char slices, one message each, `chunk()` is fence-aware); the embed carries only the linked author name, avatar, accent colour, timestamp and the first image, and rides on the *last* content message. Why: an embed is capped at ~520px wide, which wrapped and wrecked fenced tables (the real RGNNticker/9174 post); content uses the full chat width. Consequences, all in `publisher.ts` and source-agnostic: **every message carries `allowedMentions: {parse: [], repliedUser: false}`** (content can ping where embed text could not — the router passes it through), and **links are wrapped** (`<url>`, `[t](<url>)`) outside code so Discord does not unfurl its own preview under ours (`SuppressEmbeds` is not an option: it would hide our embed too). |
| **No "Mirrored from Telegram" footer** | Explicitly removed. The timestamp remains and renders in the same strip. A smoke check asserts no embed carries a footer. |
| **Skip unusable routes, don't fail startup** | Changed *from* fail-fast after it kept working routes offline. `resolveDestinations` returns `{destinations, unusable}` and throws only if **nothing** is usable. |
| **`formatText()` is a stub** | Returns Telegram's plain text. Entity → Discord-markdown conversion was declined; that function is the single place it would go. |
| **Bluesky reposts are skipped by default** | `includeReposts: false`. The code path exists and is tested; it is off because the owner wanted an announcement feed, not a timeline. |
| **Bluesky link facets *are* expanded** | Not a contradiction of `formatText()` being a stub. Telegram entities carry *formatting* (cosmetic); Bluesky link facets carry the **real URL**, which the post text only holds in truncated form. The survey found 42 such links in 168 posts — leaving them alone mirrors visibly broken links. Formatting is still not converted. |
| **Telegram rich-message *structure* is rendered as Discord markdown** | Analogous to the Bluesky link-facet row. A `messageRichMessage` carries *block structure* (headings, lists, quotes, preformatted text, tables), not just inline styling, and tables and lists are unreadable once flattened to bare text. So blocks become bold headers, `•`/numbered/`[ ]` list items, `> ` quotes and fenced code blocks (tables aligned monospace). Inline formatting (bold/italic/etc. *inside* RichText) is still **not** converted and `formatText()` remains a stub. Two narrow exceptions inside fences only: links drop to their text, and strikethrough is overstruck with U+0336 so a corrected value (`25` → `20`) does not read as `25 20`. |
| **Media is re-uploaded, never hot-linked** | Bluesky hands back CDN URLs that `setImage()` would accept directly, which would be less code and no staging dir. Rejected: a mirror whose images disappear when the upstream post is deleted is not a mirror, and only one image per embed can be referenced by URL. |

## Architecture

```
TDLib update  ─┐
               ├─► normalize → dedup claim → album buffer → per-channel queue → Discord
Bluesky poll  ─┘
```

`src/types.ts` is the seam. Three interfaces matter:

- **`MirrorMessage`** — what every source produces and `discord/` consumes.
- **`MirrorSource`** — `prime()` / `onMessage()` / `start()` / `close()`. Both sources implement it and `index.ts` treats them identically.
- **`MediaFetcher`** — `download()` / `cleanup()`. `MirrorMedia.locator` is a union (`{via:'tdlib',fileId}` | `{via:'url',url}`) and the router picks the fetcher by `message.source`.

**Nothing under `discord/` or `mirror/` may import a source library's type.** That is
what keeps a source addition or swap confined to its own directory. Both were violated
before Bluesky (`discord/publisher.ts` imported from `telegram/media.ts`;
`RouterOptions` held a live `TdlClient`) and are now clean — keep them that way.

- Identity on the seam is `source` + `sourceId` + `postId`, all strings. Telegram: chat id / message id. Bluesky: **DID** / AT-URI.
- `ordinal` exists *only* to sort album parts. `albumId` **absent** means standalone; TDLib's `'0'` sentinel is translated in `normalize()`, not carried through.
- Dedup is claimed **per post, before album buffering** (`index.ts`), because "have I handled this post" is per-part. A TDLib reconnect that redelivers an album cannot re-post it, and an overlapping poll cannot re-post a dispatched post. One shared intake closure serves both sources — don't duplicate it per source.
- The send queue is keyed by **Discord channel**, so routes sharing a channel share a queue. Ordering is preserved; a slow media download can delay a later message behind it.
- `resolveDestinations` takes `RouteTarget` (`label` + `discordChannelId`), not `Route`. Deliberate: it makes "the Discord layer knows nothing about sources" structural rather than incidental.

## TDLib traps

1. **You must prime the chat list or no updates ever arrive.** `loadChats` + a `getChat` per route at startup. Skipping it gives the worst failure mode there is: connects cleanly, logs no error, mirrors nothing forever.
2. **Message ids are the server id shifted left by 20 bits.** You cannot build a `t.me` link by concatenation. Use `getMessageLink` — it's an offline call.
3. **`getMessageLink` rejects private chats** ("available only for messages in supergroups and channel chats"). Bot-DM routes simply have no permalink; handled by omitting the embed author URL.
4. **Fatal startup errors arrive on the `error` event, not as a rejected `invoke`.** `tdl` *throws* on an `error` event with no listener, so one is attached in `createTdlClient` (at `debug` level — `ensureAuthorized` and `TelegramSource.start` do the user-facing reporting). `ensureAuthorized` races the auth check against that event **and a wall-clock timeout**; without the timeout a wedged TDLib left the process alive, silent, and never exiting.
5. **One process per `TD_DATABASE_DIR`.** Exclusive lock on `td.binlog`. `translateStartupError` turns the raw lock message into something actionable — it reads like corruption otherwise.
6. **`getChatHistory` serves the local cache first** and returns fewer rows than `limit`. To survey history you must page with `from_message_id` set to the last id. A single call typically returns *one* message.
7. **`media_album_id` is a string**; `'0'` means not part of an album.
8. `downloadFile` with `synchronous: true` resolves only once the transfer completes — avoids an `updateFile` state machine. Always bound it with a timeout and `cancelDownloadFile` on expiry.
9. Chat ids: channels are `-100`-prefixed negatives; bot/user DMs are plain positives. Both are valid routes.
10. **`messageRichMessage` (TDLib ≥ 1.8.71 types; needs `prebuilt-tdlib` / types `0.1008071.0`)** is Telegram's rich/community editor content. It is *not* `formattedText`: `content.message.blocks` is a `PageBlock` tree (paragraphs, headers, lists, quotes, preformatted, tables, media blocks) of `RichText`. `src/telegram/richMessage.ts` renders it as Discord markdown (structure only; inline formatting is not converted, same as `formatText()`; links outside fences become `[text](url)`). Tables render as a fenced monospace block: header rule row, per-cell alignment, colspan spread across columns, rowspan carried down, widths from `displayWidth()` (CJK/emoji = 2, combining marks/ZWJ = 0, so custom-emoji cells align). Every fenced block is capped at ~3800 chars with a `…(N more rows|lines)` line *inside* the fence (re-applied after quote prefixing); rows wider than 100 chars fall back to unfenced `a | b` lines with leading markdown escaped; literal ``` in cell text is neutralised. The publisher's `chunk()` (2000-char content slices) is fence-aware: a split inside a fence closes and reopens it, and a fence that fits whole in a fresh message starts one instead of being split, so a ~1900-char table is never cut and a table larger than one message spans two with balanced fences. The 100-char wide-row fallback is unchanged: content is full width, but ~100 columns is still about what desktop shows without wrapping. `normalize()` extracts top-level and collage/slideshow/cover photo, video and animation blocks as ordinary tdlib attachments (the block's placeholder is dropped, its caption kept); blocks with no file keep a `[photo]` placeholder. If `is_full` is false TDLib sent a truncated copy: `getFullRichMessage` is **not** called, a `…` line is appended instead. Empty result → `unsupported: 'RichMessage'`. `test/fixtures/rich-messages.ts` holds trimmed captures of two real posts (RGNNticker/9174, IUENG/7485); the other tests use synthetic fixtures. Don't fetch posts over TDLib from a script while the mirror runs: a second session risks `AUTH_KEY_DUPLICATED` against the production login.

## Bluesky / atproto traps

1. **The SDK's `isView` guards do not work on `unknown`.** `$TypedObject<V, Id, Hash>` collapses to bare `{ $type }` when `V` has no known `$type`, so every field access after narrowing fails to compile. Narrowing must start from the real union — hence `type EmbedView = NonNullable<AppBskyFeedDefs.PostView['embed']>` in `bluesky/normalize.ts`. `recordWithMedia`'s inner `media` union is a subset of it, so the same type serves the recursive call.
2. **`asPredicate(validateRecord)` is the wrong tool for `PostView.record`.** It narrows correctly where `isRecord` (a `$type` sniff) leaves every field `unknown`, but it runs *full lexicon validation*: it rejects records whose blob refs are plain JSON rather than `BlobRef` instances (the XRPC client converts these via `jsonToLex`, raw `fetch` does not), and it would drop a whole post over an unrelated field the mirror never reads. `readPostRecord()` gates on `$type` and then requires only `text` and `createdAt`. **This cost a debugging round** — every fixture test failed at once.
3. **`app.bsky.embed.gallery` exists** and is easy to miss if you only remember `images`. Up to 20 items (soft limit 10 in clients) — more than Discord's 10-attachment cap, which `render()` already splits. Note its view image field is **`thumbnail`**, while `images#view` uses **`thumb`**.
4. **`createdAt` vs `indexedAt`.** `createdAt` is client-supplied and can be backdated; `indexedAt` is server-assigned and is what the feed pages by. Use `createdAt` for the embed timestamp, `indexedAt` for the watermark. For a repost the sort time is `reason.indexedAt`, not `post.indexedAt`.
5. **`date` on the seam is Unix *seconds*.** The publisher does `new Date(date * 1000)`; passing milliseconds renders the embed timestamp around the year 57000. There is a test for exactly this.
6. **Watermarks are stored as epoch ms, not the ISO string.** `indexedAt` has a variable number of fractional digits, so ISO strings do **not** compare lexicographically and a naive string `>` mis-orders.
7. **Video is an HLS `.m3u8` playlist**, not a file. `embed.video#view.playlist` cannot be uploaded to Discord. The thumbnail plus a watch link is the intended rendering — and it is deliberately *not* flagged `unsupported`, since nothing about the post is lost.
8. **Facet offsets count UTF-8 bytes**, not UTF-16 code units. `applyLinkFacets` works on a Buffer; slicing the JS string corrupts any post with an emoji before a link. The lexicon says so explicitly.
9. **`record.embed.images[].image.size` is the *original blob*, not the CDN file.** The AppView serves a smaller re-encode, so checking the blob size against `maxUploadBytes` would skip files that fit fine. `MirrorMedia.size` is left `0` and resolved from `Content-Length` — the same "unknown up front" path TDLib already needed.
10. **Route on the DID, never the handle.** Bluesky handles are domain names and change. `prime()` resolves `actor` → DID and `resolvedRoutes()` returns routes rekeyed to it; the Router must be built *after* priming for this reason. Keying dedup or the watermark on a handle silently resets both on rename.
11. **`reason` can be `reasonPin`, not just `reasonRepost`.** Test for `isReasonRepost` specifically, or a pinned post gets dropped as if it were a repost.
12. **A dropped repost must still advance the watermark**, or the same repost is re-examined on every poll forever.
13. **`getAuthorFeed`'s `limit` counts items before your filtering.** A cold start asking for exactly `seedCount` can come back all reposts and seed nothing, so it overshoots and slices afterwards.
14. The nested **`zod@3`** the SDK depends on coexists with this project's `zod@4` — separate pnpm resolutions, no conflict, just install weight. The SDK has **no install script**, so the audited `--ignore-scripts` property in the Dockerfile still holds.

## discord.js traps

1. **Never call `process.exit()` in a process that has created a discord.js client.** On Windows it trips a libuv assertion — `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 76` — because discord.js still holds a closing async handle. It crashes *while reporting a fatal error*, destroying the message you need. Reproduced with and without `destroy()`; `process.exitCode` + letting the loop drain exits cleanly. `index.ts` keeps one **unref'd** watchdog `process.exit` as a last resort if shutdown wedges. The TDLib-only scripts (`login`, `list-chats`, `resolve-chat`) do call `process.exit` and that is fine — tdl tolerates it, and a hung script is worse than a hard exit. Don't "consistency-fix" them.
2. The ready event is **`clientReady`**; `ready` is deprecated in 14.27.
3. **Channel overwrites beat guild-level grants.** An invite's `permissions=` integer sets the *role's* server-wide bits; a channel-level deny still wins. Use `permissionsFor()` for effective permissions (`permissionsFor(member)` and `permissionsFor(client.user)` agreed in testing).
4. **Managed-role name collisions.** If a role with the app's name already exists (e.g. from an older bot), Discord names the new one `MyBot2`. Overwrites naming the old role do **not** apply, and managed roles cannot be assigned manually — the only fix is an explicit overwrite for the new role. This cost a long debugging round; the error message now calls it out.
5. Limits enforced in `publisher.ts`: **2000 chars of `content` per message** (chunks include any fence close/reopen markers), 6000 across a message's embeds (the author name counts; the lone attribution embed is ≤256), 10 embeds, 10 attachments, and the upload cap applies to the **sum** of a message's attachments. The embed holds only the author (name ≤256, permalink url, icon), accent colour, timestamp and the first image — no description, no footer — and is attached to the last content message. Content is trimmed and never whitespace-only (Discord rejects it with 50006, which would abort the post; Bluesky text is not pre-trimmed). `chunk()` is quote-aware (`> ```` fences close and reopen with their prefix), only a bare ``` line closes a fence, and a hard cut backs up out of a `<https://…>` wrapper. The embed must never be empty — `authorName()` falls back to the platform name. Files travel in the same message as the embed that references them via `attachment://`; overflow files go in later messages, never earlier ones.
5a. **Content pings and unfurls.** Content (unlike embed text) honours `@everyone`/`<@id>`, so every `OutgoingMessage` carries `allowedMentions` and `router.ts` must pass it (and `content`) to `send()`. Bare URLs in content unfurl into Discord's own preview embed; `suppressLinkPreviews()` wraps them before chunking so lengths are final.
6. **`attachment://<name>` must match the attachment name exactly**, so `sanitizeFileName` in `src/media.ts` restricts filenames to `[A-Za-z0-9._-]`. Spaces or non-ASCII silently break the inline preview. It lives in a shared module precisely so both normalizers cannot drift on this.
7. `EmbedBuilder.setAuthor({ iconURL })` is where a source avatar goes. Bluesky supplies one; Telegram leaves `sourceIconUrl` unset and renders exactly as before.

## Toolchain traps

- **`tdlib-types` on npm is deprecated and version-drifted.** It is aliased in `package.json`: `"tdlib-types": "npm:@prebuilt-tdlib/types@0.1008071.0"`. That package is generated for exactly the bundled TDLib version. `tdl`'s own `.d.ts` does a bare `from 'tdlib-types'`, which is why the alias (not a plain dependency) is required. **Bump it in lockstep with `prebuilt-tdlib`.**
- **`--ignore-scripts` is safe and intentional in the Dockerfile.** Audited: across 54 production packages only `tdl` has an install script (`node-gyp-build`), and it resolves its prebuilt addon at *require* time. Verified by running TDLib against an install where scripts never ran. `node:24-bookworm-slim` has no C++ toolchain, so this removes the only path that could try to compile. pnpm 10 blocks dependency scripts by default anyway (`Ignored build scripts: esbuild, tdl`).
- **`prebuilt-tdlib` picks glibc vs musl at runtime**, parsing `/proc/self/exe`'s ELF interpreter — so lockfile `libc` filtering is irrelevant. Prebuilds exist for win32-x64, linux-x64/arm64 (glibc + musl), darwin.
- **Build output is `dist/src/…`, `dist/scripts/…` and `dist/test/…`** because `rootDir` is `.` with all three trees in `include`. `start` must point at `dist/src/index.js`, not `dist/index.js`. `test/` is not copied into the Docker image, so the image build simply compiles fewer files — no Dockerfile change needed.
- **`node --test` needs a glob, not a directory**, at least on Windows: `--test dist/test/` resolved the path as a module and died with `MODULE_NOT_FOUND`. The `test` script passes `"dist/test/**/*.test.js"`.
- `node:sqlite` is still flagged experimental → runtime uses `--no-warnings=ExperimentalWarning`. `node:sqlite` returns **null-prototype objects** from `.all()`/`.get()`, so `assert.deepStrictEqual` against a plain object literal fails; compare fields or use loose `deepEqual`.
- **pino's `transport` option runs on a worker thread.** Not used here — `pino-pretty` is loaded as an in-process stream instead, because a worker being torn down at exit was an early suspect for the libuv crash. Fatal errors print via `console.error`, never the logger, so nothing depends on a stream still being open.

## Docker / deploy traps

- **Bind mounts need the leading `./`.** `td-session:/data/td` is a *named volume* that silently ignores a same-named host folder; `./td-session:/data/td` is the bind mount. This burned an entire debugging round — the symptom is indistinguishable from never having logged in.
- **The container runs as `node`, uid 1000.** Bind-mounted dirs need `chown -R 1000:1000 td-session mirror-state`. A root-owned `td.binlog` is readable but not writable, so TDLib falls back to an empty session and reports "not authorized" — again, the same symptom.
- **`MEDIA_TMP_DIR` is deliberately not a volume.** Bluesky media is unlinked as soon as the Discord upload resolves and the directory is swept at startup, so it is pure scratch. `/data/media` is created and chowned in the Dockerfile; adding a bind mount for it would just mean another `chown` to get wrong.
- **In a container use `pnpm run login:docker`**, not `login`: the latter runs through `tsx`, a devDependency absent from the production image.
- **Never copy host `node_modules` into the image.** `prebuilt-tdlib` resolves a platform-specific binary at install time, so a Windows install would ship `tdjson.dll` to Linux. `.dockerignore` blocks it; the Dockerfile installs inside the image.
- The published image is **linux/amd64 only**. Pulling on arm64 fails with "no matching manifest" — add `platforms:` to the build step first.
- GHCR packages are **private by default**; the first server pull 401s until the package is made public or `docker login ghcr.io` is done with a PAT carrying `read:packages`.
- pnpm is installed in the image via `npm i -g pnpm@10.6.2` rather than corepack — deterministic, no signing-key or download-prompt failure modes. **Keep that version in step with `packageManager`.**

## Local environment

- **Docker is not installed on the dev machine.** Image builds cannot be tested locally; verify by simulating install stages in a temp dir instead (copy `package.json` + `pnpm-lock.yaml`, run `pnpm install --prod --frozen-lockfile --ignore-scripts`, then require `tdl` and check `tdl.execute({_:'getOption',name:'version'})`).
- **`pnpm run dev` (tsx watch) holds the session lock.** Editing `src/` restarts it, and any test run against the same `TD_DATABASE_DIR` will fail to acquire `td.binlog`. Check for stray node processes before blaming the code.
- Shell is PowerShell primarily; a Bash tool is also available. `Select-Object -First N` truncates *and* kills the pipeline (misleading exit codes) — prefer `tail` via Bash when you need the end of the output.

## Verifying changes

**The suites now live in the repo** — `pnpm test` (build first; it runs `dist/test/`).
They used to be throwaway scratchpad `.mjs` files and kept evaporating; they were
promoted when Bluesky landed because the seam refactor needed regression cover.

`node:test` + `node:assert`, no framework dependency. 205 checks:

| File | Covers |
|---|---|
| `test/publisher.test.ts` | Body-in-content rendering, embed-for-attribution-only (embed only on the last message, files with it), Discord's 2000/6000/10/10 limits, `allowedMentions` on every message, `suppressLinkPreviews()`, per-source accent and platform naming, the no-footer rule, `mergeAlbum`, fence-aware `chunk()` (no chunk over 2000 or with an odd fence count; whole-fence preference) |
| `test/router.test.ts` | The real `Router.dispatch` → `render` → `send()` path against a stub channel: every `send()` gets `allowedMentions.parse = []`, content, files and the embed (last message only), for single-message, split and media-only posts |
| `test/telegram-normalize.test.ts` | TDLib shapes → `MirrorMessage`, the `'0'` → absent `albumId` translation |
| `test/telegram-richmessage.test.ts` | `messageRichMessage` flattening: nested RichText + links, tables (alignment, colspan/rowspan, null cells, fence neutralising, row cap, wide-row fallback), lists/quotes/preformatted, unknown blocks, empty → `unsupported`, `is_full: false`, display width, strikethrough, fence caps inside containers. Synthetic fixtures built from the 1.8.71 types |
| `test/telegram-richmessage-real.test.ts` | The two real captured rich posts end to end: normalize → text structure, alignment with emoji cells, photo extraction, `render()` yields one message with balanced fences |
| `test/bluesky-normalize.test.ts` | Every embed branch against **real captured `getAuthorFeed` responses**, plus `applyLinkFacets` byte handling |
| `test/bluesky-poll.test.ts` | Cold-start seeding, watermark advance, paging, `MAX_PAGES` truncation, repost filtering, `prime()` partial failure |
| `test/albums.test.ts` | `AlbumCollector` debounce timing and keying |
| `test/db.test.ts` | Dedup across restarts, watermark persistence, the legacy `seen` → `seen_posts` migration |
| `test/media-names.test.ts` | `sanitizeFileName` and the `attachment://` charset invariant |

`test/fixtures/ingress-feed.ts` holds real AppView responses as a **`.ts` module, not
JSON** — `tsc` does not copy `.json` into `outDir` and NodeNext would want an import
attribute. Regenerate it by paging the live feed if the shapes drift.

Note: fixture blob refs are plain JSON, not `BlobRef` instances, because they were
captured with raw `fetch` rather than through the SDK. That is fine for everything the
mirror reads (view fields and `text`/`createdAt`/`facets`) but see Bluesky trap 2.

Useful read-only diagnostics worth rebuilding when needed:

- **Preflight**: run the real startup path (config → Discord login → destination resolution → TDLib auth → `primeChats` / Bluesky `getProfile`) and stop before subscribing or polling. Proves a config without posting anything.
- **Traffic survey**: page real history and run every post through `normalize()` to find unsupported types, oversized media, or over-long text before they hit production. The Bluesky run over @ingress.com's 168 items found: 76 quote posts, 32 image, 22 external, 8 recordWithMedia, 5 video, 9 reposts, max 4 images/post, largest blob 1.90 MB, longest text 300 chars, and the 42 truncated link facets that justified facet expansion. Zero unsupported types.
- **Render preview**: normalize fixtures → `render()` → print author/colour/body per embed. Catches "compiles and passes but reads badly" — quote posts dominate this feed, so their rendering is worth eyeballing.
- **Permission diagnosis**: dump a channel's overwrites, the bot's roles, and `permissionsFor()` side by side. This is what found the `ResVicBot2` collision.

Always prefer these over guessing: nearly every issue in this project's history looked like
one thing and was another.

## Sending anything outward

The bot writes to a live Discord server the owner shares with others. Don't post test
messages, don't start the mirror, and don't touch the Telegram account without an explicit
ask. `pnpm run resolve-chat`, `pnpm run resolve-bluesky`, `pnpm test` and the read-only
diagnostics above are all safe — none of them connect to Discord or write anywhere.

Reading Bluesky is also safe: it is unauthenticated public data, nothing is attributable
to an account, and there is no rate-limit risk at the volumes involved. Paging a profile's
history to survey it needs no permission. **Posting the result to Discord does.**
