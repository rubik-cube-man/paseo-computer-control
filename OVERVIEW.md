Computer Control adds interactive desktop viewing and input control to Paseo, along with computer-use tools for agents running on a Windows daemon host.

The plugin compiles and runs a small local .NET Framework Win32 helper process on the Windows daemon machine. No native Node modules or extra system packages are required. Per-monitor DPI awareness keeps multi-monitor screenshots, window bounds, and pointer coordinates aligned in physical pixels.

## Requirements

- Paseo 0.18.2 or newer on the daemon and connected apps
- Windows 10 or Windows 11 on the daemon host, with the built-in .NET Framework 4 compiler (`csc.exe`) available under `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319`
- An interactive desktop session on the Windows host (locked screens or headless service sessions cannot be captured or driven by Win32 input APIs)

## Capabilities

- Live Desktop Control screen, sidebar item, workspace and Explorer side-by-side panel, and Command Center actions for viewing any monitor or the full virtual desktop
- Click-through orange border around all monitors and a top-center Stop Control button while an agent is controlling the desktop, hiding automatically when the turn ends or immediately canceling control when clicked
- Interactive pointer modes (left click, double click, right click, middle click, move, and two-tap drag), directional scrolling, layout-aware text typing, quick key presets, and custom hotkeys
- Window manager modal for listing, focusing, minimizing, maximizing, restoring, and closing visible windows
- Host clipboard modal for reading from and writing to the Windows clipboard
- Nine agent tools attached through `agent.open.before`: `desktop_list_displays`, `desktop_screenshot`, `desktop_mouse_action`, `desktop_keyboard_type`, `desktop_keyboard_press`, `desktop_list_windows`, `desktop_window_action`, `desktop_clipboard`, and `desktop_wait`
- Per-agent composer toggle to enable or disable desktop control tools on individual agents
- Per-project work queue and lock manager: queue messages via `/q`, `/queue`, or the composer Queue pill so only one workspace works per project at a time while sub-agents remain unblocked and keep their parent workspace lock alive across nested workspaces/projects, with sidebar badges, live chat queue cards, and a per-project queue overview for reprioritizing or canceling work

## Settings

Configure the plugin under Settings > Plugins > Computer Control:

- Agent tool access: attach tools to all interactive agents, require per-agent opt-in through the composer toggle, or disable agent tools completely
- Allow background agents: control whether background helper agents receive desktop tools
- Append usage instructions: add short coordinate-mapping and screenshot-verification guidance to agent prompts
- Allow closing windows: enable or disable sending `WM_CLOSE` from the UI and agent tools
- Agent screenshot max width: maximum image width saved for agent inspection
- Live desktop stream options: frame rate (1 to 15 FPS), JPEG quality (45% to 90%), stream max width, and cursor rendering

## Data, permissions, and limits

- Screen captures, window titles, cursor coordinates, and clipboard text stay between your Paseo daemon and connected Paseo clients; the plugin makes no external network requests.
- Agent screenshots are saved temporarily under the host OS temp directory (`paseo-computer-control/screenshots`) and automatically pruned to keep at most 40 recent files.
- Win32 UIPI prevents an unelevated Paseo daemon from sending input to elevated (Administrator) windows unless Paseo itself runs with matching privileges.
- Non-Windows daemon hosts report desktop control as unavailable without crashing the plugin.
