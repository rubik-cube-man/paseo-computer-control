# paseo-computer-control

A [Paseo](https://paseo.sh) plugin that adds **live interactive desktop control** and **computer-use agent tools** for Windows daemon hosts.

## Features

### Interactive Desktop Control UI
- **Sidebar item, full screen, workspace & Explorer side-by-side panel, and Command Center actions** so you can watch and drive your Windows desktop beside an active agent chat from Paseo desktop, web, or mobile (e.g. over Tailscale).
- **On-screen control indicator & emergency Stop button**: automatically draws a click-through orange border around every monitor plus a top-center **Stop Control** pill whenever an agent is controlling the desktop. Hides automatically when the turn ends, or immediately stops desktop control and interrupts the agent if clicked.
- **Live screen streaming** with configurable FPS (1–15), JPEG quality, max width, multi-monitor picker (`Primary`, `All Displays`, or individual displays), cursor rendering, pause/resume, and manual snapshots.
- **Full pointer & keyboard control**: left/double/right/middle click, move, two-tap drag, directional scroll, Unicode text typing, custom hotkeys (`ctrl+shift+p`, `win+r`, etc.), and quick-key presets.
- **Window manager**: list visible windows with process/PID/bounds, focus, minimize, maximize, restore, or close.
- **Clipboard sync**: read from or write to the Windows host clipboard and copy to your current Paseo client device.

### Agent Computer-Use Tools
Attached automatically via Paseo's `agent.open.before` hook (configurable globally in **Settings → Plugins → Computer Control** and per-agent via the **Desktop control** composer toggle):

- `desktop_list_displays` — enumerate monitors, virtual desktop bounds, DPI scale, cursor position, and active window.
- `desktop_screenshot` — capture a monitor, all monitors, or a region to disk with physical/image coordinate metadata.
- `desktop_mouse_action` — move, click, double-click, right-click, down/up, drag, and scroll (supports both `desktop` physical pixels and `screenshot` coordinates auto-mapped from the agent's latest screenshot).
- `desktop_keyboard_type` — Unicode text input via Win32 `SendInput`.
- `desktop_keyboard_press` — key taps, holds, and hotkey combinations.
- `desktop_list_windows` — list visible top-level windows.
- `desktop_window_action` — focus, minimize, maximize, restore, move/resize, or close windows.
- `desktop_clipboard` — get or set Windows clipboard text.
- `desktop_wait` — short bounded waits for UI transitions.

### Per-Project Work Queue & Locks
- **One active workspace per project**: when a top-level agent runs in a workspace, that workspace acquires the project's lock so other workspaces in the same project don't fight over shared directories/checkouts.
- **Sub-agent tree awareness**: sub-agents (`parentAgentId != null` or nested child workspaces) are never blocked by locks, never lock their own project, and **keep their parent workspace's lock alive** across nested directories/workspaces/projects even while the parent agent is sleeping (with a configurable handoff grace window after a sub-agent finishes).
- **Queue from anywhere**: use `/q <message>`, `/queue <message>`, or click the live **Queue** composer pill above any top-level agent's input box. Normal Send remains available as an immediate override.
- **Clear visibility & priority control**:
  - **Sidebar workspace badges** (`Lock`, `Lock (+N sub)`, `Queued #1`)
  - **Live chat timeline cards** showing real-time queue position (`Queued #2 of 3`) with inline **Move to #1**, **Up**, **Down**, **Run Now**, and **Cancel** buttons
  - **Per-project Work Queue overview** (Sidebar **Queue** screen, Workspace/Explorer **Queue** panel, and **Queue** workspace header button) with lock holder + active sub-agent tree view, reprioritization, and manual **Release Lock**.

## How It Works

Instead of requiring native Node addons (`node-gyp`, Python, or C++ build tools), the server runtime compiles a self-contained C# `.NET Framework 4` helper once on demand using Windows' built-in `csc.exe`, caches the binary in `%TEMP%\paseo-computer-control\bin`, and communicates with it over newline-delimited JSON stdin/stdout.

The helper enables **Per-Monitor DPI Awareness V2** and uses native Win32 `SendInput`, `CopyFromScreen`, `DrawIconEx`, `EnumWindows`, `AttachThreadInput`/`SetForegroundWindow`, and an STA clipboard thread.

## Requirements

- Paseo `>=0.18.2` with plugins enabled (`"pluginsEnabled": true` in `~/.paseo/config.json`)
- Windows 10 or Windows 11 daemon host with `.NET Framework 4.x` (`csc.exe`)

## Local Development

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/paseo-computer-control
paseo plugin reload paseo-computer-control
paseo plugin logs paseo-computer-control
```

## Install from GitHub

```bash
paseo plugin install github:rubik-cube-man/paseo-computer-control --ref main
```
