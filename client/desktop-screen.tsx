import {
  type PluginHostProps,
  type PluginSubscriptionState,
  useRpc,
  useSettings,
  useSubscription,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ScrollView,
  TextInput,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  type GestureResponderEvent,
  Image,
  type LayoutChangeEvent,
  Pressable,
  Text,
  View,
} from "react-native";
import {
  DEFAULT_SETTINGS,
  QUICK_KEY_PRESETS,
  type CaptureFrame,
  type DesktopPoint,
  type WindowInfo,
  computerControlSettings,
  desktopCaptureRpc,
  desktopClipboardGetRpc,
  desktopClipboardSetRpc,
  desktopControlStopRpc,
  desktopKeyboardPressRpc,
  desktopKeyboardTypeRpc,
  desktopMouseRpc,
  desktopStateRpc,
  desktopStreamSub,
  desktopWindowActionRpc,
  desktopWindowsListRpc,
} from "../shared/contracts";
import {
  type FrameObjectUrl,
  createFrameObjectUrl,
  subscribeDocumentVisibility,
} from "./web";

type PointerMode = "click" | "double_click" | "right_click" | "middle_click" | "move" | "drag";

const POINTER_MODES: { id: PointerMode; label: string; shortLabel: string }[] = [
  { id: "click", label: "Left Click", shortLabel: "Left" },
  { id: "double_click", label: "Double Click", shortLabel: "2x" },
  { id: "right_click", label: "Right Click", shortLabel: "Right" },
  { id: "middle_click", label: "Middle Click", shortLabel: "Mid" },
  { id: "move", label: "Move", shortLabel: "Move" },
  { id: "drag", label: "Drag", shortLabel: "Drag" },
];

interface StreamBridgeProps {
  displayId: string;
  fps: number;
  quality: number;
  maxWidth: number;
  includeCursor: boolean;
  onFrame: (frame: CaptureFrame) => void;
  onStreamError: (message: string | null) => void;
  onStatusChange: (status: PluginSubscriptionState["status"], error?: string) => void;
}

function DesktopStreamBridge({
  displayId,
  fps,
  quality,
  maxWidth,
  includeCursor,
  onFrame,
  onStreamError,
  onStatusChange,
}: StreamBridgeProps) {
  const state = useSubscription(
    desktopStreamSub,
    { displayId, fps, quality, maxWidth, includeCursor },
    (event) => {
      if (event.type === "frame") {
        onStreamError(null);
        onFrame(event.frame);
      } else {
        onStreamError(event.message);
      }
    },
  );

  const errorMessage = state.status === "error" ? state.error.message : undefined;
  useEffect(() => {
    onStatusChange(state.status, errorMessage);
  }, [state.status, errorMessage, onStatusChange]);

  return null;
}

function extractRelativePoint(event: GestureResponderEvent): DesktopPoint | null {
  const native = event.nativeEvent as {
    locationX?: number;
    locationY?: number;
    offsetX?: number;
    offsetY?: number;
  };
  const x = typeof native.locationX === "number" ? native.locationX : native.offsetX;
  const y = typeof native.locationY === "number" ? native.locationY : native.offsetY;
  if (typeof x !== "number" || typeof y !== "number" || Number.isNaN(x) || Number.isNaN(y)) {
    return null;
  }
  return { x, y };
}

interface RenderedFrame {
  uri: string;
  width: number;
  height: number;
  sourceBounds: CaptureFrame["sourceBounds"];
  cursor: CaptureFrame["cursor"];
  timestamp: number;
}

export interface DesktopControlViewProps extends PluginHostProps {
  onOpenSettings?: () => void;
}

export function DesktopControlView({
  theme,
  host,
  layout,
  onOpenSettings,
}: DesktopControlViewProps) {
  const toast = useToast();
  const settingsState = useSettings(computerControlSettings);
  const settings = settingsState.status === "ready" ? settingsState.values : DEFAULT_SETTINGS;

  const getState = useRpc(desktopStateRpc);
  const stopControl = useRpc(desktopControlStopRpc);
  const captureSnapshot = useRpc(desktopCaptureRpc);
  const sendMouse = useRpc(desktopMouseRpc);
  const typeText = useRpc(desktopKeyboardTypeRpc);
  const pressKeys = useRpc(desktopKeyboardPressRpc);
  const listWindows = useRpc(desktopWindowsListRpc);
  const runWindowAction = useRpc(desktopWindowActionRpc);
  const readClipboard = useRpc(desktopClipboardGetRpc);
  const writeClipboard = useRpc(desktopClipboardSetRpc);

  const [displayId, setDisplayId] = useState<string>("primary");
  const [streaming, setStreaming] = useState<boolean>(false);
  const [pageVisible, setPageVisible] = useState<boolean>(true);
  const [pointerMode, setPointerMode] = useState<PointerMode>("click");
  const [frame, setFrame] = useState<RenderedFrame | null>(null);
  const currentUrlRef = useRef<FrameObjectUrl | null>(null);
  const pendingRevokeRef = useRef<FrameObjectUrl | null>(null);

  const handleIncomingFrame = useCallback((incoming: CaptureFrame) => {
    const nextUrl = createFrameObjectUrl(incoming.base64, incoming.mimeType);
    // If an older URL was still awaiting onLoadEnd, revoke it immediately so at most 2 frames exist.
    if (pendingRevokeRef.current) {
      pendingRevokeRef.current.revoke();
      pendingRevokeRef.current = null;
    }
    if (currentUrlRef.current) {
      pendingRevokeRef.current = currentUrlRef.current;
    }
    currentUrlRef.current = nextUrl;

    setFrame({
      uri: nextUrl.uri,
      width: incoming.width,
      height: incoming.height,
      sourceBounds: incoming.sourceBounds,
      cursor: incoming.cursor,
      timestamp: incoming.timestamp,
    });
  }, []);

  const handleImageLoadEnd = useCallback(() => {
    if (pendingRevokeRef.current) {
      pendingRevokeRef.current.revoke();
      pendingRevokeRef.current = null;
    }
  }, []);

  useEffect(() => {
    return subscribeDocumentVisibility(setPageVisible);
  }, []);

  useEffect(() => {
    return () => {
      if (pendingRevokeRef.current) {
        pendingRevokeRef.current.revoke();
        pendingRevokeRef.current = null;
      }
      if (currentUrlRef.current) {
        currentUrlRef.current.revoke();
        currentUrlRef.current = null;
      }
    };
  }, []);
  const [streamStatus, setStreamStatus] = useState<PluginSubscriptionState["status"] | "paused">(
    "paused",
  );
  const [streamError, setStreamError] = useState<string | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [lastClickMarker, setLastClickMarker] = useState<{
    x: number;
    y: number;
    desktopX: number;
    desktopY: number;
  } | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{
    x: number;
    y: number;
    desktopX: number;
    desktopY: number;
  } | null>(null);

  const [typeDraft, setTypeDraft] = useState<string>("");
  const [hotkeyDraft, setHotkeyDraft] = useState<string>("");
  const [windowsOpen, setWindowsOpen] = useState<boolean>(false);
  const [clipboardOpen, setClipboardOpen] = useState<boolean>(false);
  const [clipboardDraft, setClipboardDraft] = useState<string>("");

  const stateQuery = useQuery({
    queryKey: ["paseo-computer-control", host.id, "state"],
    queryFn: () => getState({}),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => (pageVisible && !query.state.error ? 10_000 : false),
  });

  const stopControlMutation = useMutation({
    mutationFn: () => stopControl({}),
    onSuccess: () => {
      toast.show("Desktop control stopped", { variant: "warning" });
      void stateQuery.refetch();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const windowsQuery = useQuery({
    queryKey: ["paseo-computer-control", host.id, "windows"],
    queryFn: () => listWindows({ includeMinimized: true }),
    enabled: windowsOpen,
    retry: false,
  });

  const snapshotMutation = useMutation({
    mutationFn: () =>
      captureSnapshot({
        displayId,
        format: "jpeg",
        quality: settings.streamQuality,
        maxWidth: settings.streamMaxWidth,
        includeCursor: settings.includeCursor,
      }),
    onSuccess: (captured) => {
      handleIncomingFrame(captured);
      setStreamError(null);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const mouseMutation = useMutation({
    mutationFn: sendMouse,
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const typeMutation = useMutation({
    mutationFn: typeText,
    onSuccess: () => {
      setTypeDraft("");
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const keyMutation = useMutation({
    mutationFn: pressKeys,
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const windowActionMutation = useMutation({
    mutationFn: runWindowAction,
    onSuccess: (_data, vars) => {
      toast.show(`Window ${vars.action} sent`, { variant: "success" });
      void windowsQuery.refetch();
      void stateQuery.refetch();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const clipboardGetMutation = useMutation({
    mutationFn: () => readClipboard({}),
    onSuccess: (data) => {
      setClipboardDraft(data.text);
      toast.show("Loaded host clipboard", { variant: "info" });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const clipboardSetMutation = useMutation({
    mutationFn: (text: string) => writeClipboard({ text }),
    onSuccess: () => {
      toast.show("Updated host clipboard", { variant: "success" });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : String(error));
    },
  });

  const handleStatusChange = useCallback(
    (status: PluginSubscriptionState["status"], err?: string) => {
      setStreamStatus(status);
      if (status === "error") {
        setStreaming(false);
        setStreamError(err ?? "Host disconnected. Stream paused.");
      } else if (err) {
        setStreamError(err);
      }
    },
    [],
  );

  const handleStageLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setStageSize((prev) =>
      Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
        ? prev
        : { width, height },
    );
  }, []);

  const fitted = useMemo(() => {
    const srcW = frame?.sourceBounds.width || 16;
    const srcH = frame?.sourceBounds.height || 9;
    const aspect = srcW / Math.max(1, srcH);

    if (stageSize.width <= 0 || stageSize.height <= 0) {
      return { width: 0, height: 0 };
    }

    const stageAspect = stageSize.width / stageSize.height;
    if (stageAspect > aspect) {
      const height = Math.floor(stageSize.height);
      const width = Math.floor(height * aspect);
      return { width, height };
    }
    const width = Math.floor(stageSize.width);
    const height = Math.floor(width / aspect);
    return { width, height };
  }, [frame?.sourceBounds.width, frame?.sourceBounds.height, stageSize.width, stageSize.height]);

  const handleViewportPress = useCallback(
    (event: GestureResponderEvent) => {
      if (!frame || fitted.width <= 0 || fitted.height <= 0) {
        return;
      }
      const rel = extractRelativePoint(event);
      if (!rel) {
        return;
      }

      const nx = Math.max(0, Math.min(1, rel.x / fitted.width));
      const ny = Math.max(0, Math.min(1, rel.y / fitted.height));
      const desktopX = Math.round(frame.sourceBounds.x + nx * frame.sourceBounds.width);
      const desktopY = Math.round(frame.sourceBounds.y + ny * frame.sourceBounds.height);

      setLastClickMarker({ x: rel.x, y: rel.y, desktopX, desktopY });

      if (pointerMode === "drag") {
        if (!dragOrigin) {
          setDragOrigin({ x: rel.x, y: rel.y, desktopX, desktopY });
          toast.show(`Drag start (${desktopX}, ${desktopY}). Tap destination.`, {
            variant: "info",
          });
          return;
        }
        const from = dragOrigin;
        setDragOrigin(null);
        mouseMutation.mutate({
          action: "drag",
          fromX: from.desktopX,
          fromY: from.desktopY,
          toX: desktopX,
          toY: desktopY,
          button: "left",
          steps: 14,
          durationMs: 200,
        });
        return;
      }

      if (pointerMode === "move") {
        mouseMutation.mutate({ action: "move", x: desktopX, y: desktopY });
        return;
      }

      if (pointerMode === "double_click") {
        mouseMutation.mutate({
          action: "click",
          x: desktopX,
          y: desktopY,
          button: "left",
          count: 2,
        });
        return;
      }

      if (pointerMode === "right_click") {
        mouseMutation.mutate({
          action: "click",
          x: desktopX,
          y: desktopY,
          button: "right",
          count: 1,
        });
        return;
      }

      if (pointerMode === "middle_click") {
        mouseMutation.mutate({
          action: "click",
          x: desktopX,
          y: desktopY,
          button: "middle",
          count: 1,
        });
        return;
      }

      mouseMutation.mutate({
        action: "click",
        x: desktopX,
        y: desktopY,
        button: "left",
        count: 1,
      });
    },
    [dragOrigin, fitted.height, fitted.width, frame, mouseMutation, pointerMode, toast],
  );

  const sendScroll = useCallback(
    (deltaX: number, deltaY: number) => {
      const targetX =
        lastClickMarker?.desktopX ??
        (frame ? Math.round(frame.sourceBounds.x + frame.sourceBounds.width / 2) : undefined);
      const targetY =
        lastClickMarker?.desktopY ??
        (frame ? Math.round(frame.sourceBounds.y + frame.sourceBounds.height / 2) : undefined);

      mouseMutation.mutate({
        action: "scroll",
        ...(targetX !== undefined && targetY !== undefined ? { x: targetX, y: targetY } : {}),
        deltaX,
        deltaY,
      });
    },
    [frame, lastClickMarker, mouseMutation],
  );

  const handleSendText = useCallback(
    (withEnter: boolean) => {
      const value = typeDraft;
      if (!value && !withEnter) {
        return;
      }
      if (value) {
        typeMutation.mutate(
          { text: withEnter ? `${value}\n` : value, delayMs: 0 },
        );
      } else if (withEnter) {
        keyMutation.mutate({ keys: ["enter"], action: "tap" });
      }
    },
    [keyMutation, typeDraft, typeMutation],
  );

  const handleSendCustomHotkey = useCallback(() => {
    const parts = hotkeyDraft
      .split("+")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      return;
    }
    keyMutation.mutate(
      { keys: parts, action: "tap" },
      {
        onSuccess: () => {
          setHotkeyDraft("");
        },
      },
    );
  }, [hotkeyDraft, keyMutation]);

  const handleCopyRemoteClipboardToDevice = useCallback(async () => {
    try {
      await copyText(clipboardDraft);
      toast.show("Copied to this device", { variant: "success" });
    } catch {
      toast.error("Could not copy to device clipboard.");
    }
  }, [clipboardDraft, toast]);

  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
        padding: layout.compact ? 10 : 14,
        gap: 10,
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
        paddingVertical: 6,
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
      muted: {
        color: theme.colors.foregroundMuted,
        fontSize: 12,
      },
      stage: {
        flex: 1,
        minHeight: layout.compact ? 220 : 320,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        overflow: "hidden" as const,
        padding: 6,
      },
      input: {
        flex: 1,
        minWidth: layout.compact ? 140 : 220,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        color: theme.colors.foreground,
        fontSize: 13,
      },
      hotkeyInput: {
        width: layout.compact ? 120 : 160,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        color: theme.colors.foreground,
        fontSize: 13,
      },
      statusDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
      },
      banner: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      windowRow: {
        padding: 12,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 8,
      },
      windowTitle: {
        color: theme.colors.foreground,
        fontSize: 13,
        fontWeight: "600" as const,
      },
    }),
    [layout.compact, theme],
  );

  const displays = stateQuery.data?.displays ?? [];
  const unsupportedError =
    stateQuery.data && !stateQuery.data.supported ? stateQuery.data.error : null;

  const statusColor = !streaming
    ? theme.colors.statusWarning
    : streamStatus === "live" && !streamError
      ? theme.colors.statusSuccess
      : streamStatus === "error" || streamError
        ? theme.colors.statusDanger
        : theme.colors.statusWarning;

  const statusLabel = !streaming
    ? "Paused"
    : streamError
      ? "Stream error"
      : streamStatus === "live"
        ? `Live ${settings.streamFps} fps`
        : streamStatus === "connecting"
          ? "Connecting..."
          : "Stopped";

  const displayOptions = useMemo(() => {
    const opts: { id: string; label: string }[] = [{ id: "primary", label: "Primary" }];
    if (displays.length > 1) {
      opts.push({ id: "all", label: "All Displays" });
      for (const d of displays) {
        opts.push({
          id: d.id,
          label: `Display ${d.index + 1} (${d.bounds.width}x${d.bounds.height})`,
        });
      }
    }
    return opts;
  }, [displays]);

  return (
    <View style={styles.root}>
      {streaming && pageVisible && !unsupportedError ? (
        <DesktopStreamBridge
          displayId={displayId}
          fps={settings.streamFps}
          quality={settings.streamQuality}
          maxWidth={settings.streamMaxWidth}
          includeCursor={settings.includeCursor}
          onFrame={handleIncomingFrame}
          onStreamError={setStreamError}
          onStatusChange={handleStatusChange}
        />
      ) : null}

      {/* Top Control Bar */}
      <View style={styles.bar}>
        <View style={styles.row}>
          <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
          <Text style={styles.pillText}>{host.label}</Text>
          <Text style={styles.muted}>{statusLabel}</Text>
          {frame ? (
            <Text style={styles.muted}>
              · {frame.sourceBounds.width}x{frame.sourceBounds.height} · Cursor ({frame.cursor.x},{" "}
              {frame.cursor.y})
            </Text>
          ) : null}
        </View>

        <View style={styles.row}>
          {displayOptions.map((opt) => {
            const active = displayId === opt.id;
            return (
              <Pressable
                key={opt.id}
                accessibilityRole="button"
                accessibilityLabel={`Select ${opt.label}`}
                style={[styles.pill, active && styles.pillActive]}
                onPress={() => {
                  setDisplayId(opt.id);
                  setDragOrigin(null);
                  setLastClickMarker(null);
                }}
              >
                <Text style={active ? styles.pillTextActive : styles.pillText}>{opt.label}</Text>
              </Pressable>
            );
          })}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={streaming ? "Pause live stream" : "Resume live stream"}
            style={[styles.pill, streaming && styles.pillActive]}
            onPress={() => {
              setStreaming((prev) => {
                const next = !prev;
                if (!next) setStreamStatus("paused");
                return next;
              });
            }}
          >
            <Icon
              name={streaming ? "Pause" : "Play"}
              size={14}
              color={streaming ? theme.colors.accentForeground : theme.colors.foreground}
            />
            <Text style={streaming ? styles.pillTextActive : styles.pillText}>
              {streaming ? "Pause" : "Live"}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Capture snapshot"
            style={styles.pill}
            onPress={() => snapshotMutation.mutate()}
          >
            <Icon name="Camera" size={14} color={theme.colors.foreground} />
            {!layout.compact ? <Text style={styles.pillText}>Snap</Text> : null}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open window manager"
            style={styles.pill}
            onPress={() => setWindowsOpen(true)}
          >
            <Icon name="AppWindow" size={14} color={theme.colors.foreground} />
            {!layout.compact ? <Text style={styles.pillText}>Windows</Text> : null}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open clipboard sync"
            style={styles.pill}
            onPress={() => {
              setClipboardOpen(true);
              clipboardGetMutation.mutate();
            }}
          >
            <Icon name="Clipboard" size={14} color={theme.colors.foreground} />
            {!layout.compact ? <Text style={styles.pillText}>Clipboard</Text> : null}
          </Pressable>

          {onOpenSettings ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open computer control settings"
              style={styles.pill}
              onPress={onOpenSettings}
            >
              <Icon name="Settings" size={14} color={theme.colors.foreground} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {stateQuery.data?.controlActive ? (
        <View
          style={[
            styles.banner,
            { borderColor: theme.colors.statusWarning },
          ]}
        >
          <View style={styles.row}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: theme.colors.statusWarning },
              ]}
            />
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
              {stateQuery.data.controlLabel ?? "Paseo is controlling this computer"}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop Paseo desktop control"
            style={[
              styles.pill,
              {
                backgroundColor: theme.colors.statusDanger,
                borderColor: theme.colors.statusDanger,
              },
            ]}
            onPress={() => stopControlMutation.mutate()}
          >
            <Icon name="X" size={13} color={theme.colors.accentForeground} />
            <Text style={styles.pillTextActive}>Stop Control</Text>
          </Pressable>
        </View>
      ) : null}

      {unsupportedError || streamError ? (
        <View style={styles.banner}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, flex: 1 }}>
            {unsupportedError ?? streamError}
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.pill}
            onPress={() => {
              setStreamError(null);
              void stateQuery.refetch();
              snapshotMutation.mutate();
            }}
          >
            <Icon name="RefreshCw" size={13} color={theme.colors.foreground} />
            <Text style={styles.pillText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {dragOrigin ? (
        <View style={styles.banner}>
          <Text style={{ color: theme.colors.foreground, fontSize: 12, flex: 1 }}>
            Drag started at ({dragOrigin.desktopX}, {dragOrigin.desktopY}). Tap destination on the
            screen to drop.
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.pill}
            onPress={() => setDragOrigin(null)}
          >
            <Text style={styles.pillText}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Interactive Desktop Viewport */}
      <View style={styles.stage} onLayout={handleStageLayout}>
        {frame && fitted.width > 0 && fitted.height > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Interactive desktop screen"
            onPress={handleViewportPress}
            style={{
              width: fitted.width,
              height: fitted.height,
              position: "relative",
              overflow: "hidden",
              borderRadius: 6,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <View
              pointerEvents="none"
              style={{ width: fitted.width, height: fitted.height }}
            >
              <Image
                source={{ uri: frame.uri }}
                style={{ width: fitted.width, height: fitted.height }}
                resizeMode="stretch"
                fadeDuration={0}
                onLoadEnd={handleImageLoadEnd}
              />
            </View>
            {lastClickMarker ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: Math.max(0, Math.min(fitted.width - 14, lastClickMarker.x - 7)),
                  top: Math.max(0, Math.min(fitted.height - 14, lastClickMarker.y - 7)),
                  width: 14,
                  height: 14,
                  borderRadius: 7,
                  borderWidth: 2,
                  borderColor: theme.colors.accent,
                }}
              />
            ) : null}
            {dragOrigin ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: Math.max(0, Math.min(fitted.width - 18, dragOrigin.x - 9)),
                  top: Math.max(0, Math.min(fitted.height - 18, dragOrigin.y - 9)),
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  borderWidth: 2,
                  borderColor: theme.colors.statusWarning,
                }}
              />
            ) : null}
          </Pressable>
        ) : (
          <View style={{ alignItems: "center", gap: 10, paddingHorizontal: 16 }}>
            {streaming || snapshotMutation.isPending ? (
              <ActivityIndicator color={theme.colors.accent} />
            ) : (
              <Icon name="Monitor" size={28} color={theme.colors.foregroundMuted} />
            )}
            <Text style={[styles.muted, { textAlign: "center" }]}>
              {unsupportedError
                ? "Desktop control is unavailable on this host."
                : streaming || snapshotMutation.isPending
                  ? "Capturing desktop screen..."
                  : "Stream paused to save GPU/bandwidth. Click Live to stream or Snap for a single frame."}
            </Text>
            {!unsupportedError && !streaming && !snapshotMutation.isPending ? (
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start live desktop stream"
                  style={[styles.pill, styles.pillActive]}
                  onPress={() => {
                    setStreamError(null);
                    setStreamStatus("connecting");
                    setStreaming(true);
                  }}
                >
                  <Icon name="Play" size={14} color={theme.colors.accentForeground} />
                  <Text style={styles.pillTextActive}>Start Live Stream</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Take single desktop snapshot"
                  style={styles.pill}
                  onPress={() => snapshotMutation.mutate()}
                >
                  <Icon name="Camera" size={14} color={theme.colors.foreground} />
                  <Text style={styles.pillText}>Take Snapshot</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
      </View>

      {/* Pointer Mode + Scroll Toolbar */}
      <View style={styles.bar}>
        <View style={styles.row}>
          {POINTER_MODES.map((mode) => {
            const active = pointerMode === mode.id;
            return (
              <Pressable
                key={mode.id}
                accessibilityRole="button"
                accessibilityLabel={`Pointer mode ${mode.label}`}
                style={[styles.pill, active && styles.pillActive]}
                onPress={() => {
                  setPointerMode(mode.id);
                  if (mode.id !== "drag") {
                    setDragOrigin(null);
                  }
                }}
              >
                <Text style={active ? styles.pillTextActive : styles.pillText}>
                  {layout.compact ? mode.shortLabel : mode.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.row}>
          <Text style={styles.muted}>Scroll:</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll up"
            style={styles.pill}
            onPress={() => sendScroll(0, 3)}
          >
            <Icon name="ArrowUp" size={14} color={theme.colors.foreground} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll down"
            style={styles.pill}
            onPress={() => sendScroll(0, -3)}
          >
            <Icon name="ArrowDown" size={14} color={theme.colors.foreground} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll left"
            style={styles.pill}
            onPress={() => sendScroll(-3, 0)}
          >
            <Icon name="ArrowLeft" size={14} color={theme.colors.foreground} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll right"
            style={styles.pill}
            onPress={() => sendScroll(3, 0)}
          >
            <Icon name="ArrowRight" size={14} color={theme.colors.foreground} />
          </Pressable>
        </View>
      </View>

      {/* Keyboard Input & Quick Keys */}
      <View style={[styles.bar, { flexDirection: "column", alignItems: "stretch" }]}>
        <View style={styles.row}>
          <TextInput
            style={styles.input}
            value={typeDraft}
            onChangeText={setTypeDraft}
            placeholder="Type text to send to the focused window..."
            placeholderTextColor={theme.colors.foregroundMuted}
            returnKeyType="send"
            onSubmitEditing={() => handleSendText(true)}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Type text"
            style={[styles.pill, styles.pillActive]}
            onPress={() => handleSendText(false)}
          >
            <Icon name="Keyboard" size={14} color={theme.colors.accentForeground} />
            <Text style={styles.pillTextActive}>Type</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Type text and press Enter"
            style={styles.pill}
            onPress={() => handleSendText(true)}
          >
            <Icon name="Send" size={14} color={theme.colors.foreground} />
            <Text style={styles.pillText}>+Enter</Text>
          </Pressable>

          <TextInput
            style={styles.hotkeyInput}
            value={hotkeyDraft}
            onChangeText={setHotkeyDraft}
            placeholder="Hotkey (ctrl+shift+p)"
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="send"
            onSubmitEditing={handleSendCustomHotkey}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send custom hotkey"
            style={styles.pill}
            onPress={handleSendCustomHotkey}
          >
            <Text style={styles.pillText}>Send Key</Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {QUICK_KEY_PRESETS.map((preset) => (
              <Pressable
                key={preset.label}
                accessibilityRole="button"
                accessibilityLabel={`Press ${preset.label}`}
                style={styles.pill}
                onPress={() => keyMutation.mutate({ keys: preset.keys, action: "tap" })}
              >
                <Text style={styles.pillText}>{preset.label}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </View>

      {/* Window Manager Modal */}
      <Modal
        title="Desktop Windows"
        icon={<Icon name="AppWindow" size={18} color={theme.colors.foreground} />}
        open={windowsOpen}
        onOpenChange={setWindowsOpen}
      >
        <Modal.Content>
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <Text style={styles.muted}>
              {windowsQuery.data ? `${windowsQuery.data.windows.length} visible window(s)` : ""}
            </Text>
            <Pressable
              accessibilityRole="button"
              style={styles.pill}
              onPress={() => void windowsQuery.refetch()}
            >
              <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
              <Text style={styles.pillText}>Refresh</Text>
            </Pressable>
          </View>

          {windowsQuery.isLoading ? (
            <ActivityIndicator color={theme.colors.accent} />
          ) : windowsQuery.error ? (
            <Text style={{ color: theme.colors.statusDanger }}>
              {windowsQuery.error instanceof Error
                ? windowsQuery.error.message
                : String(windowsQuery.error)}
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              {(windowsQuery.data?.windows ?? []).map((win: WindowInfo) => (
                <View key={win.hwnd} style={styles.windowRow}>
                  <View style={{ gap: 2 }}>
                    <Text style={styles.windowTitle} numberOfLines={2}>
                      {win.title}
                    </Text>
                    <Text style={styles.muted}>
                      {win.processName} (PID {win.pid}) · {win.bounds.width}x{win.bounds.height}
                      {win.isFocused ? " · Focused" : ""}
                      {win.isMinimized ? " · Minimized" : ""}
                      {win.isMaximized ? " · Maximized" : ""}
                    </Text>
                  </View>

                  <View style={styles.row}>
                    <Pressable
                      accessibilityRole="button"
                      style={[styles.pill, styles.pillActive]}
                      onPress={() =>
                        windowActionMutation.mutate({ action: "focus", hwnd: win.hwnd })
                      }
                    >
                      <Text style={styles.pillTextActive}>Focus</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      style={styles.pill}
                      onPress={() =>
                        windowActionMutation.mutate({ action: "minimize", hwnd: win.hwnd })
                      }
                    >
                      <Icon name="Minimize2" size={13} color={theme.colors.foreground} />
                      <Text style={styles.pillText}>Min</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      style={styles.pill}
                      onPress={() =>
                        windowActionMutation.mutate({ action: "maximize", hwnd: win.hwnd })
                      }
                    >
                      <Icon name="Maximize2" size={13} color={theme.colors.foreground} />
                      <Text style={styles.pillText}>Max</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      style={styles.pill}
                      onPress={() =>
                        windowActionMutation.mutate({ action: "restore", hwnd: win.hwnd })
                      }
                    >
                      <Text style={styles.pillText}>Restore</Text>
                    </Pressable>
                    {settings.allowWindowClose ? (
                      <Pressable
                        accessibilityRole="button"
                        style={styles.pill}
                        onPress={() =>
                          windowActionMutation.mutate({ action: "close", hwnd: win.hwnd })
                        }
                      >
                        <Icon name="X" size={13} color={theme.colors.statusDanger} />
                        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
                          Close
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          )}
        </Modal.Content>
      </Modal>

      {/* Clipboard Modal */}
      <Modal
        title="Host Clipboard"
        icon={<Icon name="Clipboard" size={18} color={theme.colors.foreground} />}
        open={clipboardOpen}
        onOpenChange={setClipboardOpen}
      >
        <Modal.Content>
          <Text style={styles.muted}>
            Read or update plain text on the Windows clipboard for {host.label}.
          </Text>
          <TextInput
            multiline
            numberOfLines={6}
            style={[
              styles.input,
              {
                minHeight: 140,
                textAlignVertical: "top",
              },
            ]}
            value={clipboardDraft}
            onChangeText={setClipboardDraft}
            placeholder="Clipboard text..."
            placeholderTextColor={theme.colors.foregroundMuted}
          />
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              style={styles.pill}
              onPress={() => clipboardGetMutation.mutate()}
            >
              <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
              <Text style={styles.pillText}>Read from host</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={[styles.pill, styles.pillActive]}
              onPress={() => clipboardSetMutation.mutate(clipboardDraft)}
            >
              <Icon name="Check" size={14} color={theme.colors.accentForeground} />
              <Text style={styles.pillTextActive}>Write to host</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={styles.pill}
              onPress={() => void handleCopyRemoteClipboardToDevice()}
            >
              <Icon name="Copy" size={14} color={theme.colors.foreground} />
              <Text style={styles.pillText}>Copy to this device</Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
