# Installable control plane

## User path

Open the Windows app, try the offline helper, then configure the provider you intend to use. Model requests never silently move to another provider. A terminal opened from the Hub is controlled by the local user and starts in the selected workspace; the remote mesh has no terminal endpoint.

In **Workflows**, add an Approval step and an Inventory step. Drag a connection from Approval to Inventory, save and run. Approve on the canvas or in the task list. Capture a note with a source and search for a word unique to its content. Use **Mesh** to enroll a phone or node and revoke it later.

## Architecture

- **Desktop:** Electron starts a bundled Fastify daemon as a utility process. The renderer is sandboxed and serves the production React/Tailwind UI on loopback. The Windows install keeps user data outside the installation directory.
- **State:** SQLite stores tasks, workflow and job snapshots, notes/FTS, messages and enrolled-device token hashes. Active jobs interrupted by a restart fail explicitly instead of repeating work silently. Node telemetry is refreshed independently.
- **Network:** The desktop HTTP surface restricts socket, Host, and Origin. The opt-in mesh listener uses its own HTTPS/WSS port; Android and the node agent pin the exact SHA-256 of its certificate. Pair bundles expire, may be used once, and are scope-specific. Pair only from a device you control; a paired mobile can read notes and local chat and operate jobs.
- **Runtimes:** Only the desktop can launch a terminal, read a Git diff, authorize approved package manager operations, or set an API key. Cloud keys are encrypted locally; the Windows master key is protected by user-scoped DPAPI. Signed-in CLI auth remains owned by each CLI. Untrusted public web pages go through a bounded text-only fetcher with public-address checks, not a privileged browser.
- **Companion:** Android needs no cloud login for the private mesh. Its token is stored under Android Keystore protection. If you change the desktop address, verify the newly displayed address and pair again; a revoked or expired configuration should not be worked around by disabling TLS checks.

## Verification and proof

`pnpm verify` runs format, type, lint, test and build gates. `pnpm e2e` exercises the shell and real control plane in Chromium. `pnpm proof control-plane --commit` records a continuous walkthrough from the production build and a disposable daemon. The loopback pairing client in that recording is a test client, not real handset footage; platform smoke checks run separately in GitHub Actions.

- [Walkthrough video](media/control-plane/demo.mp4)
- [Workflow approval screenshot](media/control-plane/03-approval-gate.png)
- [Memory search screenshot](media/control-plane/05-memory.png)
- [Mesh pairing screenshot](media/control-plane/06-mesh.png)

**Showcase:** AetherOS connects an approval gate to a real inventory step, makes the work visible on a task board, and pairs a phone over a pinned TLS link without sending workspace notes to a third party. [Watch the walkthrough](media/control-plane/demo.mp4).

## Limits

No exposure to the public Internet is supported. Workflows run trusted typed operations rather than unsandboxed remote shell commands. Network providers, CLI account state and model pulls need the user's own infrastructure; the first-run local helper remains usable without them. The URL reader reads public IPv4 HTML/text, not authenticated or JavaScript-rendered pages. Windows package management depends on winget, permissions and vendor installers. No code-signing certificate or Play distribution is implied.
