import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import {
  type ProjectQueueState,
  type QueueSnapshot,
  type QueuedMessage,
  queueWatchSub,
} from "../shared/queue-contracts";

let currentSnapshot: QueueSnapshot | null = null;
const listeners = new Set<() => void>();

function setSnapshot(next: QueueSnapshot) {
  currentSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getQueueSnapshot(): QueueSnapshot | null {
  return currentSnapshot;
}

export function subscribeQueueStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startQueueStore(client: PluginClientContext): () => void {
  const handle = client.subscribe(
    queueWatchSub,
    {},
    (snapshot) => {
      setSnapshot(snapshot);
    },
    {
      onClosed: () => {
        // Paseo automatically resubscribes after reconnects; avoid throwing when host is unreachable.
      },
    },
  );
  void handle.ready.catch(() => {
    // Host may be offline or reconnecting; keep client quiet until reconnect succeeds.
  });

  return () => {
    handle();
    currentSnapshot = null;
  };
}

export function useQueueSnapshot(): QueueSnapshot | null {
  return useSyncExternalStore(subscribeQueueStore, getQueueSnapshot, getQueueSnapshot);
}

export function findProjectQueue(
  snapshot: QueueSnapshot | null,
  projectId: string | null | undefined,
): ProjectQueueState | null {
  if (!snapshot || !projectId) return null;
  return snapshot.projects.find((p) => p.projectId === projectId) ?? null;
}

export function findQueuedItem(
  snapshot: QueueSnapshot | null,
  itemId: string,
): { project: ProjectQueueState; item: QueuedMessage; total: number } | null {
  if (!snapshot) return null;
  for (const project of snapshot.projects) {
    const item = project.items.find((entry) => entry.id === itemId);
    if (item) {
      return { project, item, total: project.items.length };
    }
  }
  return null;
}

export interface WorkspaceQueueSummary {
  project: ProjectQueueState | null;
  holdsLock: boolean;
  lockedByOther: boolean;
  lockHolderName: string | null;
  activeSubagentCount: number;
  workspaceQueuedItems: QueuedMessage[];
  firstPosition: number | null;
  totalProjectQueued: number;
}

export function getWorkspaceQueueSummary(
  snapshot: QueueSnapshot | null,
  projectId: string | null | undefined,
  workspaceId: string | null | undefined,
): WorkspaceQueueSummary {
  const project = findProjectQueue(snapshot, projectId);
  if (!project || !workspaceId) {
    return {
      project: null,
      holdsLock: false,
      lockedByOther: false,
      lockHolderName: null,
      activeSubagentCount: 0,
      workspaceQueuedItems: [],
      firstPosition: null,
      totalProjectQueued: 0,
    };
  }

  const holdsLock = project.lock?.workspaceId === workspaceId;
  const lockedByOther = project.lock !== null && project.lock.workspaceId !== workspaceId;
  const workspaceQueuedItems = project.items.filter((item) => item.workspaceId === workspaceId);

  return {
    project,
    holdsLock,
    lockedByOther,
    lockHolderName: project.lock?.workspaceName ?? null,
    activeSubagentCount: project.lock?.activeSubagents.length ?? 0,
    workspaceQueuedItems,
    firstPosition: workspaceQueuedItems[0]?.position ?? null,
    totalProjectQueued: project.items.length,
  };
}

export function getTotalQueuedCount(snapshot: QueueSnapshot | null): number {
  if (!snapshot) return 0;
  let total = 0;
  for (const project of snapshot.projects) {
    total += project.items.length;
  }
  return total;
}
