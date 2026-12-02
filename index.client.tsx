import type {
  PluginButtonRegistration,
  PluginClientContext,
  PluginScreenProps,
  PluginSidebarItemProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { DesktopComposerToggle } from "./client/desktop-composer";
import { DesktopControlView } from "./client/desktop-screen";
import { DesktopSettingsScreen } from "./client/desktop-settings";

function DesktopSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Monitor"
      active={currentScreen?.screenId === "desktop"}
      onPress={() => openScreen({ screenId: "desktop" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  function DesktopScreen(props: PluginScreenProps) {
    return (
      <DesktopControlView
        {...props}
        onOpenSettings={() => client.openSettings("settings")}
      />
    );
  }

  function DesktopPanel(props: PluginWorkspacePanelProps) {
    return (
      <DesktopControlView
        {...props}
        onOpenSettings={() => client.openSettings("settings")}
      />
    );
  }

  client.addScreen({
    id: "desktop",
    title: "Desktop Control",
    Component: DesktopScreen,
  });

  client.addSidebarHeaderItem({
    id: "desktop",
    title: "Desktop",
    Component: DesktopSidebarItem,
  });

  client.addWorkspacePanel({
    id: "desktop",
    title: "Desktop",
    icon: "Monitor",
    locations: ["workspace", "explorer"],
    Component: DesktopPanel,
  });

  client.addSettingsScreen({
    id: "settings",
    title: "Computer Control",
    icon: "Monitor",
    Component: DesktopSettingsScreen,
  });

  client.addComposerItem({
    id: "desktop-control-toggle",
    Component: DesktopComposerToggle,
  });

  client.addCommandCenterItem({
    id: "open-desktop-control",
    title: "Open Desktop Control",
    icon: "Monitor",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "desktop" });
    },
  });

  client.addCommandCenterItem({
    id: "open-desktop-explorer",
    title: "Watch Desktop beside chat (Explorer)",
    icon: "Monitor",
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("desktop", { location: "explorer" });
    },
  });

  client.addCommandCenterItem({
    id: "open-desktop-panel",
    title: "Open Desktop Panel Tab",
    icon: "Monitor",
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("desktop", { location: "workspace" });
    },
  });

  client.addCommandCenterItem({
    id: "open-desktop-settings",
    title: "Computer Control Settings",
    icon: "Settings",
    context: "global",
    onSelect({ openSettings }) {
      openSettings("settings");
    },
  });

  // Add a one-click "Desktop" button to the top header bar of every workspace on this host.
  const headerButtons = new Map<string, PluginButtonRegistration>();
  let disposed = false;

  function ensureHeaderButton(workspaceId: string) {
    if (disposed || headerButtons.has(workspaceId)) {
      return;
    }
    const reg = client.addHeaderButton({
      id: "watch-desktop",
      workspaceId,
      button: {
        title: "Watch Desktop beside chat",
        label: "Desktop",
        icon: "Monitor",
        behavior: {
          kind: "action",
          onPress() {
            client.openPanel("desktop", { workspaceId, location: "explorer" });
          },
        },
      },
    });
    headerButtons.set(workspaceId, reg);
  }

  function removeHeaderButton(workspaceId: string) {
    const existing = headerButtons.get(workspaceId);
    if (existing) {
      existing.remove();
      headerButtons.delete(workspaceId);
    }
  }

  void client.paseo.workspaces
    .list()
    .then((result) => {
      for (const ws of result.entries) {
        if (!ws.archivedAt) {
          ensureHeaderButton(ws.id);
        }
      }
    })
    .catch(() => {});

  const unsubscribeWorkspaces = client.paseo.workspaces.subscribe((update) => {
    const ws = update.workspace;
    if (!ws) return;
    if (ws.archivedAt) {
      removeHeaderButton(ws.id);
    } else {
      ensureHeaderButton(ws.id);
    }
  });

  return () => {
    disposed = true;
    unsubscribeWorkspaces();
    for (const reg of headerButtons.values()) {
      reg.remove();
    }
    headerButtons.clear();
  };
}
