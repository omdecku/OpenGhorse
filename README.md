# OpenGhorse

**A personal, community build of [OpenGhost](https://github.com/ANDRETRIPOL/OpenGhost)** — OpenGhost 1.6.2 plus a curated set of extra features, fixes and quality-of-life changes from our pull requests.

[![Download Windows installer](https://img.shields.io/badge/Download-OpenGhorse%201.6.2%20for%20Windows-2f6fed?logo=windows&logoColor=white)](https://github.com/omdecku/OpenGhorse/releases/download/v1.6.2/OpenGhorse-1.6.2-Setup.exe)
[![Download Linux archive](https://img.shields.io/badge/Download-OpenGhorse%201.6.2%20for%20Linux-f6a800?logo=linux&logoColor=white)](https://github.com/omdecku/OpenGhorse/releases/download/v1.6.2/OpenGhorse-1.6.2-linux.tar.gz)
[![Releases](https://img.shields.io/badge/Releases-OpenGhorse-171717)](https://github.com/omdecku/OpenGhorse/releases)
[![Upstream](https://img.shields.io/badge/Upstream-ANDRETRIPOL%2FOpenGhost-171717)](https://github.com/ANDRETRIPOL/OpenGhost)

**v1.6.2**

[Windows version 1.6.2](https://github.com/omdecku/OpenGhorse/releases/download/v1.6.2/OpenGhorse-1.6.2-Setup.exe)

[Linux version 1.6.2](https://github.com/omdecku/OpenGhorse/releases/download/v1.6.2/OpenGhorse-1.6.2-linux.tar.gz)

![OpenGhost explaining AI training with diagrams in the chat](images/readme-visualization.png)

OpenGhorse is the `main` branch of this fork: a single ready-to-use build on top of OpenGhost v1.6.2. It is **not affiliated with or endorsed by the OpenGhost author**; OpenGhost itself lives at [ANDRETRIPOL/OpenGhost](https://github.com/ANDRETRIPOL/OpenGhost) and is MIT licensed. The fork keeps the original license and adds the changes listed below. Everything that makes OpenGhost great — its agent loop, drawings, browser, connectors, plugins, MCP, routines, memory and themes — is still there.

## Download and install

### Windows

1. Download **OpenGhorse-1.6.2-Setup.exe** from [Releases](https://github.com/omdecku/OpenGhorse/releases) (direct link: [OpenGhorse-1.6.2-Setup.exe](https://github.com/omdecku/OpenGhorse/releases/download/v1.6.2/OpenGhorse-1.6.2-Setup.exe)).
2. Run the installer. It is a one-click per-user install: it installs into `%LOCALAPPDATA%\Programs\openghost`, creates the desktop and Start-menu shortcuts and launches the app.
3. The build is **unsigned** (community build), so Windows SmartScreen may show a warning: choose **More info → Run anyway**.
4. OpenGhorse uses the same app id (`com.openghost.app`) and profile folder as OpenGhost 1.6.2. Installing it over an existing OpenGhost 1.6.2 replaces the app files and keeps your chats, settings and API keys on this computer.

System requirements: Windows 10 or 11 x64.

### Linux

1. Download **OpenGhorse-1.6.2-linux.tar.gz** from [Releases](https://github.com/omdecku/OpenGhorse/releases) (direct link: [OpenGhorse-1.6.2-linux.tar.gz](https://github.com/omdecku/OpenGhorse/releases/download/v1.6.2/OpenGhorse-1.6.2-linux.tar.gz)).
2. Extract the archive and start the included `openghost` executable:

```bash
tar -xzf OpenGhorse-1.6.2-linux.tar.gz
# enter the extracted folder and run its openghost executable
```

There is no system installer for Linux: the archive is the application folder itself. The same app id and profile folder as OpenGhost 1.6.2 are used, so existing OpenGhost 1.6.2 data stays available.

### Updates

The in-app updater in OpenGhorse checks the **releases of this fork** (`omdecku/OpenGhorse`), not the upstream repository, so an upstream update will not replace this build. New personal builds are published on the [Releases](https://github.com/omdecku/OpenGhorse/releases) page; install a newer package for your platform (`OpenGhorse-<version>-Setup.exe` on Windows, `OpenGhorse-<version>-linux.tar.gz` on Linux) the same way. If you prefer automatic updates, publish matching releases with numeric `v<major>.<minor>.<patch>` tags on this fork.

To update manually, download the latest package for your platform from Releases and replace the current installation.

## What's in this build

OpenGhorse is based on OpenGhost **1.6.2** and adds:

- **Photo tools** — right-click any photo in the draft tray, sent stack, viewer or Markdown gallery: **Copy image** (real pixels, including the app-kept `ogpic` JPEGs), **Save image as…** in the original PNG/JPEG/WebP format, **Copy image address** for remote images, and **Annotate…** for local photos. A hover action pill over sent photos uses the same actions. Numbered notes and marked PNGs are handed into the composer; oversized photos are refused before a blob or canvas is made.
- **Files blocks that work** — click a file listed in a `files` block to open it in the built-in file viewer; right-click it for **Save as…**, **Show in folder**, **Copy** (the file's text contents) and **Terminal**. The files toolbar has Show in folder and Copy paths, wide Markdown tables stay readable in the viewer, and zero-byte files save correctly.
- **Expandable work log** — the quiet **Work process** fold on a finished reply opens the ordered steps, tool calls, readable thinking (when the provider supplied it) and file diffs; while a turn runs, the same rows are available live.
- **Turn checkpoints and file restore** — restore files from the moment of a chosen user message, with a preview of what will change, a two-click confirmation, busy-folder refusal, and a safety snapshot so the restore can be undone.
- **Export Markdown** — save a chat as Markdown from the chat row's `⋮` menu.
- **Auto mode v2** — Auto trusts the project folder and the OS temp folder, resolves paths instead of guessing from `..`, allows target-checked deletes inside the workspace, protects `.git`, `.ssh`, `.aws` and `.gnupg`, starts helpers automatically in Auto/Full, and offers **Always allow** on Auto approval cards (stored per project folder and resettable from the chat menu). Outside the project, the inherited HowDeploy #47 policy lets read-only shell commands and `/dev/null` redirects run in Auto; other outside-project work still asks.
- **Models, plugins and helpers** — pinned model shortlist with optional per-pinned reasoning effort; per-model extra instructions and always-on skills; per-model plugin scope; plugin lifecycle hooks from installed plugins (Claude Code / Codex plugin hooks run through the rules engine); per-helper model and effort choice; optional `readonly` helpers that can only read files and pages and never edit files, run commands or save attachments; a composer context-usage ring; remembering the main window's position, size and maximized state.
- **OpenGhost 1.6.2** — everything in the upstream v1.6.2 release: connectors, plugins and MCP management, image/video/audio generation, improved Quick Chat and split view, multi-model cards, themes, skills, routines, calendar/notepad/memory, and the built-in browser with its own cursor.
- **Seven HowDeploy pull requests carried in this fork** — #46 (concentric provider wheel and quick Add Provider), #47 (read-only shell commands and `/dev/null` redirects in Auto), #51 (glass reload button, Shift+click relaunch), #53 (app-shell/accent themes, backdrop dimming, custom themes), #57 (remember effort and Fast per model for new chats), #58 (OpenAI persistent reasoning mode and effort wire translation), #61 (local ACP/A2A agent messages with opt-in incoming requests). The other HowDeploy PRs were already incorporated into upstream OpenGhost 1.6.2 in native form.

Some experimental work from our pull requests is intentionally **not** included (for example the experimental Antigravity ACP runtime). Open pull requests can be followed in the [upstream repository](https://github.com/ANDRETRIPOL/OpenGhost/pulls?q=is%3Apr+author%3Aomdecku).

## Build it yourself

You need Node.js 22 or newer and npm.

```powershell
npm ci
npm start          # run the app from source
npm run dist       # Windows NSIS installer -> dist/OpenGhorse-<version>-Setup.exe
```

The same code builds on macOS and Linux on those systems:

- macOS: `npm run dist:mac` → `dist/OpenGhorse-<version>-mac.dmg`
- Linux: `npm run dist:linux` → `dist/OpenGhorse-<version>-linux.tar.gz`

`npm start` runs the app from the source tree without installing it. A packaged Windows build can be tested from `dist/win-unpacked/OpenGhost.exe`.

The fork has a **Publish Linux release build** GitHub Actions workflow (`workflow_dispatch` with a release tag input) that builds `OpenGhorse-<version>-linux.tar.gz` on `ubuntu-latest`, runs the same package and smoke checks as upstream, and attaches the archive to the release. Prebuilt macOS packages are intentionally not published because unsigned DMGs are blocked by Gatekeeper; macOS can still be built from source manually.

## Privacy and keys

OpenGhorse is the same desktop app as OpenGhost: nothing is sent anywhere until you connect a provider or ask the agent to act. API keys and sign-ins are stored encrypted by the operating system on your computer, chats can be locked with a password, and the settings and memory stay in the standard local app profile.

## Upstream and credits

- Original project: **[ANDRETRIPOL/OpenGhost](https://github.com/ANDRETRIPOL/OpenGhost)** by [@ANDRETRIPOL](https://github.com/ANDRETRIPOL) — MIT License (`LICENSE` in this repository).
- OpenGhost 1.6.2 is the base of this build.
- Thanks to everyone whose ideas, bug reports and pull requests shaped the extra features in this fork, including the upstream contributors and reviewers listed in the upstream README.
- This fork is maintained by [@omdecku](https://github.com/omdecku). It is a personal build and is not affiliated with the OpenGhost author. Upstream's own [README](https://github.com/ANDRETRIPOL/OpenGhost#readme) remains the primary description of what OpenGhost is and does.

## Building on OpenGhost

If you publish another fork or build, please make clear that it is not the original OpenGhost and not affiliated with its author. Please keep the MIT license and credit upstream.

## License

[MIT](LICENSE) — same license as OpenGhost. Copyright (c) 2026 Andrew and OpenGhost contributors.
