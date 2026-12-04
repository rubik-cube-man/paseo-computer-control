import {
  type PluginTimelineItemProps,
  type PluginWorkspaceRowBadgeItemProps,
  useRpc,
  useWorkspace,
} from "@getpaseo/plugin/client";
import { Icon, WorkspaceRowBadge, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type QueueTimelineItemData,
  queueCancelRpc,
  queueDispatchNowRpc,
  queueReorderRpc,
} from "../shared/queue-contracts";
import {
  findQueuedItem,
  getWorkspaceQueueSummary,
  useQueueSnapshot,
} from "./queue-store";

export function QueueWorkspaceBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const projectId = useWorkspace(workspaceId, (ws) => ws.projectId);
  const snapshot = useQueueSnapshot();
  const summary = getWorkspaceQueueSummary(snapshot, projectId, workspaceId);

  if (summary.holdsLock) {
    const label =
      summary.activeSubagentCount > 0
        ? `Lock (+${summary.activeSubagentCount} sub)`
        : "Lock";
    return <WorkspaceRowBadge icon="Lock" label={label} tone="warning" />;
  }

  if (summary.firstPosition !== null) {
    const extra = summary.workspaceQueuedItems.length - 1;
    const label =
      extra > 0
        ? `Queued #${summary.firstPosition} (+${extra})`
        : `Queued #${summary.firstPosition}`;
    return <WorkspaceRowBadge icon="Clock" label={label} tone="info" />;
  }

  return null;
}

export function QueueTimelineCard({
  theme,
  item,
}: PluginTimelineItemProps<QueueTimelineItemData>) {
  const snapshot = useQueueSnapshot();
  const toast = useToast();
  const reorder = useRpc(queueReorderRpc);
  const cancel = useRpc(queueCancelRpc);
  const dispatchNow = useRpc(queueDispatchNowRpc);

  const liveMatch = findQueuedItem(snapshot, item.data.queueItemId);
  const historyEntry = snapshot?.recentHistory[item.data.queueItemId] ?? null;

  const reorderMutation = useMutation({
    mutationFn: reorder,
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: cancel,
    onSuccess: () => toast.show("Removed from queue", { variant: "info" }),
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

  const dispatchMutation = useMutation({
    mutationFn: dispatchNow,
    onSuccess: () => toast.show("Dispatched immediately", { variant: "success" }),
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

  const statusInfo = useMemo(() => {
    if (liveMatch) {
      const lock = liveMatch.project.lock;
      const subCount = lock?.activeSubagents.length ?? 0;
      const waitingLabel = lock
        ? `Waiting for ${lock.workspaceName}${
            subCount > 0 ? ` (${subCount} sub-agent${subCount === 1 ? "" : "s"} active)` : ""
          }`
        : "Ready to dispatch";
      return {
        state: "queued" as const,
        badge: `Queued #${liveMatch.item.position} of ${liveMatch.total}`,
        detail: `${liveMatch.project.projectName} · ${waitingLabel}`,
        color: theme.colors.statusWarning,
        icon: "Clock",
      };
    }

    if (historyEntry?.status === "cancelled") {
      return {
        state: "cancelled" as const,
        badge: "Cancelled",
        detail: `${item.data.projectName} · Removed from queue`,
        color: theme.colors.foregroundMuted,
        icon: "X",
      };
    }

    if (historyEntry?.status === "failed") {
      return {
        state: "failed" as const,
        badge: "Dispatch failed",
        detail: historyEntry.error ?? "Could not send message to agent",
        color: theme.colors.statusDanger,
        icon: "AlertCircle",
      };
    }

    if (historyEntry?.status === "dispatched" || snapshot !== null) {
      return {
        state: "dispatched" as const,
        badge: "Dispatched",
        detail: `${item.data.projectName} · Sent to agent`,
        color: theme.colors.statusSuccess,
        icon: "Check",
      };
    }

    return {
      state: "queued" as const,
      badge: `Queued #${item.data.initialPosition}`,
      detail: item.data.projectName,
      color: theme.colors.statusWarning,
      icon: "Clock",
    };
  }, [historyEntry, item.data, liveMatch, snapshot, theme]);

  const busy =
    reorderMutation.isPending || cancelMutation.isPending || dispatchMutation.isPending;

  return (
    <View
      style={{
        padding: 12,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor:
          statusInfo.state === "queued" ? theme.colors.statusWarning : theme.colors.border,
        gap: 8,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name={statusInfo.icon} size={14} color={statusInfo.color} />
          <Text style={{ color: statusInfo.color, fontSize: 12, fontWeight: "700" }}>
            {statusInfo.badge}
          </Text>
        </View>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {statusInfo.detail}
        </Text>
      </View>

      <Text
        selectable
        style={{
          color:
            statusInfo.state === "cancelled"
              ? theme.colors.foregroundMuted
              : theme.colors.foreground,
          fontSize: 13,
        }}
      >
        {item.data.text}
      </Text>

      {liveMatch ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {liveMatch.item.position > 1 ? (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() =>
                  reorderMutation.mutate({ itemId: item.data.queueItemId, action: "top" })
                }
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: 11,
                    fontWeight: "600",
                  }}
                >
                  Move to #1
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() =>
                  reorderMutation.mutate({ itemId: item.data.queueItemId, action: "up" })
                }
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>Up</Text>
              </Pressable>
            </>
          ) : null}

          {liveMatch.item.position < liveMatch.total ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() =>
                reorderMutation.mutate({ itemId: item.data.queueItemId, action: "down" })
              }
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>Down</Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => dispatchMutation.mutate({ itemId: item.data.queueItemId })}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>Run Now</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => cancelMutation.mutate({ itemId: item.data.queueItemId })}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
