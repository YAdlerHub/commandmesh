# Mesh and Mobile Control Center: nodes, pairing, jobs (P1)

View 5 of the control plane (a tab in the [Tessera shell](shell.md)), and the backbone every later phase builds on: a daemon that knows
which of your computers are online, what they have installed, and can safely run work on them.

## What it does

- **Pairing.** The UI creates a **single-use, 5-minute** code (and a `commandmesh://pair?...` QR
  for the future phone app). A machine redeems it with `commandmesh-agent pair`, receives a
  per-device bearer token (shown once, only its SHA-256 is stored) and connects **outbound**.
  Wrong codes are rate-limited (5 failures a minute).
- **Real discovery.** The node agent reports CPU, RAM, GPUs (`nvidia-smi`, CIM, `system_profiler`,
  `lspci`; "None detected" when there is none), installed runtimes and AI CLIs with versions,
  Docker, and reachable Ollama models. Nothing is invented: absent data reads `n/a`.
- **Live telemetry** (CPU %, memory, GPU, load average) streams every 5 s and disappears the moment
  a node goes offline instead of showing stale numbers.
- **Environment scanner and bootstrapper.** Missing tools offer **Install**. The UI first shows the
  exact command; nothing runs until you confirm. The job carries only `{toolId, methodId}`: the
  **node** looks the command up in its own catalog, so the control plane cannot inject one.
  After a successful install the node rescans and the row flips to Installed with its version.
  Ollama models can be pulled through `/api/pull` with streamed progress.
- **Remote jobs.** Run a command on a node with streamed stdout/stderr, a time limit, and
  **Cancel** (kills the whole process tree). Output is stored with a per-job sequence number.
- **Isolation.** Jobs run only inside the node's **allowlisted directories** (symlink-safe, checked
  on the node itself, with no shell). An optional **throwaway Git worktree** keeps your checkout
  untouched; it is removed if the command leaves it clean and kept (and listed) if not.
- **Resilience.** After a network drop the agent reconnects with jittered backoff and replays only
  the output the daemon is missing; the daemon ends up with every line exactly once, in order.
  Re-sent dispatches are idempotent. **Revoke** closes the live socket immediately and the agent
  stops for good.
- **Locked by default.** Device controls need an owner session. Opening the daemon's
  `?token=...` link (or pasting the token) sets an HttpOnly, SameSite=Strict cookie. The daemon
  only answers requests addressed to loopback names (DNS-rebinding defence) and rejects
  cross-origin mutations (CSRF). It refuses to bind a non-loopback address unless
  `AETHEROS_ALLOW_REMOTE=1`.

## Architecture

```
packages/shared/src/mesh.ts     Zod contracts: NodeInfo, JobSpec, node<->core and UI socket messages
core/src/mesh/hub.ts            Device registry, pairing, job queue + event log (SQLite), fan-out
core/src/mesh/routes.ts         Owner REST, public pairing exchange, /ws/ui and /ws/mesh
core/src/{security,auth}.ts     Host allowlist, same-origin check, tokens, pairing limiter
node-agent/src/discovery/*      Hardware / tool / Ollama discovery
node-agent/src/jobs/*           Sandbox, process-tree runner, worktrees, bootstrap jobs
node-agent/src/client.ts        Outbound WSS client: hello/resume, welcome/ackedSeq, backoff
apps/web/src/views/mesh/*       The view; lib/mesh/store.ts is a pure reducer over socket events
```

Protocol notes:

- `/ws/mesh` (node to daemon): `hello{info, resume[{jobId,lastSeq}], runningJobIds}` then
  `job.started`, `job.event{seq>=1}`, `job.finished`, `telemetry`, `info`, `pong`. The daemon
  answers `welcome{ackedSeq}` and sends `job.dispatch`, `job.cancel`, `rescan`, `ping`.
- `(job_id, seq)` is the idempotency key for output; `(node_id, idempotency_key)` for dispatch.
- Close codes: `4001` revoked, `4401` unauthorised, `4400` protocol error, `4409` replaced.
- Until `welcome` arrives the agent forwards nothing; the replay then sends exactly what is missing.

## Try it

```bash
pnpm install && pnpm build
pnpm start                         # prints http://127.0.0.1:4317/?token=...  (open it)
```

1. Press `Ctrl+K`, type `mesh`, press Enter (or use the **Mesh** tile on an empty Space), then click
   **Pair device**: a code and QR appear.
2. On the machine to add (this one works too):
   ```bash
   node node-agent/dist/cli.js pair --url http://127.0.0.1:4317 --code ABCD-EFGH --allow ~/projects
   node node-agent/dist/cli.js run
   ```
3. The node appears with its hardware and live load. Try **Install...** on a missing tool, run
   `node -v`, tick **Isolate in a throwaway Git worktree**, cancel a long job, then **Revoke**.

## Proof

Recorded by `pnpm proof mesh` against the built app: a real daemon process, **two real node-agent
processes paired through the dialog**, a **real `npm install -g` into a temp prefix**, real
commands, a real Git worktree, a real cancel and a real revoke, every step asserted. The recording
is discarded if any assertion or the zero-error budget fails. Only the cursor overlay and captions
are cosmetic.

**1. Locked until signed in, honest empty state** (13 s)

![Locked until signed in, honest empty state](media/mesh/clip-01-access.gif)

**2. Pair two real nodes with single-use codes** (24 s)

![Pair two real nodes with single-use codes](media/mesh/clip-02-pairing.gif)

**3. Environment scanner and a confirmed, real install** (30 s)

![Environment scanner and a confirmed, real install](media/mesh/clip-03-scanner.gif)

**4. Run, isolate in a Git worktree, cancel, refuse** (62 s)

![Run, isolate in a Git worktree, cancel, refuse](media/mesh/clip-04-jobs.gif)

**5. Offline, automatic reconnect, revoke** (22 s)

![Offline, automatic reconnect, revoke](media/mesh/clip-05-lifecycle.gif)

[Full recording, all five chapters in one MP4 (150 s)](media/mesh/demo.mp4)

All screenshots are 2x PNGs in [`media/mesh/`](media/mesh/):

| Screenshot                                                  | What it shows                    |
| ----------------------------------------------------------- | -------------------------------- |
| [01-locked.png](media/mesh/01-locked.png)                   | Locked until signed in           |
| [02-empty-fleet.png](media/mesh/02-empty-fleet.png)         | Honest empty state               |
| [03-pair-dialog.png](media/mesh/03-pair-dialog.png)         | Pairing code + QR                |
| [04-paired.png](media/mesh/04-paired.png)                   | Node redeemed the code           |
| [05-node-online.png](media/mesh/05-node-online.png)         | Real hardware + live telemetry   |
| [06-two-nodes.png](media/mesh/06-two-nodes.png)             | Two nodes                        |
| [07-scanner.png](media/mesh/07-scanner.png)                 | Environment scanner              |
| [08-install-confirm.png](media/mesh/08-install-confirm.png) | Exact command before install     |
| [09-installed.png](media/mesh/09-installed.png)             | Installed + version after rescan |
| [10-install-log.png](media/mesh/10-install-log.png)         | Streamed install output          |
| [11-job-output.png](media/mesh/11-job-output.png)           | Streamed command output          |
| [12-worktree.png](media/mesh/12-worktree.png)               | Git worktree isolation           |
| [13-cancelled.png](media/mesh/13-cancelled.png)             | Cancelled                        |
| [14-refused.png](media/mesh/14-refused.png)                 | Refused outside allowed roots    |
| [15-offline.png](media/mesh/15-offline.png)                 | Offline: no stale data           |
| [16-revoke-confirm.png](media/mesh/16-revoke-confirm.png)   | Revoke confirmation              |
| [17-revoked.png](media/mesh/17-revoked.png)                 | After revoke                     |

## Honest limits

- Tested on Linux here. Windows and macOS run the same agent tests on CI (`node-agent` job); real
  hardware (GPU telemetry, Windows process trees) still needs your own machines for sign-off.
- Cross-machine transport is exercised over loopback with separate processes, not between real
  machines. TLS/Tailscale are configuration of the same WebSocket and are not exercised here.
- The Android companion does not exist yet: phone pairing (`mobile` devices) is refused by the
  daemon until P8, and the UI says so.
- The Antigravity CLI binary name is unverified, so the scanner flags it instead of guessing.
