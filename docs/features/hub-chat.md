# AI & CLI Hub, part 1: provider keys, streaming chat, routing and measured usage (S4a)

The first slice of view 1 (the AI & CLI Hub). A person adds a key for a model provider, opens a
conversation in its own tab, watches the reply arrive in pieces, stops it, lets a failing provider
fall back to another one before anything has been shown, and reads token counts that the providers
themselves reported. Terminals ([S4b](../ROADMAP.md)), agent sessions with approvals (S4c), diffs
and Git controls and running on other machines (S4d/e) are **not** part of this stage.

## What it does

- **Hub tab** (`Ctrl+K`, "hub"). One page with the conversation list, the providers, **measured
  usage** and **prices**.
- **Providers: Anthropic, OpenAI, Google Gemini, OpenRouter, Ollama.** Each has an editable address
  (default: the vendor's own, `http://127.0.0.1:11434` for Ollama). A key is pasted once, encrypted
  by the daemon, and **never shown again**: the screen can say "Key saved", "Replace key", "Remove
  key", and nothing else. **Check connection** lists the provider's models with that key and says
  how many it found, or why it could not.
- **Chat tabs** (`Ctrl+K`, "ai chat"). Every command makes a **new** tab, so two conversations can
  sit side by side in a split. A start form chooses the provider and model for the first reply
  (model names come from the provider) and up to three fallbacks. Enter sends, Shift+Enter makes a
  new line, Esc or **Stop** ends the reply and keeps what was written. Code blocks are drawn as
  code with a Copy button.
- **The reply runs in the daemon, not in the page.** Reloading the tab, or opening it in a second
  window, shows the reply as far as it has got and carries on following it.
- **Fallback only before output.** If the first provider fails, is unreachable, has no key, answers
  with nothing or says nothing within 60 seconds, the next one in the route is tried and the reply
  says so ("Moved on from Ollama (local) (fake-llama:latest) before any text appeared: …") and
  names who really answered. Once **any text has appeared** the reply belongs to that provider: if
  it then fails, the reply ends as a failure and **no other provider is asked**.
- **Measured usage, never invented.** Each reply carries the input, output and cache-read tokens
  the provider reported. When a provider did not report them the screen says "Usage not reported by
  the provider", and totals show how many replies were measured ("4 (2 measured)"). A missing number
  is never shown as `0`.
- **Cost only from a source.** OpenRouter reports a cost with each reply, and that is shown as
  "reported by provider". For everything else the person can enter a price per million input,
  output and cached tokens for a model; a reply made **after** that shows its cost "from your
  price". Without either, cost reads "unknown" and totals show "–", not `$0`.

## Architecture

```
packages/shared/src/hub.ts        the contract: providers, routes, messages, events, usage, prices (+ test)
core/src/hub/vault.ts             AES-256-GCM key store; the provider id is the authenticated data
core/src/hub/stream.ts            SSE and NDJSON parsers (the two framings the providers use)
core/src/hub/providers.ts         one adapter per provider: request, stream parse, usage, errors
core/src/hub/router.ts            PRE_STREAM -> COMMITTED state machine; the only place fallback is decided
core/src/hub/store.ts             SQLite: sessions, messages, prices, usage totals
core/src/hub/service.ts           runs replies, event bus with replay, one reply per session, Stop
core/src/hub/routes.ts            REST + one Server-Sent-Events stream per session
core/src/hub/testing/             the stand-in providers used by tests and the recorded proof
apps/web/src/lib/hub/             typed client, the pure event reducer, a tiny Markdown-ish text parser
apps/web/src/views/hub/           HubView, ProvidersPanel, UsagePanels, SessionView, RouteEditor, MessageList
```

- **One contract.** The Zod schemas in `@aetheros/shared` are used by the daemon to validate every
  request and by the web app to read every response and event. `ProviderView` has no key field at
  all, so no code path can send a key to the browser.
- **The router is a state machine, not a loop of try/catch.** A reply starts `PRE_STREAM` on its
  first route step. The first text `delta` moves it to `COMMITTED`. Before that, a thrown error, an
  empty answer, a non-2xx status or the first-output timeout produce a `fallback` event and the next
  step starts. After it, any error becomes the reply's own failure; `mayFallBack()` in the shared
  package is the single predicate both the router and the tests use. Usage that arrives before the
  first text is held and dropped if that attempt is abandoned, so a provider that was never
  committed to cannot appear in the totals.
- **Replies outlive requests.** `POST /api/v1/hub/sessions/:id/messages` returns as soon as the
  reply is started (the client chooses the message id, so a retried send is idempotent). The page
  reads the session, then follows `GET …/events?after=<seq>` (SSE, honouring `Last-Event-ID`). The
  daemon keeps the last 400 events per session in memory; if a client asks for older ones the
  stream answers `resync` and the page reads the session again. The client's reducer ignores
  events it has already applied, so a replay can never double a word. The partial reply is saved
  every 300 ms, and a reply that was running when the daemon stopped is marked **interrupted**
  after restart instead of being left looking alive.
- **Key vault.** AES-256-GCM, a random 12-byte nonce per secret, the provider id as additional
  authenticated data (a ciphertext copied to another provider's row refuses to open). The key file
  is `<dataDir>/vault.key`, mode `0600`, created on first use. A vault that cannot be opened is
  reported on the provider ("Vault locked") instead of silently ignoring the saved key. Keys are
  scrubbed from every error message before it leaves the adapter, and the Gemini key goes in the
  `x-goog-api-key` header, never in the URL.
- **Provider formats.** Anthropic Messages (`x-api-key`, `anthropic-version: 2023-06-01`; input is
  fresh plus cache-read plus cache-write tokens), OpenAI and OpenRouter chat-completions with
  `stream_options.include_usage` (OpenRouter also `usage: { include: true }`, which returns the
  cost), Gemini `streamGenerateContent?alt=sse`, Ollama's native `/api/chat` NDJSON.
- **Layout.** Every part of a conversation is container-query based, so a chat stays readable in a
  quarter-width split pane.

## Try it

```bash
pnpm install && pnpm build
pnpm start          # open the printed link
```

1. `Ctrl+K`, type `hub`, Enter. In **Providers**, pick one, paste your key, **Save key**, then
   **Check connection**.
2. `Ctrl+K`, type `ai chat`, Enter. Choose provider and model, optionally **Add a fallback**, **Start
   chat**, type, Enter. Press **Stop** while it is writing.
3. Back in the Hub, enter a price for a model (per million tokens) under **Prices**; the next reply
   from that model shows its cost "from your price". **Measured usage** adds everything up per
   provider and model.

## Tests

- Shared: `hub.test.ts` (schemas, `costFromPrice`, `mayFallBack`).
- Daemon: `vault.test.ts`, `stream.test.ts`, `providers.test.ts`, `router.test.ts`, and
  `hub.test.ts`, which goes through `buildApp` and a real socket (keys never returned, idempotent
  send, Stop, reconnect and replay, `resync`, fallback before text, no fallback after text,
  restart marks a running reply interrupted). Writing it found and fixed a real bug: events were
  replayed before the SSE headers were written, so a reconnecting client got a reply with no
  content type.
- Web: the reducer (`state.test.ts`) and the text parser (`text.test.ts`).
- `e2e/hub.spec.ts` in real Chromium against the built daemon with the stand-in providers (12
  tests: key save, never shown again, refused key, Check connection, stream and reload, a new tab
  per command, Stop, reload mid-reply, fallback notice, **a failure after text makes no second
  request**, route change, cost unknown → price → "from your price", provider-reported cost, axe
  WCAG 2.1 A/AA on five screens, zero console/network errors).
- The routing, vault, adapter, cost and reducer rules were **mutation-checked**: breaking each rule
  on purpose (for example letting fallback run after the first text, or dropping the key-scrub)
  makes a test fail.

## Proof

Recorded by `pnpm proof hub` against the built app and a real daemon: real mouse and key events,
every step asserted, and any unexpected console or network error discards the recording. **The
five providers in the recording are a local stand-in** that speaks each provider's streaming
format; they are labelled that way in the captions. Nothing here shows a live provider answering.

**1. Provider keys: saved once, never shown again, connection checked** (18 s)

![Provider keys](media/hub/clip-01-keys.gif)

**2. A streaming conversation with measured usage** (20 s)

![Streaming chat](media/hub/clip-02-chat.gif)

**3. Stop, and a reply that survives a reload** (31 s)

![Stop and reload](media/hub/clip-03-stop.gif)

**4. Fallback before any text, and none after** (39 s)

![Routing](media/hub/clip-04-routing.gif)

**5. Prices you enter, usage the providers measured** (31 s)

![Usage and prices](media/hub/clip-05-usage.gif)

[Full recording, all five chapters in one MP4](media/hub/demo.mp4)

| Screenshot                                                               | What it shows                                    |
| ------------------------------------------------------------------------ | ------------------------------------------------ |
| [01-hub.png](media/hub/01-hub.png)                                       | The Hub: conversations, providers, usage, prices |
| [02-key-typed.png](media/hub/02-key-typed.png)                           | A key typed into the masked field                |
| [03-connected.png](media/hub/03-connected.png)                           | "Key saved" and "Connected: 2 models available"  |
| [04-start.png](media/hub/04-start.png)                                   | The start form with its route                    |
| [05-streaming.png](media/hub/05-streaming.png)                           | A reply arriving in pieces                       |
| [06-usage.png](media/hub/06-usage.png)                                   | Code block, tokens as counted, "cost unknown"    |
| [07-stopped.png](media/hub/07-stopped.png)                               | A stopped reply that keeps what was written      |
| [08-reload.png](media/hub/08-reload.png)                                 | A reply finished while the page was reloaded     |
| [09-route.png](media/hub/09-route.png)                                   | Ollama first, OpenAI as fallback                 |
| [10-fallback.png](media/hub/10-fallback.png)                             | The fallback notice and who really answered      |
| [11-no-fallback-after-text.png](media/hub/11-no-fallback-after-text.png) | A reply cut after text: failed, not moved        |
| [12-price.png](media/hub/12-price.png)                                   | A price entered for a model                      |
| [13-priced-reply.png](media/hub/13-priced-reply.png)                     | A new reply with its cost "from your price"      |
| [14-usage.png](media/hub/14-usage.png)                                   | Measured usage per provider and model            |
| [15-conversations.png](media/hub/15-conversations.png)                   | The list of conversations                        |

## Honest limitations

- **No live provider was tested.** There is no API key, and the recording and the tests use stand-ins
  written from each provider's public streaming documentation. A vendor changing its format would
  not be noticed until someone tries a real key; `Check connection` and a first chat are the
  checks to run.
- **The vault key sits on the same disk as the vault.** The file is mode `0600`, so another user on
  the machine cannot read it, but anything running as you can. Encryption here protects a copied
  database file, not a compromised account. An OS keychain would be the next step.
- **Costs from a price table ignore the cache-write surcharge** some providers charge, and a price
  applies only to replies made after it is saved (older replies stay "unknown").
- **Anthropic replies are capped at 8192 output tokens** (the API requires a cap); a longer answer
  is cut, not failed.
- **One reply at a time per conversation**, and the daemon keeps 400 events per session in memory
  for replay (older ones are re-read from the saved session).
- **Each visible chat tab holds one event stream open.** A browser limits connections per host, so
  a very large split of chats could queue.
- **Only the last 60 messages are sent to the model** with each request; older ones stay in the
  history on screen.
- **Local CLIs, terminals and agent sessions are not here.** The Hub today is cloud and local model
  providers over their HTTP APIs.
- **Provider addresses are owner-editable**, which is how the stand-ins are used; the daemon sends
  a key only to the address shown on that provider's card.
- The cursor dot, click ripple and caption bar in the recordings are overlays injected for
  readability; they never intercept input. Recorded in headless Chromium on Linux.

## README-ready snippet

```md
![Tessera AI & CLI Hub: provider keys, streaming chat, fallback before output, measured usage](docs/features/media/hub/clip-02-chat.gif)
```
