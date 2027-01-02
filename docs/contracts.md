# Contracts: the shapes Nightport's parts share

The desktop's main process, its page and the phone app all build against this. The TypeScript source
is `electron/shared/profiles.ts`; the phone app has a mirror of it in Dart. Each section has a version,
and a change a reader must know about bumps it.

Status: **Profiles v1 frozen** (build against it; the address and empty-crew rules were made exact on 3 Dec, with no change to any shape). **Stream events v1 frozen.** **Desktop link (pairing) v1 frozen.**

## 1. Connections, model profiles, crews (v1, frozen)

### Connection

A way to reach models: a provider plus its credential.

| Field | Type | Notes |
|---|---|---|
| `id` | string | uuid v4 |
| `kind` | `anthropic` \| `openai` \| `gemini` \| `openai-compatible` \| `ollama` | The private edition adds `claude-subscription`, `codex-subscription`, `gemini-subscription`, which never appear in the public build |
| `label` | string | My name for it, 1 to 60 characters |
| `baseUrl` | string \| null | Required for `openai-compatible` and `ollama` (Ollama defaults to `http://127.0.0.1:11434`), optional for `openai` (a proxy), refused for every other kind. http(s) only, no name, password, `?` or `#`, no trailing `/`. Plain `http://` only to a local host: loopback, 10/8, 172.16/12, 192.168/16, 100.64/10 (Tailscale), 169.254/16, IPv6 fc00::/7 and fe80::/10, a name with no dot, or one ending `.local`, `.lan`, `.home.arpa`, `.internal`, `.ts.net` |
| `hasKey` | boolean | The key never leaves the main process or the phone's secure storage |
| `check` | `{ ok, detail, at }` \| null | The last test of the connection |
| `createdAt` | number | ms since epoch |

The key is stored in the OS's encrypted storage, one entry for each connection: Electron `safeStorage` on
desktop, Keychain or Keystore on the phone. It is never sent to the page, never logged, and never
synced between devices.

### ModelProfile

A model as I use it.

| Field | Type | Notes |
|---|---|---|
| `id` | string | uuid v4 |
| `name` | string | 1 to 40 characters, shown wherever it speaks |
| `connectionId` | string | |
| `model` | string | The provider's model id |
| `icon` | one of `PROFILE_ICONS` | Plain shapes drawn by Nightport, never vendor logos. Defaults by kind are in `DEFAULT_ICON` |
| `color` | `#rrggbb` | Offered set in `PROFILE_COLORS`, but any `#rrggbb` is allowed |
| `effort` | `low` \| `medium` \| `high` \| null | null means the model's default |
| `order` | number | Lower comes first in lists |
| `createdAt` | number | |

Five profiles can share a connection kind and an icon. The **name and color** are what tell them
apart, so show both wherever a profile appears: chat rows, avatars, huddle faces and the composer.

### Crew

A named, ordered set of profiles. It replaces Add Trio: who joins a huddle, and who a folder starts
with.

| Field | Type |
|---|---|
| `id` | string |
| `name` | string, 1 to 40 characters |
| `profileIds` | string[], ordered, no repeats, 1 to 8. A crew is never empty: removing its last profile removes the crew |
| `roles?` | an object: a profile's id to `{ name (up to 40), instruction (up to 600) }`, that member's job |
| `leadProfileId?` | string \| null, one of `profileIds` |
| `createdAt` | number |

### Desktop calls (preload `window.switchboard`)

All of these return `Result<T>` like every other call.

| Call | Input | Returns |
|---|---|---|
| `edition()` | none | `'public' \| 'private'` |
| `connections.list()` | none | `Connection[]` |
| `connections.add(input)` | `ConnectionInput` | `Connection` |
| `connections.update({ id, ...ConnectionInput })` | `key: undefined` keeps the stored key, `null` removes it | `Connection` |
| `connections.remove({ id })` | Refused while a profile uses it | `null` |
| `connections.check({ id })` | Makes a tiny call to the provider | `Connection` (with `check` filled in) |
| `connections.models({ id })` | Lists the provider's models | `{ id, name, contextMax? }[]` |
| `profiles.list()` | none | `ModelProfile[]` |
| `profiles.add(input)` | `ModelProfileInput` | `ModelProfile` |
| `profiles.update({ id, ...ModelProfileInput })` | | `ModelProfile` |
| `profiles.remove({ id })` | Chats on it keep their history and ask for a new profile | `null` |
| `profiles.reorder({ ids })` | | `ModelProfile[]` |
| `crews.list()` | none | `Crew[]` |
| `crews.save(crew)` | Without `id`, makes a new one | `Crew` |
| `crews.remove({ id })` | | `null` |

A chat gets a `profileId: string | null`. Chats on a subscription (Claude Code, Codex, Antigravity)
have none and work through their own program, unless they are on a version (below).

### Versions of an AI without a key (since 2.0)

`AiVersion` is a `ModelProfile` with `on: { provider: 'claude' | 'codex' | 'gemini' | 'ollama', account: string | null }`,
`connectionId: ''`, and `model: ''` for the one that AI picks itself. They are one setting, `versions.own`, not rows of
`model_profiles`, so an older Nightport opens the same database. `profiles.list()` never has them, and crews, groups,
comparisons and new seats in a talk don't take them. A chat on one keeps its AI's `provider` and has the version's id in
`profileId`; its model and effort are the chat's own, and `always` goes with the AI's other standing instructions.
What the chat may do is never part of a version.

| Call | Input | Returns |
|---|---|---|
| `versions.list()` | none | `AiVersion[]`. The only one of these a phone's browser may call |
| `versions.add(input)` | `AiVersionInput` (`on` in place of `connectionId`) | `AiVersion` |
| `versions.update({ id, ...AiVersionInput })` | On another AI or account, its chats stay where they are and leave it | `AiVersion` |
| `versions.remove({ id })` | Its chats go on with the plain AI | `null` |
| `versions.reorder({ ids })` | | `AiVersion[]` |

`chats.create`, `chats.switchTo` and `quickAsk.submit` take a version's id as `profileId`.

Chats on a profile (live on `main`):

| Call | Input | Returns |
|---|---|---|
| `chats.create({ projectId, profileId, title? })` | The chat's provider is `'api'`; the title defaults to the profile's name | `Chat` |
| `chats.setProfile({ id, profileId })` | Its session restarts on the new profile (after the current turn if busy) | `Chat` |
| `huddle.startChat({ chatId, topic, extras })` | `extras` items are `{ provider, claudeAccount }` or `{ provider: 'api', profileId }`; send a crew as its profiles, in order. 1 to 7, each once | `HuddleState` |

A profile chat's replies are stored with the author of its connection kind (`authorOfKind`:
anthropic is `claude`, gemini is `gemini`, ollama is `ollama`, the rest `codex`), so show the
chat's profile name and color, not the author, in its bubbles. Folder huddles take profile chats
in the folder like any other member. Once project access is turned on for a profile chat, it can
read its project's files (list, read, search) and nothing more: no edits, no commands.

These calls are **live on `main`**. `connections.models` returns `{ id, name, contextMax? }[]`.
A paired phone may list connections, but can't add, change or remove one: keys are typed on the PC.

## 2. Stream events (v1, frozen)

A chat turn reports what happens as a series of events. On the desktop these are `ChatEvent`
(`electron/providers/types.ts`), which the page receives as `chat:event`. The phone uses the same
subset when it runs its own API chats, and when it follows a desktop chat over pairing:

- `{ kind: 'busy', busy }`
- `{ kind: 'text-delta', text }`: streamed text, appended to the draft.
- `{ kind: 'message', text, model? }`: the finished reply. It replaces the draft.
- `{ kind: 'tool-start', toolUseId, tool, input }` and `{ kind: 'tool-end', toolUseId, ok, output }`
- `{ kind: 'permission', request }` and `{ kind: 'permission-resolved', requestId, toolUseId, allowed }`
- `{ kind: 'usage', model?, inputTokens, outputTokens, costUsd, contextUsed?, contextMax? }`
- `{ kind: 'queue', queue }`: the messages waiting in the chat, whenever they change.
- `{ kind: 'done', reason, isError }` and `{ kind: 'error', message }`

Readers ignore event kinds they don't know. That is how new kinds get added without a version bump.

## 3. Desktop link: pairing and the phone API (v1, frozen)

The phone app's free "Desktop link": pair once with a QR code, then follow and drive the
desktop's chats and huddles, send images from the phone, and take the desktop's profiles and
crews. Build against this. The desktop's side is `electron/link/`.

The browser phone access (`electron/remote/`, `/api/call`) is a separate thing. It is not this API and
the phone app never uses it.

### Principles

- **No server in between.** The phone talks straight to the desktop, on the LAN or over the user's
  own Tailscale. There is no purchase or licence check anywhere in the link. (The optional relay,
  free with an account, below, carries the same calls sealed end to end.)
- **Always TLS, pinned.** The desktop serves the link over HTTPS with its own self-signed
  certificate (ECDSA P-256, made once and kept in the OS's encrypted storage). The QR code carries
  the certificate's SHA-256 fingerprint, and the phone accepts that certificate and nothing else.
  It ignores the CA chain and the host name, as Syncthing and KDE Connect do. Plain HTTP is never
  offered for the link.
- **A narrow, versioned API**, not the desktop page's own calls. Every path starts with `/api/v1/`.
- **API keys never cross.** Nothing here sends a key in either direction. The phone can't add,
  change or remove connections, see keys, change Settings, or run anything the desktop's own
  window would ask about first.

### The QR code

```
nightport://pair?v=1&h=<hosts>&p=<port>&fp=<fingerprint>&t=<token>&n=<pc name>
```

| Field | Meaning |
|---|---|
| `v` | `1`, this section's version. The phone refuses a higher one and says to update the app |
| `h` | The address the desktop listens on. With "All networks" picked, every address, separated by commas, to try in order: LAN IPv4 first, then Tailscale. IPv6 in `[...]` |
| `p` | TCP port (default 47821) |
| `fp` | SHA-256 of the certificate's DER bytes, base64url without padding (43 characters) |
| `t` | One-time pairing token: 32 random bytes, base64url. Good for 10 minutes and one use |
| `n` | The PC's name as shown on the phone, URL-encoded, at most 60 characters |

The desktop also shows the same values as text, for a phone that can't scan.

### Pairing

`POST /api/v1/pair`, the only call without a device key:

```json
{ "token": "<t from the QR>", "deviceName": "Pixel 9", "platform": "android" }
```

- `deviceName`: 1 to 60 characters. `platform`: `android` or `ios`.
- **200** `{ "deviceId": "<12 hex>", "deviceKey": "<43 base64url>", "pcName": "...", "pcId": "<uuid>" }`
- `deviceKey` is shown this once. The desktop keeps only its SHA-256. The phone stores it in the
  Keychain or Keystore under `desktop:<pcId>` and never syncs or backs it up.
- The token is spent on the first try, right or wrong (a request that reaches `/pair`). After 5
  failed tries within a minute from one address, `/pair` from it gets 429 for a minute after the
  last one.
- Wrong device keys are counted the same way: after 10 within a minute from one address, calls
  from it without a valid key get 429 for a minute. A paired phone's own calls from that address
  still work.
- The key has to be used within 10 minutes (any call does), or the phone is dropped from the list again.
- The desktop shows "Pixel 9 paired" and lists it under Settings, Your phone, where it can be removed.
  A removed phone gets 401 on its next call, and its open event stream is closed.

### Pairing by a typed code (version 1 of its own, switched off)

Three more calls without a device key, answered only while eight letters are on the PC's screen. What they hold, and
why, is in `docs/PAIRING.md`. A PC without them, or with the switch off, answers 401 `unpaired`; the phone then says that
the PC is too old, and tries nothing weaker.

- `POST /api/v1/pair/code/start` `{ v: 1, run, y, promise, name, platform }` gives `{ y, random }`.
- `POST /api/v1/pair/code/prove` `{ run, random, seal }` gives `{ seal, pcName }`.
- `POST /api/v1/pair/code/finish` `{ run, same, identityKey?, seal }` gives 202 and `null` until the PC has said yes,
  then what `/pair` gives, with `hosts` and `port`. The same answer again for 60 seconds, or until the key is used.
  `same: false` gives `{}`.

| Code | Status | When |
|---|---|---|
| `invalid` | 400 | Not a run at all, or a point that would force the key (that one is a used try) |
| `code_wrong` | 401 | The proof doesn't fit. `left`: how many tries there still are |
| `pc_no` | 403 | No was pressed on the PC, or its page was left |
| `pc_silent` | 408 | Nobody answered on the PC for 2 minutes |
| `code_busy` | 409 | Another phone's run is going. No try is used |
| `phones_full` | 409 | Ten phones are paired |
| `code_over` | 410 | No code is on screen, or it is used or too old |
| `app_old`, `pc_old` | 426 | `v` is lower, or higher, than the PC's |
| `code_used_up`, `code_paused` | 429 | Five tries were used; three codes were used up within 10 minutes |
| `rate_limited` | 429 | More than 240 of these calls within a minute from one address. Counted before the body is read |

### Every other call

- Header `Authorization: Bearer <deviceKey>`.
- Bodies are JSON (`content-type: application/json`) except uploads.
- Success is `{ "ok": true, "data": ... }`. A failure is `{ "ok": false, "error": "<one plain sentence to show>", "code": "<code>" }`. The codes:
  - `unpaired` (401)
  - `forbidden` (403)
  - `not_found` and `unknown_file` (404)
  - `timeout` (408)
  - `too_large` (413)
  - `invalid` (400)
  - `busy` (409)
  - `rate_limited` (429)
  - `failed` (500)
- Ids are strings, even where the desktop stores numbers.
- Times are ms since epoch.

| Call | Input | Returns (`data`) |
|---|---|---|
| `GET /api/v1/hello` | none | `{ pcName, pcId, appVersion, edition, contracts: { profiles: 1, events: 1, pairing: 1 }, sendOnce? }`. `sendOnce: true` (from 1.2.88): this PC takes a send with the same `clientId` once |
| `GET /api/v1/projects` | none | `Project[]` |
| `GET /api/v1/chats?projectId=` | `projectId` optional | `ChatSummary[]`, most recent first |
| `GET /api/v1/chats/:id/messages?before=&limit=` | `before` a message id, `limit` 1 to 100 (default 50) | `{ messages: Message[], more: boolean, queue, waiting?, draft? }`, oldest first. `queue` is what `GET .../queue` gives. Without `before` (from 1.2.88) also what is open now: `waiting`, the permission requests not answered yet (each as a `permission` event's `request`), and `draft`, the reply so far. A phone that just started, or got a `reset`, has no other way to know them |
| `POST /api/v1/chats/:id/send` | `{ text, attachmentIds?, clientId? }`, text 1 to 20,000 characters, at most 10 attachments, `clientId` the phone's own id for the message (8 to 64 letters, digits, `-` or `_`): asked again with the same one, the first answer comes back and nothing is sent twice | `{ chatId, queued }`. `chatId` is where it went (a message can be routed to another chat, as on the desktop), and `queued` is true if that chat was working, so it waits its turn. My message itself comes back on the event stream |
| `GET /api/v1/chats/:id/queue` | none | the messages waiting in the chat, in the order they go: `{ id, text, attachments, held, createdAt }[]`. One another chat left (from 1.2.89) also has `from: { title, provider }`, `priority` (`now`, `normal` or `later`), and `topic` and `editedAt` when it has them |
| `POST /api/v1/chats/:id/stop` | none | `null` |
| `POST /api/v1/chats/:id/permission` | `{ requestId, allow, message? }`, `message` the reason for a no | `null`. A yes to a card marked `answerOnPc` (from 1.4.0) is `403 forbidden` with a sentence for the phone to show; a no is always taken |
| `POST /api/v1/chats` | `{ projectId, title? }` with `profileId` or `provider` (`claude`, `codex` or `gemini`), one of the two | `ChatSummary`, a new chat on the desktop: a model-profile chat, or one of its own. Since 2.0 it does no more without asking than new chats on the PC do (`newFromPhone`): ChatGPT never starts on `auto`, and where new chats look or ask, ChatGPT only looks and Gemini is refused with a sentence |
| `POST /api/v1/attachments?chatId=&name=` | raw bytes, `content-type` one of `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `application/pdf`, `text/plain`, `text/markdown`, `application/json`, `text/csv`; at most 20 MB. The bytes must be that type (checked by their first bytes, or UTF-8 for text). `name` gets the type's extension if it has another (`photo.heic` sent as PNG is stored as `photo.heic.png`); Windows device names and a trailing dot or space are refused | `{ attachmentId, name, mime, bytes }`, `name` as stored |
| `GET /api/v1/huddles` | none | `HuddleSummary[]` |
| `POST /api/v1/huddles/:id/say` | `{ text }` | `null`. From 1.2.90 it also keeps a huddle going whose rounds are over |
| `POST /api/v1/huddles/:id/finish` (from 1.2.90) | none | `null`. Ends a huddle that waits for me (`ending` is set): its final handoff is written, or the plan they agreed on starts. Since 2.0 (`huddleStop`) also one that still talks: it is stopped first, then written up. From outside the home network it needs the phone's `approveRemote` (since 2.0) |
| `POST /api/v1/chats/:id/huddle` | `{ topic, profileIds }` (1 to 7) | `HuddleSummary`. From outside the home network it needs the phone's `approveRemote` (since 2.0). Who joins does no more without asking than this chat; Gemini beside one that looks or asks only reads |
| `GET /api/v1/profiles` | none | `{ connections: Connection[], profiles: ModelProfile[], crews: Crew[] }` from section 1, so `hasKey` but never a key |
| `GET /api/v1/brain` | none | `{ nodes: GraphNode[], edges: GraphEdge[], generatedAt, activity: { [projectId]: number[14] }, assistant: { hasKey, spent, cap } }`: the knowledge graph capped at 600 nodes (every project and folder, then the best linked), and only the edges between those |
| `GET /api/v1/brain/node?id=` | a graph node id, printable, up to 1200 characters | `{ node, excerpt, outline, neighbors }` (at most 40 neighbors); never the node's path on the PC's disk |
| `POST /api/v1/brain/ask` | `{ question (up to 2000), history?: { role: user or assistant, text }[] (last 8), model?: haiku or sonnet }` | `{ text, model, costUsd, spentThisMonth }`: the Brain's assistant, on the PC's Claude API key |
| `GET /api/v1/events?since=` | `since` the last `seq` seen | NDJSON stream, below |

The phone converts a photo to JPEG or PNG before uploading it: HEIC is never sent.

**Shapes:**

```ts
Project      { id, name }
ChatSummary  { id, projectId, title, kind: 'profile' | 'subscription' | 'local',
               profileId: string | null, provider: string, busy: boolean,
               waitingOnMe: boolean, updatedAt: number,
               model: string | null, effort: string | null, permissionMode: string | null,
               listFolderId: string | null, starred: boolean, queueCount: number,
               paused: boolean,   // since 1.2.97: it keeps what it gets and starts nothing until I resume it
               helper: boolean }  // since 1.2.97: another chat's helper; not one to send a queued message to
Message      { id, chatId, author: 'me' | 'model' | 'app', name: string, profileId: string | null,
               text: string, attachments: { id, name, mime }[], at: number }
HuddleSummary{ id, topic, status: 'running' | 'paused' | 'ended', chatIds: string[], round: number,
               startedAt: number,
               ending?: 'handoff' | 'work' | 'plan' | null,  // its rounds are over and it waits for me: what ending it does
               writing?: boolean,                            // I ended it and the handoff is being written
               stopped?: boolean }                           // I stopped it: `ending` still works, nothing waits for me
```

`name` is who to show: the profile's name for a profile chat, or "Claude", "Codex" or "Gemini"
for the others. `kind: 'subscription'` chats run on the person's own Claude Code, Codex or
Antigravity; the phone shows them like the others and never needs to know more.

### Events

`GET /api/v1/events` stays open and sends one JSON object per line:

```json
{ "seq": 1042, "chatId": "17", "event": { "kind": "text-delta", "text": "Hel" } }
```

- `event` is a section 2 stream event, with what leaves the PC filtered:
  - `tool-start`'s `input` and `permission`'s `request.input` are cut to what a permission card
    shows: an absolute path on the PC becomes its folder and name (`src/app.ts`), a value under a
    name like `token`, `key` or `env` and any text that looks like a key becomes `[hidden]`, and so
    does what a string has behind a name like `password` (`PASSWORD=x`, `"token": "x"`), unless it
    could be a part of a command that does something: a card never hides that. One
    string is at most 2,000 characters, and the whole input at most 4,000 as JSON (beyond that it
    is `{ "summary": "..." }`).
  - `tool-end`'s `output` is filtered the same way and is at most 4,000 characters.
  - `permission`'s `request.file`, `title` and `description` never carry an absolute path.
  - `permission-resolved` always carries `toolUseId` and `allowed`. A request that ended without
    an answer (its session stopped) has `allowed: false`.
- Events are published, and kept for reconnects, whenever the link is on, whether or not the
  desktop can listen on an address at that moment.
- Besides those, the stream carries:
  - `{ "kind": "chat", "chat": ChatSummary }` when a chat is made or changes.
  - `{ "kind": "message", ... }` as in section 2, with `message: Message` added. The same
    message can come again when the desktop updates it: replace the one with that `id`.
  - `{ "kind": "huddle", "huddle": HuddleSummary }` when a huddle starts or changes, with no `chatId`.
  - `{ "kind": "draft", "text" }`: the whole draft, replacing what the phone has, on the rare
    occasion it isn't just longer (`text-delta` otherwise).
  - `{ "kind": "reload" }`: that chat's history changed (a message was edited or retried on the
    desktop): fetch its messages again.
- `seq` goes up by one per line. Each desktop run starts it at a new, higher number (the time it started, in microseconds, and above the last run's highest), so a `since` from an earlier run is always older than anything kept. It stays below 2^53. The desktop keeps the last 2,000 lines, up to 8 MB. A
  reconnect with `since` gets what it missed. If those lines are gone, or the desktop restarted,
  the first line is `{ "seq": n, "kind": "reset" }`, and the phone reloads what it shows.
- A line `{ "kind": "ping" }` comes every 25 seconds, so dead links are noticed.
- One stream per phone: opening another closes the earlier one. At most 10 phones watch at once
  (429 beyond that).
- A phone that falls 2 MB behind reading its stream is disconnected; it reconnects with `since`.
- An event over 256 KB is sent (and kept) as `{ "kind": "reload" }` for its chat instead.
- Readers ignore kinds they don't know.

### Version 2 (added calls; everything in v1 stands)

`hello` says which a PC speaks: `contracts: { profiles: 1, events: 1, pairing: 1, relay: 1, link: 4 }`
(4 since the calls of version 4, below).
It also carries `recording: true | false`: whether the desktop's Recording mode is on, so the phone
masks names the same way. The salt the masking is made with is never sent.

- `POST /api/v1/pair` may carry `identityKey`: the phone's public X25519 key, 32 bytes as base64url
  (43 characters). The PC keeps it with the phone. A phone paired without one cannot use the relay.
  The answer carries `pcIdentityKey`: the PC's public X25519 key in the same form. The phone keeps
  it with the PC and uses it as the PC's side of the sealed session over the relay, so a relay (or
  anyone on the way) cannot stand in for the PC. The PC makes its key once and keeps the private
  half in the OS's encrypted storage; where there is none, the answer has no `pcIdentityKey` and
  the relay cannot be used.
- `GET /api/v1/attachments/:id` is a file a chat on this PC owns, whole. `:id` is a message
  attachment's `id` (one the phone was given in `messages` or a `message` event this run), or
  `c<chatId>.<base64url of the file's path in that chat's folder>` for a file under `files/` or
  `artifacts/`. A message attachment id the PC doesn't know (it restarted since) is 404 with the
  code `unknown_file`: read that chat's messages again and ask once more. 404 `not_found` means
  the file is gone, or, for a preview, that this kind of file has none. Nothing outside the chat's own folder
  and, from version 3, its project folder is reachable, and a file that may hold a key, a sign-in or `.env` is refused as the desktop's
  Files panel refuses it.
  - On the home network the answer is the bytes themselves, with `content-type` and the name in
    `content-disposition`. There is no cap beyond the PC's own.
  - Over the relay the answer is `{ name, mime, bytes }` and then the bytes in pieces. A file over
    10 MB is 413 `too_large`. A picture is 400 `invalid`: over the relay it comes only as its preview.
- `GET /api/v1/attachments/:id/preview` is a picture scaled to at most 1,600 px on its longest side,
  as JPEG, at most 2 MB (413 beyond that); or the start of a text file as `text/plain`. Other kinds
  have no preview (404).
- `GET /api/v1/chats/:id/files` lists the chat's own files: what was attached to it and what it
  made in its folder. **200** is a list, newest first, of at most 200
  `{ "id", "name", "mime", "bytes", "at" }`, where `id` is the `c<chatId>.<...>` form to fetch it
  by, `mime` is told from the name, and `at` is when it last changed (ms). A file the desktop's
  Files panel refuses to show is not listed, and no entry carries a path on the PC.
- `POST /api/v1/broadcast` `{ "chatIds": ["7", "9"], "text": "..." }` sends one message to 1 to 12
  chats through the desktop's own broadcast. **200** is a list with one entry per chat:
  `{ "chatId", "status": "sent" | "failed", "error"? }`, where `error` is one plain sentence. Each
  chat's reply then arrives on the event stream as usual.
- `POST /api/v1/chats/:id/permission` over the relay with `allow: true` is 403 `forbidden` when
  that phone's "May approve from outside my network" is off on the PC. `allow: false` is always
  taken, and on the home network the switch changes nothing.

### Version 3 (added calls; everything before stands)

- `GET /api/v1/chats/:id/files?scope=workspace&dir=&q=` lists or searches the chat's project folder.
  Its files have ids of the form `w<chatId>.<base64url of the path in that folder>`, taken by
  `GET /api/v1/attachments/:id` and its preview. A file that may hold a key, a sign-in or `.env` is
  neither listed nor opened.
- `GET /api/v1/folders` and `GET /api/v1/models`: the sidebar's folders, and the models each kind of
  chat can use. `GET /api/v1/chats/:id/commands`: the slash commands of a chat.
- `POST /api/v1/chats/:id/options`: the chat's model, effort or profile. How much it may do without
  asking is changed only on the PC.
- `POST /api/v1/chats/:id/organize`: its sidebar folder and its star.
- `POST /api/v1/chats/:id/queue/:qid/edit`, `/delete`, `/send-now`, `/hold` and `/move`, and
  `POST /api/v1/chats/:id/queue/send-next`: the messages waiting in a chat.

The shapes are in `electron/link/service.ts`.

### Version 4 (added calls; everything before stands)

- `GET /api/v1/chats/:id/usage`: what the ring beside the desktop's message box shows.
  **200** is `{ inputTokens, outputTokens, contextUsed, contextMax, cost, model, plan }`:
  - `contextUsed` and `contextMax` are tokens, null while the model hasn't said. A `usage` event on the
    stream carries the newer numbers after each turn.
  - `cost` is one plain sentence, for an AI with no plan to show.
  - `model` is what the chat's session reports, for a chat that names no model itself; null before it.
  - `plan` is that AI's plan, on the chat's own account (a Claude or a Codex account): `{ name, windows }`,
    each window `{ id, title, short, usedPercent, resetsAt }` (`resetsAt` an ISO time or null). Null when it
    has none. No account name or address is in it.
  - `planPending` is true when the plan gave no answer within 8 seconds: `plan` is null then too, and the
    phone keeps what it had and asks again in a moment.
- `POST /api/v1/chats/:id/options` also takes `ultra: true | false`: Ultracode in a Claude chat, Ultra in
  a Codex chat. No other AI has one (400). Codex's is its highest effort, so picking an effort or another
  model turns it off.
- `ChatSummary` has `ultra: boolean`, and `account`: a short mark that differs between two accounts of the
  same AI and says nothing else of them; null for the AI's own sign-in. When it changes, a phone's limits
  for that chat are another account's.
- `GET /api/v1/chats/:id/tasks`: what the chat is working on now.
  **200** is `{ now, turn, running, finished }`:
  - Every time is in milliseconds on the PC's clock, and `now` is that clock: a phone counts from the
    difference, so its own clock may be off.
  - `turn` is null while the chat is idle, else `{ doing, startedAt }`, `doing` in words ("Running a command").
  - `running` is the chat's tasks, at most 40, each `{ id, kind, title, background, startedAt, doing,
    toolUses, tokens, agents }`. `kind` is `shell`, `agent`, `workflow` or `other`; `doing` is what it is on
    right now, or null; `agents` is `{ done, total }` for a workflow. A command a subagent or a workflow's
    agent waits for is not listed: it is what that one is doing.
  - `finished` is what ended since the chat's last turn began, newest first, at most 12, each
    `{ id, kind, title, startedAt, endedAt, outcome, answered }`, `outcome` one of `done`, `stopped`, `error`.
    A subagent sent on again ends more than once under the same `id`. `answered` is true once the PC has what
    it said at its end, which can come a moment after the end: a phone showing it without a `result` reads
    `.../tasks/detail` again then. An older PC leaves it out.
  - Claude Code reports its subagents, commands and workflows. Codex and Gemini report none: their chats
    have a `turn` only.
- `GET /api/v1/chats/:id/tasks/detail?id=<task id>`: one task in full: the fields of its row, and `now,
  endedAt, outcome, asked, command, steps, agents, result`. `asked` is what a subagent was asked, `command`
  a shell task's command, `steps` its latest 40 steps as `{ at, text }` (oldest first), `agents` a workflow's
  as `{ n, label, phase, state, asked, result, doing, tokens, toolUses, startedAt, endedAt }` (`state` one of
  `waiting`, `running`, `done`, `stopped`, `error`), at most 100 of them in the workflow's own order
  (those at work, then the latest that ended), `n` its number in the whole workflow from 0 (which ones are
  sent changes as it goes on), and `agentsLeftOut` how many more there are; `result` what it said at its
  end. **404** `not_found` once the PC no longer knows it (it keeps the last 60, until it closes).
- `POST /api/v1/chats/:id/tasks/stop` `{ taskId }` stops one. **200** is the list again.
- Two stream events that have **no `seq`** and are not sent again to a phone that comes back:
  - `tasks`: the list above, whenever it changes, at most once a second per chat. After a reconnect, ask
    `GET .../tasks` for the chats on screen.
  - `notice` `{ text }`: a sentence the PC shows in that chat, such as why Ultracode can't run there.
- `GET /api/v1/models` says of each model `{ id, name, efforts, ultra, isDefault, resolvedModel }`: the
  efforts it takes, whether it has Ultra, whether a chat that names no model is on it, and the id an alias
  stands for (or null). It also lists `claude-api`.

### Fields added later (a phone does without where they are missing)

- `GET /api/v1/projects` carries `leadChatId`: the chat that leads the project, by the desktop's own rule
  (`electron/shared/project-lead.ts`), or `null` when nobody does. It is always one of the project's chats in
  `GET /api/v1/chats`.
- A `HuddleSummary` carries `members`: `{ chatId, name, provider, profileId }` for each of `chatIds` that can be read,
  in the same order. One that is missing was thrown away on the PC.
- A `ChatSummary` carries `versionName`: what I called the version of an AI the chat is on (since 2.0), or `null`. Its
  `profileId` is then `null`, as for any chat that isn't on a key.

### Announced in hello (added calls; everything before stands)

Each of these is there when `hello` says so with `true`. A phone hides what isn't announced.

- `projectPinned`: `GET /api/v1/projects` carries `pinned`, and `POST /api/v1/projects/:id/pin` takes `{ pinned }`.
- `changes`: `GET /api/v1/chats/:id/changes` is what isn't committed in the folder the chat works in:
  `{ branch, base, ahead, behind, isWorktree, files, total, truncated, hiddenCount, note? }`, each file
  `{ path, name, kind, added, removed, origPath? }` with `kind` one of `new`, `changed`, `deleted`, `renamed`.
  Without `isWorktree` it is the project's own folder, and the changes aren't all this chat's.
  `GET /api/v1/chats/:id/changes/diff?path=` is one of those files:
  `{ path, diff, binary, truncated, untracked, lineCount, cleaned }`. `cleaned: true`: paths or keys were taken out.
  Only a file git lists as changed is answered. One that may hold a key or a sign-in, by its name now or the one it
  had, is only counted in `hiddenCount`, and its diff is a 403. The rules are in `electron/link/phone-changes.ts`.
- `queueReorder`: `POST /api/v1/chats/:id/queue/reorder` takes `{ ids }` and answers with the queue. Ids it doesn't
  know are passed over, and messages not named come after.
- `skills`: `GET /api/v1/skills`: `[{ name, title, description, group, mode, uses }]`, without those switched off.
  A skill is used by starting a message with `/name`.
- `accountUsage`: `GET /api/v1/usage/accounts`, with `?refresh=1` to ask anew: `{ checkedAt, accounts }`, one for each
  connected account with its plan's windows as in version 4. No folder or address is in it.
- `actOnce`: a new chat, a broadcast, a new huddle and `huddles/:id/say` take a `clientId` too, as `send` does since
  1.2.88 (8 to 64 letters, digits, `-` or `_`): asked again with the same one, the first answer comes back and nothing
  is done twice. One that failed can be tried again with the same id.
- `guestApprovals`: each huddle in `GET /api/v1/huddles` and `huddle` stream events carries `waiting`: open
  permission cards from its chats (including guest chats not in `GET /api/v1/chats`), each
  `{ chatId, name, provider, profileId, request }` with `request` cleaned by `phonePermission`. Guest chat
  `permission` and `permission-resolved` events arrive on the stream under the guest `chatId`, and
  `POST /api/v1/chats/:id/permission` answers them under the same rules as an ordinary chat (including
  `approveRemote` and PC-only "always" / browser-site answers). Once a huddle is over, only its guests' cards are
  listed: what its lead chat asks is that chat's own. Temporary chats outside a huddle never reach a phone: no event
  of theirs is sent, and every call with their id is a `404`.
- `huddleProviders`: `POST /api/v1/chats/:id/huddle` also takes `providers` (a list of `claude`, `codex`, `gemini`)
  alongside optional `profileIds` (1 to 7 in all; `profileIds` alone keeps working for older phones), and optional
  `mode` (`talk` or `plan`). The PC's own `huddle:startChat` checks decide what is allowed.
- `huddleProject`: each huddle in `GET /api/v1/huddles`, `POST /api/v1/chats/:id/huddle` and `huddle` stream events
  carries `projectId` (or null), so "Build it in a new chat" starts in the huddle's project even when the huddle ran
  in stand-in chats.
- `taskPlan`: `GET /api/v1/chats/:id/tasks` and `tasks` stream events carry `plan`: `{ steps, left }` (or null) for
  the running turn's plan steps (`TodoWrite` / `TaskCreate` / `TaskUpdate`), each step `{ text, doing, status, id? }`
  with `status` one of `pending`, `in_progress`, `completed`, cleaned through `phoneText`. A phone joining mid-turn
  gets the steps right away instead of waiting for another tool event. A `TaskUpdate` counts once it went through.
- An approval card (from 1.4.0) has room for 20,000 characters in one text and 40,000 in all; a step in the transcript
  keeps the shorter limits above. A card that still doesn't fit whole has `answerOnPc: true`, unless it writes a file
  (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`), whose name and purpose are on it: the phone shows no yes for it.
- `chatActions` (since 2.0): a chat's summary carries `ended`: `plan` (its plan is used up), `stopped` (its last turn
  broke off otherwise) or null. `GET /api/v1/chats/:id/trouble` says more: null, or `{ kind, backAt, goesOnAt }`, the
  times in ms or null. `POST .../wait-for-plan` has it go on by itself once the plan is back, and answers the same.
  `POST .../rename` takes `{ title }`. `POST .../archive` and `.../delete` (for good, its folder to the Recycle Bin)
  take `{ sure }`: a chat with its own copy of the project that would lose something answers
  `{ done: false, loses: { files, commits, points } }` (`commits` null: git can't tell) until `sure` is true, then
  `{ done: true }`. From outside the home network both need the phone's `approveRemote`.
- `keepChanges` (since 2.0): `POST /api/v1/chats/:id/changes/keep` `{ message, files, seen }` commits what isn't committed,
  by the window's own `git:commit`, and answers `{ kept }`. `files` are the paths the phone showed and `seen` the
  mark that came with that list: when a file came, went or was written again since, **409** `changed` and nothing is done. With a `hiddenCount` it is a **403**. It needs the
  phone's `approveRemote`, at home too.
- `undo` (since 2.0): going back to an earlier point of a chat, from the saved copies of the PC (`docs/UNDO.md`).
  `GET /api/v1/chats/:id/undo` answers `{ points, recent, halfway, onComputer, notKept, notKeptMore, hiddenCount, seen }`: `points`
  `{ turn, label, at, files }`, the newest first, 30 at most; `recent` the undo that can be taken back; `halfway` the
  number of one that was cut off; `onComputer` true when only files outside the project's folder are left of either, and
  then both are null. `GET .../undo/plan?turn=` answers `{ turn, back, files, more, hiddenBack, hiddenStays,
  beyond, seen }`, each file `{ id, name, outside, what, does, why, because, chats }` with `what` one of `back`, `ask`, `cannot`.
  A file outside the folder is always `cannot` with `why` `outside`: a phone never changes it, the PC can.
  `POST .../undo` takes `{ how, turn, seen, also, clientId }`: `how` is `undoTo` (with the `seen` of the plan, and in
  `also` the ids of files with `ask` that got a yes), `bringBack` or `finish` (with the `seen` of the list). It answers
  `{ how, turn, moved, left, more, hiddenLeft, list }`. The same `clientId` is done once and gets the same answer
  again; without one it is a **400**. When the chat or a file changed since, **409** `changed` and nothing is done.
  Files that may hold keys, or that the app keeps closed, are only ever counted. The POST needs the phone's
  `approveRemote`, at home too.
- A chat that was archived, or whose project was removed (since 2.0): every `/api/v1/chats/:id/...` call and its files
  answer **409** `archived` with a sentence, except `stop` and `delete`.
- `stricterMode` (since 2.0): `POST .../options` takes `{ permissionMode }` alone, and only to make the chat ask more
  often: `plan` for Claude and ChatGPT, `default` unless that is more than now (ChatGPT can't ask, so not from
  `plan`). Anything looser stays on the PC.
- `switchAi` (since 2.0): `POST /api/v1/chats/:id/switch` takes `{ provider }` (`claude`, `codex`, `gemini`, `ollama`) or
  `{ profileId }`, hands the chat to that AI by the window's own `chats:switchTo`, and answers its summary. A phone,
  at home or away, never makes a chat ask less that way (`electron/link/phone-switch.ts`): one that only looks or asks
  first is on `plan` with ChatGPT, and Gemini, which can do neither, is a **400**; one that works without asking is never
  on `auto` with ChatGPT or Gemini. From outside the home network it needs the phone's `approveRemote`.
- `noProject` (since 2.0): `POST /api/v1/chats` takes `projectId: null` for a chat with no project, and that place has
  `general: true` in `GET /api/v1/projects` once it is there.
- `guides` (since 2.0): the built-in guides, read only and never Roblox's (they need a project with its support on).
  `GET /api/v1/guides`: `{ entries, workspaces: [{ id, title, entries }] }`. `GET /api/v1/guides/topics?workspace=`, with
  `&topic=` and `&offset=` for a topic's guides: `{ topics: [{ topic, entries }], entries, total, next }`.
  `GET /api/v1/guides/search?q=`: `{ entries, total, gap }`, `gap` being `none`, `weak` or null. Each entry is
  `{ id, title, summary, evidence, reviewed, freshness }`. `GET /api/v1/guides/read?id=` adds `when`, `body` (Markdown),
  `sources` and `next`, the id that gives the rest.
- `memory` (since 2.0): `GET /api/v1/memory`: `{ pending, known, more }`, each fact `{ id, text, project, chat }`.
  `POST /api/v1/memory/:id` `{ keep }` remembers a suggestion, or turns it down or forgets it. One that was answered on
  the PC meanwhile is a **409**; one too long to send whole has `answerOnPc`. Away from home it needs `approveRemote`.
- `teams` (since 2.0): `GET /api/v1/teams`: `{ id, projectId, leadChatId, builders, jobs, paused, tasks }`, each task
  `{ n, title, state, chatId }`. Its text, files and report stay in the chats.
- `huddleStop` (since 2.0): `POST /api/v1/huddles/:id/finish` also takes a huddle that is still going. It answers at once;
  the huddle then shows as stopped, and after that as being written up. With nobody's answer yet it is only stopped.
- `planEmpty` (since 2.0): `GET /api/v1/plan-empty` is `{ value }`: `ask` or `wait` (it goes on by itself once the plan is
  back). `POST` sets it; away from home it needs `approveRemote`.
- `hello` itself carries `mayApproveAway` (since 2.0): this phone's `approveRemote`.
  When it is switched, the event stream says so to that phone alone, with no `seq`:
  `{ "chatId": null, "event": { "kind": "rights", "mayApproveAway": false } }`. The same line ends the replay after a
  reconnect with `since`. An app that doesn't know the kind skips it.
- `hello` also carries `samePhone: true`: `POST /same-phone/ask` and `/same-phone/prove`, see docs/PAIRING.md "Paired again".

### The same calls over the relay (protocol 1)

Over the relay a phone has a sealed lane to its PC (Noise KK; the relay passes bytes it cannot
read). The first sealed message is `{ "deviceKey" }`. After `{ "ok": true }`, inner messages are:

| From | Message | Meaning |
|---|---|---|
| phone | `{ "id", "method", "path", "query"?, "body"?, "type"? }` | One call. `id` is the phone's own number for it. `type` is the file's kind when the call is an upload. |
| phone | bytes `(id, last, data)` | An upload's bytes, in pieces, after its call. Counted as they arrive: 20 MB a file and the phone's 500 MB an hour, as on the home network. |
| phone | `{ "since": n \| null }` | Opens the event stream on this lane, from `since`. |
| PC | `{ "id", "status", "body" }` | The answer to call `id`: the same status and `{ ok, data }` or `{ ok, error, code }` as HTTPS. |
| PC | bytes `(id, last, data)` | A download's bytes, after its answer. |
| PC | `{ "event": line }` | One line of the event stream, exactly as `GET /api/v1/events` sends it. |

Every limit that is per phone is the same phone's on both transports. A call over the relay counts
as from outside the home network.

### What sync means in v1

- **Profiles and crews:** the phone can copy the desktop's profiles and crews. It then asks for
  each connection's key on the phone itself (keys are typed on each device). A copied profile
  keeps its `id`, so the same profile on both devices is recognized.
- **Conversations:** the desktop's chats and huddles are read and driven live from the phone, with
  history paged in. The phone's own standalone chats stay on the phone in v1. Pushing one to the
  desktop is planned for v2.

### Limits

- **Message size:** request bodies are at most 64 KB, except uploads.
- **Rate limit:** 120 calls a minute per device, then 429. At most 16 of one phone's calls are in
  progress at once (429 beyond that).
- **Counted per phone:** calls, uploads and streams are counted against the phone, not the address
  it comes from. Only what happens before a phone is known is counted per address: pairing tries,
  wrong device keys, and connections.
- **Uploads:** 2 at a time per phone and 4 in all (409 `busy` beyond that), and 500 MB an hour per
  phone (429). A body far over its limit isn't read to the end: the 413 closes the connection.
- **Connections:** at most 64 at once, 16 from one address. TLS must finish within 10 seconds.
- **Errors:** the `error` sentence is plain words. A desktop error that names a path, an address
  or a key is replaced by a general sentence.
- **Phones:** at most 10 paired. A pairing that was never used is dropped after 10 minutes. A
  phone's key that goes 90 days unused stops working (401 `unpaired`): pair again.
- **A new certificate:** if the desktop has to make its certificate again, the paired phones stay
  paired, but each must scan a new code before it trusts the PC on the home network again.
- **Approving from afar:** each paired phone has a switch on the PC, "May approve from outside my
  network", on by default. It is stored and shown in v1; it is enforced once a phone can reach the
  PC from outside the home network.
- **Listening:** the desktop listens only when "Desktop link" is on in Settings, Your phone. Then it
  listens on the addresses it shows, never on `0.0.0.0` unless the user picks "All networks".
