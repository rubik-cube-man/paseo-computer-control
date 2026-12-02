import type {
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

  return () => {};
}
