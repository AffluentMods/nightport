# Contracts: the shapes Nightport's parts share

The desktop's main process, its page and the Flutter apps all build against this. **Owner:
NightPort 1 (chat 23).** Others propose changes, they don't make them. The TypeScript source is
`electron/shared/profiles.ts`, and Dart mirrors it in `phone/`. Each section has a version, and a
change a reader must know about bumps it.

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

The key is stored in the OS's encrypted storage under `connection:<id>`: Electron `safeStorage` on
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
| `createdAt` | number |

### Desktop calls (preload `window.switchboard`)

All of these return `Result<T>` like every other call.

| Call | Input | Returns |
|---|---|---|
| `app.edition()` | none | `'public' \| 'private'` |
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

A chat gets a `profileId: string | null`. In the private edition, chats on a subscription keep
working through their subscription connection.

Chats on a profile (live on `main`):

| Call | Input | Returns |
|---|---|---|
| `chats.create({ projectId, profileId, title? })` | The chat's provider is `'api'`; the title defaults to the profile's name | `Chat` |
| `chats.setProfile({ id, profileId })` | Its session restarts on the new profile (after the current turn if busy) | `Chat` |
| `huddle.startChat({ chatId, topic, extras })` | `extras` items are `{ provider, claudeAccount }` or `{ provider: 'api', profileId }`; send a crew as its profiles, in order. 1 to 7, each once | `HuddleState` |

A profile chat's replies are stored with the author of its connection kind (`authorOfKind`:
anthropic is `claude`, gemini is `gemini`, ollama is `ollama`, the rest `codex`), so show the
chat's profile name and color, not the author, in its bubbles. Folder huddles take profile chats
in the folder like any other member. A profile chat can read its project's files (list, read,
search) and nothing more: no edits, no commands.

These calls are **live on `main`**. `connections.models` returns `{ id, name, contextMax? }[]`.
A paired phone may list and check connections, but can't add, change or remove one: keys are
typed on the PC.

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
- `{ kind: 'done', reason, isError }` and `{ kind: 'error', message }`

Readers ignore event kinds they don't know. That is how new kinds get added without a version bump.

## 3. Desktop link: pairing and the phone API (v1, frozen)

The phone app's free "Desktop link": pair once with a QR code, then follow and drive the
desktop's chats and huddles, send images from the phone, and take the desktop's profiles and
crews. Build against this. The desktop's implementation lands on `main` after this section; until
then the phone tests against a fake server that follows it.

the user's own browser phone access (`electron/remote/`, `/api/call`) stays as it is, behind his
reverse proxy. It is not this API and the phone app never uses it.

### Principles

- **We run no servers.** The phone talks straight to the desktop, on the LAN or over the user's
  own Tailscale. There is no purchase or licence check anywhere in the link.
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
| `h` | Comma-separated addresses to try in order: LAN IPv4 first, then the Tailscale address. IPv6 in `[...]` |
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
- The desktop shows "Pixel 9 paired" and lists it under Settings, Phone, where it can be removed.
  A removed phone gets 401 on its next call, and its open event stream is closed.

### Every other call

- Header `Authorization: Bearer <deviceKey>`.
- Bodies are JSON (`content-type: application/json`) except uploads.
- Success is `{ "ok": true, "data": ... }`. A failure is `{ "ok": false, "error": "<one plain sentence to show>", "code": "<code>" }`. The codes:
  - `unpaired` (401)
  - `refused` (403)
  - `not_found` (404)
  - `too_large` (413)
  - `invalid` (400)
  - `busy` (409)
  - `rate_limited` (429)
  - `failed` (500)
- Ids are strings, even where the desktop stores numbers.
- Times are ms since epoch.

| Call | Input | Returns (`data`) |
|---|---|---|
| `GET /api/v1/hello` | none | `{ pcName, pcId, appVersion, edition, contracts: { profiles: 1, events: 1, pairing: 1 } }` |
| `GET /api/v1/projects` | none | `Project[]` |
| `GET /api/v1/chats?projectId=` | `projectId` optional | `ChatSummary[]`, most recent first |
| `GET /api/v1/chats/:id/messages?before=&limit=` | `before` a message id, `limit` 1 to 100 (default 50) | `{ messages: Message[], more: boolean }`, oldest first |
| `POST /api/v1/chats/:id/send` | `{ text, attachmentIds? }`, text 1 to 20,000 characters, at most 10 attachments | `{ chatId, queued }`. `chatId` is where it went (a message can be routed to another chat, as on the desktop), and `queued` is true if that chat was working, so it waits its turn. My message itself comes back on the event stream |
| `POST /api/v1/chats/:id/stop` | none | `null` |
| `POST /api/v1/chats/:id/permission` | `{ requestId, allow }` | `null` |
| `POST /api/v1/chats` | `{ projectId, title? }` with `profileId` or `provider` (`claude`, `codex` or `gemini`), one of the two | `ChatSummary`, a new chat on the desktop: a model-profile chat, or one of its own |
| `POST /api/v1/attachments?chatId=&name=` | raw bytes, `content-type` one of `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `application/pdf`, `text/plain`, `text/markdown`; at most 20 MB. The bytes must be that type (checked by their first bytes, or UTF-8 for text). `name` gets the type's extension if it has another (`photo.heic` sent as PNG is stored as `photo.heic.png`); Windows device names and a trailing dot or space are refused | `{ attachmentId, name, mime, bytes }`, `name` as stored |
| `GET /api/v1/huddles` | none | `HuddleSummary[]` |
| `POST /api/v1/huddles/:id/say` | `{ text }` | `null` |
| `POST /api/v1/chats/:id/huddle` | `{ topic, profileIds }` (1 to 7) | `HuddleSummary` |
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
               waitingOnMe: boolean, updatedAt: number }
Message      { id, chatId, author: 'me' | 'model' | 'app', name: string, profileId: string | null,
               text: string, attachments: { id, name, mime }[], at: number }
HuddleSummary{ id, topic, status: 'running' | 'paused' | 'ended', chatIds: string[], round: number,
               startedAt: number }
```

`name` is who to show: the profile's name for a profile chat, or "Claude", "Codex" or "Gemini"
for the user's subscription chats. `kind: 'subscription'` chats exist only in the private
edition; the phone shows them like the others and never needs to know more.

### Events

`GET /api/v1/events` stays open and sends one JSON object per line:

```json
{ "seq": 1042, "chatId": "17", "event": { "kind": "text-delta", "text": "Hel" } }
```

- `event` is a section 2 stream event, unchanged.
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

### What sync means in v1

- **Profiles and crews:** the phone can copy the desktop's profiles and crews. It then asks for
  each connection's key on the phone itself (keys are typed on each device). A copied profile
  keeps its `id`, so the same profile on both devices is recognized.
- **Conversations:** the desktop's chats and huddles are read and driven live from the phone, with
  history paged in. The phone's own standalone chats stay on the phone in v1. Pushing one to the
  desktop is planned for v2.

### Limits

- **Message size:** request bodies are at most 64 KB, except uploads.
- **Rate limit:** 120 calls a minute per device, then 429.
- **Uploads:** 2 at a time per phone and 4 in all (409 `busy` beyond that), and 500 MB an hour per
  phone (429). A body far over its limit isn't read to the end: the 413 closes the connection.
- **Connections:** at most 64 at once, 16 from one address. TLS must finish within 10 seconds.
- **Errors:** the `error` sentence is plain words. A desktop error that names a path, an address
  or a key is replaced by a general sentence.
- **Phones:** at most 10 paired. A pairing that was never used is dropped after 10 minutes.
- **Listening:** the desktop listens only when "Desktop link" is on in Settings, Phone. Then it
  listens on the addresses it shows, never on `0.0.0.0` unless the user picks "All networks".
