import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const QUEUE_TIMELINE_KIND = "work-queue-item";
export const QUEUE_TIMELINE_VERSION = 1;

export const queueTimelineItemDataSchema = z.object({
  queueItemId: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  workspaceId: z.string(),
  workspaceName: z.string(),
  text: z.string(),
  initialPosition: z.number().int().min(1),
  enqueuedAt: z.number(),
});

export type QueueTimelineItemData = z.infer<typeof queueTimelineItemDataSchema>;

export const activeSubagentInfoSchema = z.object({
  agentId: z.string(),
  title: z.string().nullable(),
  workspaceId: z.string().nullable(),
  workspaceName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  status: z.string(),
});

export type ActiveSubagentInfo = z.infer<typeof activeSubagentInfoSchema>;

export const projectLockInfoSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  workspaceId: z.string(),
  workspaceName: z.string(),
  rootAgentId: z.string(),
  rootAgentTitle: z.string().nullable(),
  rootAgentBusy: z.boolean(),
  activeSubagents: z.array(activeSubagentInfoSchema),
  acquiredAt: z.number(),
  graceUntil: z.number().nullable(),
});

export type ProjectLockInfo = z.infer<typeof projectLockInfoSchema>;

export const queuedMessageSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  workspaceId: z.string(),
  workspaceName: z.string(),
  agentId: z.string(),
  agentTitle: z.string().nullable(),
  text: z.string(),
  position: z.number().int().min(1),
  createdAt: z.number(),
});

export type QueuedMessage = z.infer<typeof queuedMessageSchema>;

export const queueHistoryEntrySchema = z.object({
  id: z.string(),
  status: z.enum(["dispatched", "cancelled", "failed"]),
  updatedAt: z.number(),
  error: z.string().nullable(),
});

export type QueueHistoryEntry = z.infer<typeof queueHistoryEntrySchema>;

export const projectQueueStateSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  lock: projectLockInfoSchema.nullable(),
  items: z.array(queuedMessageSchema),
});

export type ProjectQueueState = z.infer<typeof projectQueueStateSchema>;

export const queueSnapshotSchema = z.object({
  version: z.number().int(),
  updatedAt: z.number(),
  projects: z.array(projectQueueStateSchema),
  recentHistory: z.record(z.string(), queueHistoryEntrySchema),
});

export type QueueSnapshot = z.infer<typeof queueSnapshotSchema>;

export const queueStateRpc = defineRpc({
  name: "queue.state",
  input: z.object({}),
  output: queueSnapshotSchema,
});

export const queueWatchSub = defineSubscription({
  name: "queue.watch",
  input: z.object({}),
  event: queueSnapshotSchema,
});

export const queueEnqueueRpc = defineRpc({
  name: "queue.enqueue",
  input: z.object({
    agentId: z.string().min(1),
    text: z.string().min(1),
    priority: z.enum(["normal", "top"]).default("normal"),
  }),
  output: z.object({
    mode: z.enum(["dispatched", "queued"]),
    itemId: z.string(),
    position: z.number().int().min(0),
    projectId: z.string().nullable(),
    projectName: z.string().nullable(),
    lockHolderWorkspaceName: z.string().nullable(),
  }),
});

export const queueReorderRpc = defineRpc({
  name: "queue.reorder",
  input: z.object({
    itemId: z.string().min(1),
    action: z.enum(["top", "up", "down", "bottom"]),
  }),
  output: queueSnapshotSchema,
});

export const queueCancelRpc = defineRpc({
  name: "queue.cancel",
  input: z.object({
    itemId: z.string().min(1),
  }),
  output: queueSnapshotSchema,
});

export const queueDispatchNowRpc = defineRpc({
  name: "queue.dispatch_now",
  input: z.object({
    itemId: z.string().min(1),
  }),
  output: queueSnapshotSchema,
});

export const queueReleaseLockRpc = defineRpc({
  name: "queue.lock.release",
  input: z.object({
    projectId: z.string().min(1),
  }),
  output: queueSnapshotSchema,
});
