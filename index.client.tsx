import type {
  PluginButtonRegistration,
  PluginClientContext,
  PluginScreenProps,
  PluginSidebarItemProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { DesktopComposerToggle } from "./client/desktop-composer";
import { DesktopControlView } from "./client/desktop-screen";
import { DesktopSettingsScreen } from "./client/desktop-settings";
import { WorkQueueView } from "./client/queue-screen";
import {
  getQueueSnapshot,
  getTotalQueuedCount,
  getWorkspaceQueueSummary,
  startQueueStore,
  subscribeQueueStore,
  useQueueSnapshot,
} from "./client/queue-store";
import { QueueTimelineCard, QueueWorkspaceBadge } from "./client/queue-widgets";
import {
  QUEUE_TIMELINE_KIND,
  QUEUE_TIMELINE_VERSION,
  queueEnqueueRpc,
  queueTimelineItemDataSchema,
} from "./shared/queue-contracts";

function DesktopSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Monitor"
      active={currentScreen?.screenId === "desktop"}
      onPress={() => openScreen({ screenId: "desktop" })}
    />
  );
}

function QueueSidebarItem({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const snapshot = useQueueSnapshot();
  const totalQueued = getTotalQueuedCount(snapshot);
  const activeLocks = snapshot?.projects.filter((p) => p.lock !== null).length ?? 0;

  return (
    <SidebarRow
      icon="ListOrdered"
      active={currentScreen?.screenId === "queue"}
      onPress={() => openScreen({ screenId: "queue" })}
      trailing={
        totalQueued > 0 || activeLocks > 0 ? (
          <View
            style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: 10,
              backgroundColor:
                totalQueued > 0 ? theme.colors.accent : theme.colors.surface2,
            }}
          >
            <Text
              style={{
                color:
                  totalQueued > 0
                    ? theme.colors.accentForeground
                    : theme.colors.foregroundMuted,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              {totalQueued > 0 ? String(totalQueued) : `${activeLocks}L`}
            </Text>
          </View>
        ) : undefined
      }
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const stopQueueStore = startQueueStore(client);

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

  function QueueScreen(props: PluginScreenProps) {
    return <WorkQueueView {...props} />;
  }

  function QueuePanel(props: PluginWorkspacePanelProps) {
    return <WorkQueueView {...props} workspaceId={props.workspaceId} />;
  }

  client.addScreen({
    id: "desktop",
    title: "Desktop Control",
    Component: DesktopScreen,
  });

  client.addScreen({
    id: "queue",
    title: "Work Queue",
    Component: QueueScreen,
  });

  client.addSidebarHeaderItem({
    id: "desktop",
    title: "Desktop",
    Component: DesktopSidebarItem,
  });

  client.addSidebarHeaderItem({
    id: "queue",
    title: "Queue",
    Component: QueueSidebarItem,
  });

  client.addWorkspacePanel({
    id: "desktop",
    title: "Desktop",
    icon: "Monitor",
    locations: ["workspace", "explorer"],
    Component: DesktopPanel,
  });

  client.addWorkspacePanel({
    id: "queue",
    title: "Queue",
    icon: "ListOrdered",
    locations: ["workspace", "explorer"],
    Component: QueuePanel,
  });

  client.addWorkspaceRowBadgeItem({
    id: "work-queue-badge",
    title: "Work queue status",
    icon: "ListOrdered",
    Component: QueueWorkspaceBadge,
  });

  client.addTimelineRenderer({
    kind: QUEUE_TIMELINE_KIND,
    version: QUEUE_TIMELINE_VERSION,
    schema: queueTimelineItemDataSchema,
    Component: QueueTimelineCard,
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

  // Slash commands: /q <message> and /queue <message>
  for (const name of ["q", "queue"] as const) {
    client.addSlashCommand({
      name,
      description: "Send a message through the project work queue (waits if another workspace holds the lock)",
      argumentHint: "<message>",
      context: "agent",
      async onSubmit({ agent, args, rpc }) {
        const text = args.trim();
        if (!text) return;
        await rpc(queueEnqueueRpc, { agentId: agent.id, text, priority: "normal" });
      },
    });
  }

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
    id: "open-work-queue",
    title: "Open Work Queue",
    icon: "ListOrdered",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "queue" });
    },
  });

  client.addCommandCenterItem({
    id: "open-work-queue-explorer",
    title: "Open Work Queue beside chat (Explorer)",
    icon: "ListOrdered",
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("queue", { location: "explorer" });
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

  // Track workspaces for header buttons ("Desktop" + "Queue") and project lookup.
  const desktopButtons = new Map<string, PluginButtonRegistration>();
  const queueHeaderButtons = new Map<
    string,
    { reg: PluginButtonRegistration; lastLabel: string }
  >();
  const workspaceProjects = new Map<string, string>();

  // Track top-level agents for live Composer Pills ("Queue / Lock held / Locked by ...").
  const agentPills = new Map<
    string,
    {
      workspaceId: string;
      reg: PluginButtonRegistration;
      lastKey: string;
    }
  >();
  let disposed = false;

  function computeQueueHeaderLabel(workspaceId: string): string {
    const projectId = workspaceProjects.get(workspaceId);
    const summary = getWorkspaceQueueSummary(getQueueSnapshot(), projectId, workspaceId);
    if (summary.firstPosition !== null) {
      return `Queue #${summary.firstPosition}`;
    }
    if (summary.totalProjectQueued > 0) {
      return `Queue (${summary.totalProjectQueued})`;
    }
    if (summary.holdsLock) {
      return "Lock";
    }
    return "Queue";
  }

  function computeComposerPillPresentation(workspaceId: string): {
    title: string;
    label: string;
    icon: string;
  } {
    const projectId = workspaceProjects.get(workspaceId);
    const summary = getWorkspaceQueueSummary(getQueueSnapshot(), projectId, workspaceId);

    if (summary.lockedByOther) {
      const holder = summary.lockHolderName ?? "another workspace";
      const posSuffix =
        summary.firstPosition !== null ? ` · #${summary.firstPosition}` : "";
      return {
        title: `Project locked by ${holder}. Click to queue typed message or open queue.`,
        label: `Queue${posSuffix} (Locked: ${holder})`,
        icon: "Lock",
      };
    }

    if (summary.holdsLock) {
      const subSuffix =
        summary.activeSubagentCount > 0 ? ` +${summary.activeSubagentCount} sub` : "";
      const qSuffix =
        summary.totalProjectQueued > 0 ? ` · ${summary.totalProjectQueued} queued` : "";
      return {
        title: "This workspace holds the project lock. Click to queue a follow-up or view queue.",
        label: `Lock held${subSuffix}${qSuffix}`,
        icon: "Lock",
      };
    }

    if (summary.firstPosition !== null) {
      return {
        title: `Queued #${summary.firstPosition} in project. Click to queue another message or open queue.`,
        label: `Queue · #${summary.firstPosition}`,
        icon: "Clock",
      };
    }

    return {
      title: "Queue typed message through project lock (or open Work Queue)",
      label: "Queue",
      icon: "ListOrdered",
    };
  }

  function refreshAllQueueButtons() {
    for (const [workspaceId, entry] of queueHeaderButtons.entries()) {
      const nextLabel = computeQueueHeaderLabel(workspaceId);
      if (nextLabel !== entry.lastLabel) {
        entry.lastLabel = nextLabel;
        entry.reg.update({ label: nextLabel });
      }
    }
    for (const entry of agentPills.values()) {
      const next = computeComposerPillPresentation(entry.workspaceId);
      const nextKey = `${next.icon}|${next.label}|${next.title}`;
      if (nextKey !== entry.lastKey) {
        entry.lastKey = nextKey;
        entry.reg.update({ title: next.title, label: next.label, icon: next.icon });
      }
    }
  }

  const unsubscribeQueueStore = subscribeQueueStore(refreshAllQueueButtons);

  function ensureWorkspaceButtons(workspaceId: string, projectId: string): boolean {
    const prevProjectId = workspaceProjects.get(workspaceId);
    workspaceProjects.set(workspaceId, projectId);
    if (disposed) return false;

    let addedOrChanged = prevProjectId !== projectId;

    if (!desktopButtons.has(workspaceId)) {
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
      desktopButtons.set(workspaceId, reg);
      addedOrChanged = true;
    }

    if (!queueHeaderButtons.has(workspaceId)) {
      const initialLabel = computeQueueHeaderLabel(workspaceId);
      const reg = client.addHeaderButton({
        id: "watch-queue",
        workspaceId,
        button: {
          title: "Open Work Queue beside chat",
          label: initialLabel,
          icon: "ListOrdered",
          behavior: {
            kind: "action",
            onPress() {
              client.openPanel("queue", { workspaceId, location: "explorer" });
            },
          },
        },
      });
      queueHeaderButtons.set(workspaceId, { reg, lastLabel: initialLabel });
      addedOrChanged = true;
    }

    return addedOrChanged;
  }

  function removeWorkspaceButtons(workspaceId: string) {
    workspaceProjects.delete(workspaceId);
    const desk = desktopButtons.get(workspaceId);
    if (desk) {
      desk.remove();
      desktopButtons.delete(workspaceId);
    }
    const q = queueHeaderButtons.get(workspaceId);
    if (q) {
      q.reg.remove();
      queueHeaderButtons.delete(workspaceId);
    }
  }

  function ensureAgentPill(agentId: string, workspaceId: string) {
    if (disposed || agentPills.has(agentId)) return;
    const initial = computeComposerPillPresentation(workspaceId);
    const initialKey = `${initial.icon}|${initial.label}|${initial.title}`;
    const reg = client.addComposerPill({
      id: "work-queue-pill",
      workspaceId,
      agentId,
      button: {
        title: initial.title,
        label: initial.label,
        icon: initial.icon,
        behavior: {
          kind: "action",
          async onPress() {
            const composer = client.composers({ agentId })[0];
            const draft = composer?.prompt.trim() ?? "";
            if (draft.length > 0 && composer) {
              composer.setPrompt("");
              try {
                await client.rpc(queueEnqueueRpc, {
                  agentId,
                  text: draft,
                  priority: "normal",
                });
              } catch (err) {
                // Restore draft if queueing failed.
                composer.setPrompt(draft);
                throw err;
              }
              return;
            }
            client.openPanel("queue", { workspaceId, location: "explorer" });
          },
        },
      },
    });
    agentPills.set(agentId, { workspaceId, reg, lastKey: initialKey });
  }

  function removeAgentPill(agentId: string) {
    const existing = agentPills.get(agentId);
    if (existing) {
      existing.reg.remove();
      agentPills.delete(agentId);
    }
  }

  void client.paseo.workspaces
    .list()
    .then((result) => {
      for (const ws of result.entries) {
        ensureWorkspaceButtons(ws.id, ws.projectId);
      }
      refreshAllQueueButtons();
    })
    .catch(() => {});

  const unsubscribeWorkspaces = client.paseo.workspaces.subscribe((update) => {
    if (update.kind === "remove") {
      removeWorkspaceButtons(update.id);
      return;
    }
    if (update.kind === "upsert") {
      const changed = ensureWorkspaceButtons(update.workspace.id, update.workspace.projectId);
      if (changed) {
        refreshAllQueueButtons();
      }
    }
  });

  function isSubagentSnapshot(agent: {
    labels?: Record<string, string>;
    background?: boolean;
  }): boolean {
    if (agent.background) return true;
    const labels = agent.labels;
    if (!labels) return false;
    return Boolean(
      labels.parentAgentId ||
        labels["paseo.parentAgentId"] ||
        labels["paseo:parent-agent-id"] ||
        labels["parent_agent_id"],
    );
  }

  void client.paseo.agents
    .list()
    .then((result) => {
      for (const entry of result.entries) {
        const a = entry.agent;
        // Sub-agents are exempt from queueing, so only attach the queue pill to top-level agents.
        if (!isSubagentSnapshot(a) && a.workspaceId) {
          ensureAgentPill(a.id, a.workspaceId);
        }
      }
      refreshAllQueueButtons();
    })
    .catch(() => {});

  const unsubscribeAgents = client.paseo.agents.subscribe((update) => {
    if (update.kind === "remove") {
      removeAgentPill(update.agentId);
      return;
    }
    if (update.kind === "upsert") {
      const a = update.agent;
      if (!isSubagentSnapshot(a) && a.workspaceId) {
        ensureAgentPill(a.id, a.workspaceId);
      } else {
        removeAgentPill(a.id);
      }
    }
  });

  return () => {
    disposed = true;
    unsubscribeQueueStore();
    unsubscribeWorkspaces();
    unsubscribeAgents();
    stopQueueStore();
    for (const reg of desktopButtons.values()) reg.remove();
    desktopButtons.clear();
    for (const { reg } of queueHeaderButtons.values()) reg.remove();
    queueHeaderButtons.clear();
    for (const { reg } of agentPills.values()) reg.remove();
    agentPills.clear();
  };
}
