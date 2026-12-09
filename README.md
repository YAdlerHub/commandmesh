# AetherOS / CommandMesh

A local-first control plane for AI chats, approved workflows, notes and devices. AetherOS is the desktop application; CommandMesh is its pinned, private-network companion and node protocol. This branch is a functional preview, not a feature-parity claim.

## Install and pair

1. Download the Windows x64 setup EXE and Android APK from [GitHub Releases](https://github.com/YAdlerHub/commandmesh/releases). Compare each file's SHA-256 with the release's checksum before installing. The Windows preview is not Authenticode-signed; Windows can display a publisher or SmartScreen warning. The Android preview is signed for sideloading, not for Play distribution.
2. Run the EXE, open **AetherOS**, and select **AI & CLI Hub**. Send “Which tasks are waiting?” to the **Workspace helper** to check the installation without creating an account or downloading a model.
3. If you want model chat, choose a detected CLI you have signed in to, use Ollama with a downloaded model, or add your own API key in the Hub. The built-in helper is a deterministic status and onboarding tool, not an LLM. Subscription CLIs and billed APIs are separate.
4. On your Android device, install the APK from a trusted file location. If Android asks, allow installs from that location for this installation only. Connect both devices to the same trusted Wi-Fi.
5. From Windows, open **Mesh** and generate a phone pairing QR. From Android, open **Settings & Pairing** and scan it or paste the pairing JSON. If asked by Windows Firewall, allow the mesh listener only on a trusted private network. Do not forward the mesh port to the public Internet.

Windows tray options include open, close to tray, startup at login, and quit. Use **Ctrl+Shift+Space** for the quick command bar. Use the Hub workspace selector to pick an absolute directory for terminal and Git diff operations. It starts in a dedicated AetherOS workspace.

## What this preview includes

| Area      | Working scope                                                                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hub       | Offline helper, detected CLI adapters, Ollama and optional cloud APIs, local terminal and Git working-tree diff, token counts where the provider supplies them. The vault is Windows DPAPI-protected. |
| Workflows | Drag-and-drop DAGs with inventory, delay, approval and Markdown capture steps. Dedicated execution persists status, handles rejection and stops cancelled runs.                                       |
| Tasks     | Task board, manual approvals, inventory jobs, branch/PR references, live run state and outputs.                                                                                                       |
| Memory    | SQLite full-text search, Markdown capture and deletion, source URLs and navigable Wiki links.                                                                                                         |
| Mesh      | Hardware and installed-tool inventory, pinned HTTPS enrollment, outbound node and mobile WebSockets, and per-device revocation.                                                                       |
| Utilities | Local prompt library, pasted secret and bounded regex scanning, public-URL text reader, runtime install/update and Ollama pull where supported.                                                       |
| Android   | Native companion for local chat, workflows and approvals, live nodes, tasks and notes, device enrollment and disconnect.                                                                              |

Third-party model access depends on installed versions, provider permissions and billing. The preview does not use cloud or subscription credentials for Android/node requests. Node jobs are restricted to diagnostics and do not accept an arbitrary shell command. No public remote relay, Firebase/Google account sign-in, autonomous browser control, vector project indexing, or automatic Git/PR writes are included.

## Build from source

Install Node.js 22.18+ and pnpm 10.28, then:

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm e2e
pnpm start
```

Open [the local control plane](http://127.0.0.1:4317). Admin routes bind to loopback; a separate HTTPS listener opens for pairing and remains accessible only to authorized mesh clients. Set `AETHEROS_DATA_DIR` and `AETHEROS_WORKSPACE_DIR` for a disposable development setup. To use a private overlay network, configure `AETHEROS_MESH_HOST` and `AETHEROS_MESH_ADVERTISE_HOST` for its interface and reachable address. See [the security and setup guide](docs/features/control-plane.md) first.

- **Windows:** From an x64 Windows build host run `pnpm --filter "@aetheros/desktop^..." run build` and `pnpm --filter @aetheros/desktop run package:win`. The output is under `apps/desktop/dist/release/`.
- **Android:** In `apps/mobile`, use JDK 17, the installed Android SDK and the checked-in wrapper: `./gradlew assembleDebug testDebugUnitTest lintDebug`. Install `app/build/outputs/apk/debug/app-debug.apk` on an emulator or device. See [the Android guide](apps/mobile/README.md).
- **Node agent:** See [the node agent guide](node-agent/README.md). Only use a pairing bundle issued by your own desktop app.

## Verification and roadmap

The [development roadmap](docs/ROADMAP.md) separates preview behavior from gated follow-ups. See [competitive research](docs/COMPETITIVE-RESEARCH.md) for what informed the design, and [the control-plane guide](docs/features/control-plane.md) for the recorded walkthrough and verification commands.
