import {
  type PluginSurfaceProps,
  useRpc,
  useWorkspace,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  type ProjectQueueState,
  type QueuedMessage,
  queueCancelRpc,
  queueDispatchNowRpc,
  queueReleaseLockRpc,
  queueReorderRpc,
  queueStateRpc,
} from "../shared/queue-contracts";
import { useQueueSnapshot } from "./queue-store";

export interface WorkQueueViewProps extends PluginSurfaceProps {
  workspaceId?: string;
}

function formatAge(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

export function WorkQueueView({
  theme,
  host,
  layout,
  navigation,
  workspaceId,
}: WorkQueueViewProps) {
  const toast = useToast();
  const snapshot = useQueueSnapshot();
  const currentProjectId = useWorkspace(workspaceId ?? "", (ws) => ws.projectId);

  const [scopeFilter, setScopeFilter] = useState<"project" | "all">(
    workspaceId ? "project" : "all",
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const refreshState = useRpc(queueStateRpc);
  const reorder = useRpc(queueReorderRpc);
  const cancel = useRpc(queueCancelRpc);
  const dispatchNow = useRpc(queueDispatchNowRpc);
  const releaseLock = useRpc(queueReleaseLockRpc);

  const refreshMutation = useMutation({
    mutationFn: () => refreshState({}),
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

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
    onSuccess: () => toast.show("Dispatched message immediately", { variant: "success" }),
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

  const releaseMutation = useMutation({
    mutationFn: releaseLock,
    onSuccess: () => toast.show("Project lock released", { variant: "warning" }),
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

  const allProjects = snapshot?.projects ?? [];

  const visibleProjects = useMemo(() => {
    if (workspaceId && scopeFilter === "project" && currentProjectId) {
      const match = allProjects.filter((p) => p.projectId === currentProjectId);
      if (match.length > 0) return match;
    }
    if (selectedProjectId) {
      const match = allProjects.filter((p) => p.projectId === selectedProjectId);
      if (match.length > 0) return match;
    }
    return allProjects;
  }, [allProjects, currentProjectId, scopeFilter, selectedProjectId, workspaceId]);

  const busy =
    reorderMutation.isPending ||
    cancelMutation.isPending ||
    dispatchMutation.isPending ||
    releaseMutation.isPending;

  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
      },
      content: {
        padding: layout.compact ? 12 : 16,
        gap: 12,
      },
      bar: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        padding: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      row: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      pill: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      pillActive: {
        backgroundColor: theme.colors.accent,
        borderColor: theme.colors.accent,
      },
      pillText: {
        color: theme.colors.foreground,
        fontSize: 12,
        fontWeight: "500" as const,
      },
      pillTextActive: {
        color: theme.colors.accentForeground,
        fontSize: 12,
        fontWeight: "600" as const,
      },
      card: {
        borderRadius: 12,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        padding: layout.compact ? 12 : 14,
        gap: 10,
      },
      subCard: {
        borderRadius: 8,
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
        padding: 10,
        gap: 8,
      },
      heading: {
        color: theme.colors.foreground,
        fontSize: 15,
        fontWeight: "700" as const,
      },
      text: {
        color: theme.colors.foreground,
        fontSize: 13,
      },
      muted: {
        color: theme.colors.foregroundMuted,
        fontSize: 12,
      },
      smallBtn: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
    }),
    [layout.compact, theme],
  );

  const openAgent = (agentId: string) => {
    if (!navigation?.openAgent) return;
    navigation.openAgent({
      agentId,
      ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
    });
  };

  const openWorkspace = (wsId: string) => {
    if (!navigation?.openWorkspace) return;
    navigation.openWorkspace({
      workspaceId: wsId,
      ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
    });
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      {/* Top Bar */}
      <View style={styles.bar}>
        <View style={styles.row}>
          <Icon name="ListOrdered" size={16} color={theme.colors.foreground} />
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }}>
            Work Queue
          </Text>
          <Text style={styles.muted}>· {host.label}</Text>
        </View>

        <View style={styles.row}>
          {workspaceId && currentProjectId ? (
            <>
              <Pressable
                accessibilityRole="button"
                style={[styles.pill, scopeFilter === "project" && styles.pillActive]}
                onPress={() => {
                  setScopeFilter("project");
                  setSelectedProjectId(null);
                }}
              >
                <Text
                  style={scopeFilter === "project" ? styles.pillTextActive : styles.pillText}
                >
                  This Project
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={[styles.pill, scopeFilter === "all" && styles.pillActive]}
                onPress={() => setScopeFilter("all")}
              >
                <Text style={scopeFilter === "all" ? styles.pillTextActive : styles.pillText}>
                  All Projects
                </Text>
              </Pressable>
            </>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh work queue"
            style={styles.pill}
            onPress={() => refreshMutation.mutate()}
          >
            <Icon name="RefreshCw" size={13} color={theme.colors.foreground} />
            <Text style={styles.pillText}>Refresh</Text>
          </Pressable>
        </View>
      </View>

      {/* Project Filter Pills when viewing All Projects */}
      {(!workspaceId || scopeFilter === "all") && allProjects.length > 1 ? (
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            style={[styles.pill, selectedProjectId === null && styles.pillActive]}
            onPress={() => setSelectedProjectId(null)}
          >
            <Text style={selectedProjectId === null ? styles.pillTextActive : styles.pillText}>
              All ({allProjects.length})
            </Text>
          </Pressable>
          {allProjects.map((project) => {
            const active = selectedProjectId === project.projectId;
            return (
              <Pressable
                key={project.projectId}
                accessibilityRole="button"
                style={[styles.pill, active && styles.pillActive]}
                onPress={() => setSelectedProjectId(project.projectId)}
              >
                <Text style={active ? styles.pillTextActive : styles.pillText}>
                  {project.projectName}
                  {project.items.length > 0 ? ` (${project.items.length})` : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Usage hint */}
      <View style={[styles.subCard, { backgroundColor: theme.colors.surface1 }]}>
        <Text style={styles.muted}>
          Queue work from any agent chat with <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>/q your message</Text>,{" "}
          <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>/queue your message</Text>, or the{" "}
          <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>Queue</Text> pill above the composer. Sub-agents are never blocked and keep their parent workspace&apos;s lock alive until finished.
        </Text>
      </View>

      {snapshot === null ? (
        <View style={{ padding: 24, alignItems: "center", gap: 8 }}>
          <ActivityIndicator color={theme.colors.accent} />
          <Text style={styles.muted}>Loading project queues...</Text>
        </View>
      ) : visibleProjects.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.text}>No projects discovered yet.</Text>
          <Text style={styles.muted}>
            Open a workspace or queue a message with /q to initialize project tracking.
          </Text>
        </View>
      ) : (
        visibleProjects.map((project: ProjectQueueState) => {
          const lock = project.lock;
          return (
            <View key={project.projectId} style={styles.card}>
              {/* Project Header */}
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <View style={styles.row}>
                  <Icon
                    name={lock ? "Lock" : "Unlock"}
                    size={16}
                    color={lock ? theme.colors.statusWarning : theme.colors.statusSuccess}
                  />
                  <Text style={styles.heading}>{project.projectName}</Text>
                </View>

                <View style={styles.row}>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Text
                      style={{
                        color: lock ? theme.colors.statusWarning : theme.colors.statusSuccess,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      {lock ? `Locked · ${lock.workspaceName}` : "Free"}
                    </Text>
                  </View>
                  <Text style={styles.muted}>
                    {project.items.length} queued
                  </Text>
                </View>
              </View>

              {/* Active Lock Details */}
              {lock ? (
                <View
                  style={[
                    styles.subCard,
                    { borderColor: theme.colors.statusWarning },
                  ]}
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
                    <View style={{ flex: 1, gap: 2 }}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => openWorkspace(lock.workspaceId)}
                      >
                        <Text
                          style={{
                            color: theme.colors.foreground,
                            fontSize: 13,
                            fontWeight: "600",
                          }}
                        >
                          Holding lock: {lock.workspaceName}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => openAgent(lock.rootAgentId)}
                      >
                        <Text style={styles.muted}>
                          Agent: {lock.rootAgentTitle || lock.rootAgentId.slice(0, 8)} ·{" "}
                          {lock.rootAgentBusy
                            ? "Working"
                            : lock.activeSubagents.length > 0
                              ? "Waiting on sub-agents"
                              : lock.graceUntil
                                ? "Handoff grace window"
                                : "Settling"}
                        </Text>
                      </Pressable>
                    </View>

                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      style={styles.smallBtn}
                      onPress={() =>
                        releaseMutation.mutate({ projectId: project.projectId })
                      }
                    >
                      <Icon name="Unlock" size={12} color={theme.colors.statusDanger} />
                      <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
                        Release Lock
                      </Text>
                    </Pressable>
                  </View>

                  {lock.activeSubagents.length > 0 ? (
                    <View style={{ gap: 4, paddingTop: 4 }}>
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 11,
                          fontWeight: "600",
                        }}
                      >
                        Active sub-agents keeping lock alive ({lock.activeSubagents.length}):
                      </Text>
                      {lock.activeSubagents.map((sub) => (
                        <Pressable
                          key={sub.agentId}
                          accessibilityRole="button"
                          onPress={() => openAgent(sub.agentId)}
                          style={{
                            flexDirection: "row",
                            flexWrap: "wrap",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <Icon name="GitBranch" size={12} color={theme.colors.accent} />
                          <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                            {sub.title || sub.agentId.slice(0, 8)}
                          </Text>
                          {sub.workspaceName || sub.projectName ? (
                            <Text style={styles.muted}>
                              ({[sub.projectName, sub.workspaceName].filter(Boolean).join(" / ")})
                            </Text>
                          ) : null}
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* Queued Items */}
              {project.items.length === 0 ? (
                <Text style={styles.muted}>No messages queued for this project.</Text>
              ) : (
                <View style={{ gap: 8 }}>
                  {project.items.map((entry: QueuedMessage) => (
                    <View key={entry.id} style={styles.subCard}>
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <View style={styles.row}>
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: theme.colors.accent,
                            }}
                          >
                            <Text
                              style={{
                                color: theme.colors.accentForeground,
                                fontSize: 11,
                                fontWeight: "700",
                              }}
                            >
                              #{entry.position}
                            </Text>
                          </View>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => openAgent(entry.agentId)}
                          >
                            <Text
                              style={{
                                color: theme.colors.foreground,
                                fontSize: 13,
                                fontWeight: "600",
                              }}
                            >
                              {entry.workspaceName}
                            </Text>
                          </Pressable>
                          {entry.agentTitle ? (
                            <Text style={styles.muted}>· {entry.agentTitle}</Text>
                          ) : null}
                        </View>
                        <Text style={styles.muted}>{formatAge(entry.createdAt)}</Text>
                      </View>

                      <Text selectable style={styles.text} numberOfLines={4}>
                        {entry.text}
                      </Text>

                      <View style={styles.row}>
                        {entry.position > 1 ? (
                          <>
                            <Pressable
                              accessibilityRole="button"
                              disabled={busy}
                              style={[
                                styles.smallBtn,
                                {
                                  backgroundColor: theme.colors.accent,
                                  borderColor: theme.colors.accent,
                                },
                              ]}
                              onPress={() =>
                                reorderMutation.mutate({ itemId: entry.id, action: "top" })
                              }
                            >
                              <Icon
                                name="ArrowUpToLine"
                                size={12}
                                color={theme.colors.accentForeground}
                              />
                              <Text
                                style={{
                                  color: theme.colors.accentForeground,
                                  fontSize: 11,
                                  fontWeight: "600",
                                }}
                              >
                                #1 Top
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              disabled={busy}
                              style={styles.smallBtn}
                              onPress={() =>
                                reorderMutation.mutate({ itemId: entry.id, action: "up" })
                              }
                            >
                              <Icon name="ArrowUp" size={12} color={theme.colors.foreground} />
                              <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                                Up
                              </Text>
                            </Pressable>
                          </>
                        ) : null}

                        {entry.position < project.items.length ? (
                          <Pressable
                            accessibilityRole="button"
                            disabled={busy}
                            style={styles.smallBtn}
                            onPress={() =>
                              reorderMutation.mutate({ itemId: entry.id, action: "down" })
                            }
                          >
                            <Icon name="ArrowDown" size={12} color={theme.colors.foreground} />
                            <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                              Down
                            </Text>
                          </Pressable>
                        ) : null}

                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          style={styles.smallBtn}
                          onPress={() => dispatchMutation.mutate({ itemId: entry.id })}
                        >
                          <Icon name="Play" size={12} color={theme.colors.foreground} />
                          <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                            Run Now
                          </Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          style={styles.smallBtn}
                          onPress={() => cancelMutation.mutate({ itemId: entry.id })}
                        >
                          <Icon name="X" size={12} color={theme.colors.statusDanger} />
                          <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
                            Cancel
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}
