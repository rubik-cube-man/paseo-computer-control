import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PluginHandlerContext, PluginHookAgent } from "@getpaseo/plugin/server";
import type { ComputerControlSettingsValues } from "../shared/contracts";
import {
  QUEUE_TIMELINE_KIND,
  QUEUE_TIMELINE_VERSION,
  type ActiveSubagentInfo,
  type ProjectLockInfo,
  type ProjectQueueState,
  type QueueHistoryEntry,
  type QueueSnapshot,
  type QueuedMessage,
} from "../shared/queue-contracts";

type PaseoApi = PluginHandlerContext["paseo"];
type PaseoAgent = Awaited<ReturnType<PaseoApi["agents"]["list"]>>["entries"][number]["agent"];
type PaseoWorkspace = Awaited<ReturnType<PaseoApi["workspaces"]["list"]>>["entries"][number];

interface StoredQueueItem {
  id: string;
  projectId: string;
  projectName: string;
  workspaceId: string;
  workspaceName: string;
  agentId: string;
  agentTitle: string | null;
  text: string;
  createdAt: number;
}

interface InternalLock {
  projectId: string;
  projectName: string;
  workspaceId: string;
  workspaceName: string;
  rootAgentId: string;
  rootAgentTitle: string | null;
  rootAgentBusy: boolean;
  activeSubagents: ActiveSubagentInfo[];
  acquiredAt: number;
  graceUntil: number | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

interface PersistedState {
  queues: Record<string, StoredQueueItem[]>;
}

type SnapshotListener = (snapshot: QueueSnapshot) => void;

const MAX_HISTORY_ENTRIES = 120;
const ROOT_SETTLE_DELAY_MS = 450;
const RECONCILE_INTERVAL_MS = 30_000;

function isAgentRunningStatus(status: string | null | undefined): boolean {
  return status === "running" || status === "initializing";
}

function extractParentAgentId(
  labels: Record<string, string> | undefined,
  fallback: string | null,
): string | null {
  if (labels) {
    const candidate =
      labels.parentAgentId ||
      labels["paseo.parentAgentId"] ||
      labels["paseo:parent-agent-id"] ||
      labels["parent_agent_id"];
    if (typeof candidate === "string" && candidate.length > 0) {
      return candidate;
    }
  }
  return fallback;
}

export class WorkQueueManager {
  private readonly persistPath: string;
  private readonly getSettings: () => Promise<ComputerControlSettingsValues>;
  private readonly locks = new Map<string, InternalLock>();
  private readonly queues = new Map<string, StoredQueueItem[]>();
  private readonly history = new Map<string, QueueHistoryEntry>();
  private readonly runningAgents = new Set<string>();
  private readonly knownAgents = new Map<
    string,
    {
      id: string;
      parentAgentId: string | null;
      workspaceId: string | null;
      title: string | null;
      status: string;
    }
  >();
  private readonly knownWorkspaces = new Map<
    string,
    {
      id: string;
      projectId: string;
      projectName: string;
      name: string;
      parentWorkspaceId: string | null;
    }
  >();
  private readonly listeners = new Set<SnapshotListener>();
  private readonly dispatchingProjects = new Set<string>();
  private latestPaseo: PaseoApi | null = null;
  private version = 1;
  private lastEmittedSignature: string | null = null;
  private reconcileInFlight = false;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private loaded = false;
  private disposed = false;

  constructor(
    getSettings: () => Promise<ComputerControlSettingsValues>,
    persistPath?: string,
  ) {
    this.getSettings = getSettings;
    this.persistPath =
      persistPath ?? path.join(os.tmpdir(), "paseo-computer-control", "work-queue.json");
  }

  public setPaseo(paseo: PaseoApi): void {
    this.latestPaseo = paseo;
  }

  public async init(paseo?: PaseoApi): Promise<void> {
    if (paseo) {
      this.latestPaseo = paseo;
    }
    if (!this.loaded) {
      this.loaded = true;
      await this.loadPersisted();
    }
    if (this.latestPaseo) {
      await this.reconcile(this.latestPaseo).catch((err) => {
        console.error("[work-queue] Initial reconcile failed:", err);
      });
    }
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): QueueSnapshot {
    const projectIds = new Set<string>();
    for (const id of this.locks.keys()) projectIds.add(id);
    for (const [id, items] of this.queues.entries()) {
      if (items.length > 0) projectIds.add(id);
    }
    for (const ws of this.knownWorkspaces.values()) {
      projectIds.add(ws.projectId);
    }

    const projects: ProjectQueueState[] = [];
    for (const projectId of projectIds) {
      const lock = this.locks.get(projectId) ?? null;
      const rawItems = this.queues.get(projectId) ?? [];
      const projectName =
        lock?.projectName ??
        rawItems[0]?.projectName ??
        this.findProjectName(projectId) ??
        projectId;

      const items: QueuedMessage[] = rawItems.map((item, idx) => ({
        ...item,
        position: idx + 1,
      }));

      const publicLock: ProjectLockInfo | null = lock
        ? {
            projectId: lock.projectId,
            projectName: lock.projectName,
            workspaceId: lock.workspaceId,
            workspaceName: lock.workspaceName,
            rootAgentId: lock.rootAgentId,
            rootAgentTitle: lock.rootAgentTitle,
            rootAgentBusy: lock.rootAgentBusy,
            activeSubagents: lock.activeSubagents,
            acquiredAt: lock.acquiredAt,
            graceUntil: lock.graceUntil,
          }
        : null;

      projects.push({
        projectId,
        projectName,
        lock: publicLock,
        items,
      });
    }

    // Sort projects: active locks / non-empty queues first, then alphabetically.
    projects.sort((a, b) => {
      const aScore = (a.lock ? 2 : 0) + (a.items.length > 0 ? 1 : 0);
      const bScore = (b.lock ? 2 : 0) + (b.items.length > 0 ? 1 : 0);
      if (aScore !== bScore) return bScore - aScore;
      return a.projectName.localeCompare(b.projectName);
    });

    const recentHistory: Record<string, QueueHistoryEntry> = {};
    for (const [id, entry] of this.history.entries()) {
      recentHistory[id] = entry;
    }

    return {
      version: this.version,
      updatedAt: Date.now(),
      projects,
      recentHistory,
    };
  }

  private findProjectName(projectId: string): string | null {
    for (const ws of this.knownWorkspaces.values()) {
      if (ws.projectId === projectId) return ws.projectName;
    }
    return null;
  }

  private emit(force = false): void {
    this.ensureReconcileTimer();
    const draft = this.getSnapshot();
    const signature = JSON.stringify({
      projects: draft.projects,
      recentHistory: draft.recentHistory,
    });
    if (!force && signature === this.lastEmittedSignature) {
      return;
    }
    this.lastEmittedSignature = signature;
    this.version += 1;
    const snapshot: QueueSnapshot = {
      ...draft,
      version: this.version,
      updatedAt: Date.now(),
    };
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch (err) {
        console.error("[work-queue] Subscriber error:", err);
      }
    }
  }

  private ensureReconcileTimer(): void {
    if (this.disposed) return;
    const needsTimer = this.locks.size > 0;
    if (needsTimer && !this.reconcileTimer) {
      this.reconcileTimer = setInterval(() => {
        if (this.latestPaseo && this.locks.size > 0 && !this.reconcileInFlight) {
          void this.reconcile(this.latestPaseo).catch(() => {});
        }
      }, RECONCILE_INTERVAL_MS);
    } else if (!needsTimer && this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  private recordHistory(
    id: string,
    status: QueueHistoryEntry["status"],
    error: string | null = null,
  ): void {
    this.history.set(id, {
      id,
      status,
      updatedAt: Date.now(),
      error,
    });
    if (this.history.size > MAX_HISTORY_ENTRIES) {
      const oldestKey = this.history.keys().next().value;
      if (oldestKey) this.history.delete(oldestKey);
    }
  }

  private async loadPersisted(): Promise<void> {
    try {
      const raw = await readFile(this.persistPath, "utf8");
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed && parsed.queues && typeof parsed.queues === "object") {
        for (const [projectId, items] of Object.entries(parsed.queues)) {
          if (Array.isArray(items) && items.length > 0) {
            this.queues.set(projectId, items);
          }
        }
      }
    } catch {
      // Fresh state when no queue file exists yet.
    }
  }

  private async persist(): Promise<void> {
    try {
      await mkdir(path.dirname(this.persistPath), { recursive: true });
      const queuesObj: Record<string, StoredQueueItem[]> = {};
      for (const [projectId, items] of this.queues.entries()) {
        if (items.length > 0) {
          queuesObj[projectId] = items;
        }
      }
      const data: PersistedState = { queues: queuesObj };
      await writeFile(this.persistPath, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
      console.error("[work-queue] Failed to persist queue:", err);
    }
  }

  private ingestWorkspaces(entries: readonly PaseoWorkspace[]): void {
    const seen = new Set<string>();
    for (const ws of entries) {
      seen.add(ws.id);
      this.knownWorkspaces.set(ws.id, {
        id: ws.id,
        projectId: ws.projectId,
        projectName: ws.projectDisplayName || ws.projectId,
        name: ws.title || ws.name || ws.id,
        parentWorkspaceId: ws.parentWorkspaceId ?? null,
      });
    }
    for (const id of Array.from(this.knownWorkspaces.keys())) {
      if (!seen.has(id)) {
        this.knownWorkspaces.delete(id);
      }
    }
  }

  private ingestAgents(entries: readonly PaseoAgent[]): void {
    const seen = new Set<string>();
    for (const agent of entries) {
      seen.add(agent.id);
      const prev = this.knownAgents.get(agent.id);
      this.knownAgents.set(agent.id, {
        id: agent.id,
        parentAgentId: extractParentAgentId(agent.labels, prev?.parentAgentId ?? null),
        workspaceId: agent.workspaceId ?? prev?.workspaceId ?? null,
        title: agent.title ?? null,
        status: agent.status,
      });
      if (isAgentRunningStatus(agent.status) || agent.activeTurn != null) {
        this.runningAgents.add(agent.id);
      } else {
        this.runningAgents.delete(agent.id);
      }
    }
    for (const id of Array.from(this.knownAgents.keys())) {
      if (!seen.has(id)) {
        this.knownAgents.delete(id);
        this.runningAgents.delete(id);
      }
    }
  }

  private recordHookAgent(agent: PluginHookAgent, running?: boolean): void {
    const prev = this.knownAgents.get(agent.id);
    this.knownAgents.set(agent.id, {
      id: agent.id,
      parentAgentId: agent.parentAgentId ?? prev?.parentAgentId ?? null,
      workspaceId: agent.workspaceId ?? prev?.workspaceId ?? null,
      title: agent.title ?? prev?.title ?? null,
      status: running === true ? "running" : running === false ? "idle" : (prev?.status ?? "idle"),
    });
    if (running === true) {
      this.runningAgents.add(agent.id);
    } else if (running === false) {
      this.runningAgents.delete(agent.id);
    }
  }

  private async refreshCatalog(paseo: PaseoApi): Promise<void> {
    this.latestPaseo = paseo;
    const [wsRes, agRes] = await Promise.all([
      paseo.workspaces.list(),
      paseo.agents.list(),
    ]);
    this.ingestWorkspaces(wsRes.entries);
    this.ingestAgents(agRes.entries.map((entry) => entry.agent));
  }

  /**
   * Walks parentAgentId links upward to find the top-level root agent.
   */
  private resolveRootAgentId(agentId: string): string {
    let current = agentId;
    const visited = new Set<string>();
    while (!visited.has(current)) {
      visited.add(current);
      const info = this.knownAgents.get(current);
      if (!info || !info.parentAgentId) {
        return current;
      }
      current = info.parentAgentId;
    }
    return current;
  }

  /**
   * Walks workspace parentWorkspaceId links upward to find the top-level root workspace.
   */
  private resolveRootWorkspaceId(workspaceId: string | null): string | null {
    if (!workspaceId) return null;
    let current = workspaceId;
    const visited = new Set<string>();
    while (!visited.has(current)) {
      visited.add(current);
      const ws = this.knownWorkspaces.get(current);
      if (!ws || !ws.parentWorkspaceId) {
        return current;
      }
      current = ws.parentWorkspaceId;
    }
    return current;
  }

  /**
   * Finds all currently active descendant sub-agents of rootAgentId (or child workspaces of its workspace)
   * across ALL workspaces and projects.
   */
  private getActiveDescendants(rootAgentId: string, rootWorkspaceId?: string | null): ActiveSubagentInfo[] {
    const resolvedRootWs =
      rootWorkspaceId ?? this.knownAgents.get(rootAgentId)?.workspaceId ?? null;
    const active: ActiveSubagentInfo[] = [];
    for (const agent of this.knownAgents.values()) {
      if (agent.id === rootAgentId) continue;
      if (!this.runningAgents.has(agent.id) && !isAgentRunningStatus(agent.status)) {
        continue;
      }
      const matchesAgentTree = this.resolveRootAgentId(agent.id) === rootAgentId;
      const matchesWorkspaceTree =
        !matchesAgentTree &&
        resolvedRootWs !== null &&
        agent.workspaceId !== null &&
        agent.workspaceId !== resolvedRootWs &&
        this.resolveRootWorkspaceId(agent.workspaceId) === resolvedRootWs;

      if (!matchesAgentTree && !matchesWorkspaceTree) {
        continue;
      }
      const ws = agent.workspaceId ? this.knownWorkspaces.get(agent.workspaceId) : undefined;
      active.push({
        agentId: agent.id,
        title: agent.title,
        workspaceId: agent.workspaceId,
        workspaceName: ws?.name ?? null,
        projectId: ws?.projectId ?? null,
        projectName: ws?.projectName ?? null,
        status: agent.status,
      });
    }
    return active;
  }

  private clearGraceTimer(lock: InternalLock): void {
    if (lock.graceTimer) {
      clearTimeout(lock.graceTimer);
      lock.graceTimer = null;
    }
    lock.graceUntil = null;
  }

  private acquireOrRefreshLock(
    projectId: string,
    workspaceId: string,
    rootAgentId: string,
  ): InternalLock {
    const ws = this.knownWorkspaces.get(workspaceId);
    const root = this.knownAgents.get(rootAgentId);
    const projectName = ws?.projectName ?? projectId;
    const workspaceName = ws?.name ?? workspaceId;
    const activeSubagents = this.getActiveDescendants(rootAgentId);
    const rootBusy =
      this.runningAgents.has(rootAgentId) || isAgentRunningStatus(root?.status);

    const existing = this.locks.get(projectId);
    if (existing && existing.workspaceId === workspaceId) {
      this.clearGraceTimer(existing);
      existing.rootAgentId = rootAgentId;
      existing.rootAgentTitle = root?.title ?? existing.rootAgentTitle;
      existing.rootAgentBusy = rootBusy;
      existing.activeSubagents = activeSubagents;
      existing.workspaceName = workspaceName;
      existing.projectName = projectName;
      return existing;
    }

    if (existing) {
      // Do not clobber another workspace's active lock during an override send.
      return existing;
    }

    const created: InternalLock = {
      projectId,
      projectName,
      workspaceId,
      workspaceName,
      rootAgentId,
      rootAgentTitle: root?.title ?? null,
      rootAgentBusy: rootBusy,
      activeSubagents,
      acquiredAt: Date.now(),
      graceUntil: null,
      graceTimer: null,
    };
    this.locks.set(projectId, created);
    return created;
  }

  private scheduleLockRelease(
    projectId: string,
    delayMs: number,
    paseo: PaseoApi,
  ): void {
    const lock = this.locks.get(projectId);
    if (!lock) return;

    this.clearGraceTimer(lock);
    const clampedDelay = Math.max(0, delayMs);
    lock.graceUntil = Date.now() + clampedDelay;
    lock.graceTimer = setTimeout(() => {
      void this.finalizeLockRelease(projectId, paseo);
    }, clampedDelay);
    this.emit();
  }

  private async finalizeLockRelease(projectId: string, paseo: PaseoApi): Promise<void> {
    if (this.disposed) return;
    const lock = this.locks.get(projectId);
    if (!lock) return;
    this.clearGraceTimer(lock);

    await this.refreshCatalog(paseo).catch(() => {});

    const root = this.knownAgents.get(lock.rootAgentId);
    const rootBusy =
      this.runningAgents.has(lock.rootAgentId) || isAgentRunningStatus(root?.status);
    const activeSubagents = this.getActiveDescendants(lock.rootAgentId);

    if (rootBusy || activeSubagents.length > 0) {
      lock.rootAgentBusy = rootBusy;
      lock.activeSubagents = activeSubagents;
      this.emit();
      return;
    }

    this.locks.delete(projectId);
    this.emit();
    await this.dispatchNext(projectId, paseo);
  }

  public async onAgentCreated(agent: PluginHookAgent, paseo: PaseoApi): Promise<void> {
    this.latestPaseo = paseo;
    this.recordHookAgent(agent);
  }

  public async onTurnStarted(agent: PluginHookAgent, paseo: PaseoApi): Promise<void> {
    const settings = await this.getSettings();
    if (!settings.queueEnabled) return;

    this.latestPaseo = paseo;
    this.recordHookAgent(agent, true);

    if (!this.knownAgents.has(agent.id) || (agent.workspaceId && !this.knownWorkspaces.has(agent.workspaceId))) {
      await this.refreshCatalog(paseo).catch(() => {});
      this.recordHookAgent(agent, true);
    }

    const rootAgentId = this.resolveRootAgentId(agent.id);
    const isSubagent = rootAgentId !== agent.id || agent.parentAgentId !== null;
    const rootAgent = this.knownAgents.get(rootAgentId);
    const rootWorkspaceId = rootAgent?.workspaceId ?? agent.workspaceId;

    if (!rootWorkspaceId) return;
    let ws = this.knownWorkspaces.get(rootWorkspaceId);
    if (!ws) {
      await this.refreshCatalog(paseo).catch(() => {});
      ws = this.knownWorkspaces.get(rootWorkspaceId);
    }
    if (!ws) return;

    const existing = this.locks.get(ws.projectId);
    if (isSubagent) {
      // Sub-agents never acquire a lock on their own project; they refresh/extend their root ancestor's lock.
      if (existing && existing.rootAgentId === rootAgentId) {
        this.clearGraceTimer(existing);
        existing.activeSubagents = this.getActiveDescendants(rootAgentId);
        existing.rootAgentBusy = this.runningAgents.has(rootAgentId);
        this.emit();
      } else if (!existing) {
        this.acquireOrRefreshLock(ws.projectId, rootWorkspaceId, rootAgentId);
        this.emit();
      }
      return;
    }

    // Top-level agent starting work: acquire lock if free or already owned by this workspace.
    if (!existing || existing.workspaceId === rootWorkspaceId) {
      this.acquireOrRefreshLock(ws.projectId, rootWorkspaceId, rootAgentId);
      this.emit();
    }
  }

  public async onTurnEnded(agent: PluginHookAgent, paseo: PaseoApi): Promise<void> {
    const settings = await this.getSettings();
    if (!settings.queueEnabled) return;

    this.latestPaseo = paseo;
    this.recordHookAgent(agent, false);

    // Refresh to accurately see any newly spawned sub-agents across all projects/workspaces.
    await this.refreshCatalog(paseo).catch(() => {});
    this.runningAgents.delete(agent.id);

    const rootAgentId = this.resolveRootAgentId(agent.id);
    const isSubagent = rootAgentId !== agent.id || agent.parentAgentId !== null;

    // Find any project lock held by this root agent (or its workspace).
    let heldLock: InternalLock | null = null;
    for (const lock of this.locks.values()) {
      if (lock.rootAgentId === rootAgentId) {
        heldLock = lock;
        break;
      }
    }
    if (!heldLock) return;

    const root = this.knownAgents.get(rootAgentId);
    const rootBusy =
      this.runningAgents.has(rootAgentId) || isAgentRunningStatus(root?.status);
    const activeSubagents = this.getActiveDescendants(rootAgentId);

    heldLock.rootAgentBusy = rootBusy;
    heldLock.activeSubagents = activeSubagents;

    if (rootBusy || activeSubagents.length > 0) {
      // Root or another descendant sub-agent is still active — keep holding the lock!
      this.clearGraceTimer(heldLock);
      this.emit();
      return;
    }

    // Sub-agent just finished -> hold lock briefly so parent can wake up & read sub-agent's report.
    // Root agent just finished -> short settle delay in case a sub-agent spawn event is still in flight.
    const delayMs = isSubagent ? settings.queueSubagentGraceMs : ROOT_SETTLE_DELAY_MS;
    this.scheduleLockRelease(heldLock.projectId, delayMs, paseo);
  }

  public async onAgentClosed(agent: PluginHookAgent, paseo: PaseoApi): Promise<void> {
    this.latestPaseo = paseo;
    this.runningAgents.delete(agent.id);
    const info = this.knownAgents.get(agent.id);
    if (info) {
      info.status = "closed";
    }
    await this.onTurnEnded(agent, paseo);
  }

  public async reconcile(paseo: PaseoApi): Promise<QueueSnapshot> {
    if (this.reconcileInFlight) {
      return this.getSnapshot();
    }
    this.reconcileInFlight = true;
    try {
      this.latestPaseo = paseo;
      await this.refreshCatalog(paseo);

      // 1. Update or release any existing locks whose root + descendants are no longer running.
      for (const [projectId, lock] of Array.from(this.locks.entries())) {
        const root = this.knownAgents.get(lock.rootAgentId);
        const rootBusy =
          this.runningAgents.has(lock.rootAgentId) || isAgentRunningStatus(root?.status);
        const activeSubagents = this.getActiveDescendants(lock.rootAgentId, lock.workspaceId);

        lock.rootAgentBusy = rootBusy;
        lock.activeSubagents = activeSubagents;

        if (rootBusy || activeSubagents.length > 0) {
          this.clearGraceTimer(lock);
        } else if (!lock.graceTimer) {
          // Stale lock whose holder is completely idle — release and advance queue.
          this.locks.delete(projectId);
          void this.dispatchNext(projectId, paseo);
        }
      }

      // 2. Discover any top-level agent already running in a project with no recorded lock yet.
      for (const agent of this.knownAgents.values()) {
        if (!this.runningAgents.has(agent.id) && !isAgentRunningStatus(agent.status)) {
          continue;
        }
        const rootAgentId = this.resolveRootAgentId(agent.id);
        const root = this.knownAgents.get(rootAgentId);
        const rootWorkspaceId = root?.workspaceId ?? agent.workspaceId;
        if (!rootWorkspaceId) continue;
        const ws = this.knownWorkspaces.get(rootWorkspaceId);
        if (!ws) continue;
        if (!this.locks.has(ws.projectId)) {
          this.acquireOrRefreshLock(ws.projectId, rootWorkspaceId, rootAgentId);
        }
      }

      this.emit();
      return this.getSnapshot();
    } finally {
      this.reconcileInFlight = false;
    }
  }

  public async enqueue(
    input: { agentId: string; text: string; priority?: "normal" | "top" },
    paseo: PaseoApi,
  ): Promise<{
    mode: "dispatched" | "queued";
    itemId: string;
    position: number;
    projectId: string | null;
    projectName: string | null;
    lockHolderWorkspaceName: string | null;
  }> {
    this.latestPaseo = paseo;
    const settings = await this.getSettings();
    await this.reconcile(paseo);

    const trimmed = input.text.trim();
    if (!trimmed) {
      throw new Error("Message text cannot be empty.");
    }

    const agent = this.knownAgents.get(input.agentId);
    if (!agent) {
      throw new Error(`Agent "${input.agentId}" was not found.`);
    }

    const itemId = randomUUID();
    const isSubagent = agent.parentAgentId !== null;
    const ws = agent.workspaceId ? this.knownWorkspaces.get(agent.workspaceId) : undefined;

    // Sub-agents, agents without a workspace, or when queue is disabled dispatch immediately.
    if (!settings.queueEnabled || isSubagent || !ws) {
      await paseo.agents.ref(agent.id).send(trimmed);
      this.recordHistory(itemId, "dispatched");
      this.emit();
      return {
        mode: "dispatched",
        itemId,
        position: 0,
        projectId: ws?.projectId ?? null,
        projectName: ws?.projectName ?? null,
        lockHolderWorkspaceName: null,
      };
    }

    const projectId = ws.projectId;
    const existingLock = this.locks.get(projectId) ?? null;
    const queue = this.queues.get(projectId) ?? [];
    const agentBusy =
      this.runningAgents.has(agent.id) || isAgentRunningStatus(agent.status);

    // Can dispatch immediately if:
    // - No lock is held and nothing is queued ahead, OR
    // - This same workspace already holds the lock AND this specific agent isn't busy mid-turn AND nothing is queued ahead.
    const canDispatchImmediately =
      (!existingLock && queue.length === 0) ||
      (existingLock !== null &&
        existingLock.workspaceId === ws.id &&
        !agentBusy &&
        queue.length === 0);

    if (canDispatchImmediately) {
      this.acquireOrRefreshLock(projectId, ws.id, agent.id);
      this.emit();
      try {
        await paseo.agents.ref(agent.id).send(trimmed);
      } catch (err) {
        // Release lock if immediate send failed.
        const current = this.locks.get(projectId);
        if (current && current.rootAgentId === agent.id && !this.runningAgents.has(agent.id)) {
          this.locks.delete(projectId);
        }
        this.emit();
        throw err;
      }
      this.recordHistory(itemId, "dispatched");
      this.emit();
      return {
        mode: "dispatched",
        itemId,
        position: 0,
        projectId,
        projectName: ws.projectName,
        lockHolderWorkspaceName: ws.name,
      };
    }

    // Otherwise enqueue in the project's ordered queue!
    const stored: StoredQueueItem = {
      id: itemId,
      projectId,
      projectName: ws.projectName,
      workspaceId: ws.id,
      workspaceName: ws.name,
      agentId: agent.id,
      agentTitle: agent.title,
      text: trimmed,
      createdAt: Date.now(),
    };

    const nextQueue = [...queue];
    if (input.priority === "top") {
      nextQueue.unshift(stored);
    } else {
      nextQueue.push(stored);
    }
    const position = nextQueue.findIndex((x) => x.id === itemId) + 1;
    this.queues.set(projectId, nextQueue);
    await this.persist();
    this.emit();

    // Append a live timeline card right inside the target agent's chat.
    void paseo.agents
      .ref(agent.id)
      .timeline.append({
        type: "plugin",
        id: `work-queue-${itemId}`,
        kind: QUEUE_TIMELINE_KIND,
        version: QUEUE_TIMELINE_VERSION,
        data: {
          queueItemId: itemId,
          projectId,
          projectName: ws.projectName,
          workspaceId: ws.id,
          workspaceName: ws.name,
          text: trimmed,
          initialPosition: position,
          enqueuedAt: stored.createdAt,
        },
      })
      .catch((err) => {
        console.error("[work-queue] Failed to append queue timeline card:", err);
      });

    return {
      mode: "queued",
      itemId,
      position,
      projectId,
      projectName: ws.projectName,
      lockHolderWorkspaceName: existingLock?.workspaceName ?? null,
    };
  }

  public async reorder(
    itemId: string,
    action: "top" | "up" | "down" | "bottom",
  ): Promise<QueueSnapshot> {
    for (const [projectId, items] of this.queues.entries()) {
      const idx = items.findIndex((item) => item.id === itemId);
      if (idx === -1) continue;

      const next = [...items];
      const [moved] = next.splice(idx, 1);
      if (!moved) break;

      if (action === "top") {
        next.unshift(moved);
      } else if (action === "bottom") {
        next.push(moved);
      } else if (action === "up") {
        next.splice(Math.max(0, idx - 1), 0, moved);
      } else if (action === "down") {
        next.splice(Math.min(next.length, idx + 1), 0, moved);
      }

      this.queues.set(projectId, next);
      await this.persist();
      this.emit();
      return this.getSnapshot();
    }
    throw new Error(`Queued message "${itemId}" was not found.`);
  }

  public async cancel(itemId: string): Promise<QueueSnapshot> {
    for (const [projectId, items] of this.queues.entries()) {
      const idx = items.findIndex((item) => item.id === itemId);
      if (idx === -1) continue;

      const next = [...items];
      next.splice(idx, 1);
      if (next.length === 0) {
        this.queues.delete(projectId);
      } else {
        this.queues.set(projectId, next);
      }
      this.recordHistory(itemId, "cancelled");
      await this.persist();
      this.emit();
      return this.getSnapshot();
    }
    throw new Error(`Queued message "${itemId}" was not found.`);
  }

  public async dispatchNow(itemId: string, paseo: PaseoApi): Promise<QueueSnapshot> {
    this.latestPaseo = paseo;
    for (const [projectId, items] of this.queues.entries()) {
      const idx = items.findIndex((item) => item.id === itemId);
      if (idx === -1) continue;

      const next = [...items];
      const [item] = next.splice(idx, 1);
      if (!item) break;

      if (next.length === 0) {
        this.queues.delete(projectId);
      } else {
        this.queues.set(projectId, next);
      }
      await this.persist();

      if (!this.locks.has(projectId)) {
        this.acquireOrRefreshLock(projectId, item.workspaceId, item.agentId);
      }
      this.recordHistory(item.id, "dispatched");
      this.emit();

      try {
        await paseo.agents.ref(item.agentId).send(item.text);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.recordHistory(item.id, "failed", message);
        this.emit();
        throw err;
      }

      return this.getSnapshot();
    }
    throw new Error(`Queued message "${itemId}" was not found.`);
  }

  public async releaseLock(projectId: string, paseo: PaseoApi): Promise<QueueSnapshot> {
    this.latestPaseo = paseo;
    const existing = this.locks.get(projectId);
    if (existing) {
      this.clearGraceTimer(existing);
      this.locks.delete(projectId);
      this.emit();
    }
    await this.dispatchNext(projectId, paseo);
    return this.getSnapshot();
  }

  private async dispatchNext(projectId: string, paseo: PaseoApi): Promise<void> {
    if (this.disposed) return;
    if (this.locks.has(projectId)) return;
    if (this.dispatchingProjects.has(projectId)) return;

    const queue = this.queues.get(projectId);
    if (!queue || queue.length === 0) return;

    this.dispatchingProjects.add(projectId);
    try {
      await this.refreshCatalog(paseo).catch(() => {});

      while (!this.disposed && !this.locks.has(projectId)) {
        const currentQueue = this.queues.get(projectId);
        if (!currentQueue || currentQueue.length === 0) {
          this.queues.delete(projectId);
          break;
        }

        const [item, ...rest] = currentQueue;
        if (rest.length === 0) {
          this.queues.delete(projectId);
        } else {
          this.queues.set(projectId, rest);
        }
        await this.persist();

        // Skip items whose target agent no longer exists.
        if (!this.knownAgents.has(item.agentId)) {
          this.recordHistory(item.id, "failed", "Target agent no longer exists.");
          this.emit();
          continue;
        }

        // Pre-acquire the lock BEFORE sending so no concurrent turn steals it.
        const lock = this.acquireOrRefreshLock(projectId, item.workspaceId, item.agentId);
        lock.rootAgentBusy = true;
        this.recordHistory(item.id, "dispatched");
        this.emit();

        try {
          await paseo.agents.ref(item.agentId).send(item.text);
          // Successfully handed off to the agent; lock stays held until turn + sub-agents complete.
          break;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(`[work-queue] Failed to dispatch queued item ${item.id}:`, err);
          this.recordHistory(item.id, "failed", message);
          this.locks.delete(projectId);
          this.emit();
          // Continue loop to try the next queued item in the project.
        }
      }
    } finally {
      this.dispatchingProjects.delete(projectId);
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    for (const lock of this.locks.values()) {
      this.clearGraceTimer(lock);
    }
    this.listeners.clear();
  }
}
