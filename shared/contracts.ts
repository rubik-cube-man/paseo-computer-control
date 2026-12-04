import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const AGENT_METADATA_KEY = "paseo-computer-control.enabled";

export const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export type DesktopRect = z.infer<typeof rectSchema>;

export const pointSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export type DesktopPoint = z.infer<typeof pointSchema>;

export const displayInfoSchema = z.object({
  id: z.string(),
  index: z.number(),
  deviceName: z.string(),
  primary: z.boolean(),
  bounds: rectSchema,
  workArea: rectSchema,
  scaleFactor: z.number(),
});

export type DisplayInfo = z.infer<typeof displayInfoSchema>;

export const windowInfoSchema = z.object({
  hwnd: z.string(),
  title: z.string(),
  processName: z.string(),
  pid: z.number(),
  bounds: rectSchema,
  isMinimized: z.boolean(),
  isMaximized: z.boolean(),
  isFocused: z.boolean(),
});

export type WindowInfo = z.infer<typeof windowInfoSchema>;

export const captureFrameSchema = z.object({
  base64: z.string(),
  mimeType: z.enum(["image/jpeg", "image/png"]),
  width: z.number(),
  height: z.number(),
  sourceBounds: rectSchema,
  cursor: pointSchema,
  timestamp: z.number(),
});

export type CaptureFrame = z.infer<typeof captureFrameSchema>;

export const computerControlSettings = defineSettings({
  id: "computer-control",
  scope: "host",
  version: 1,
  schema: z.object({
    agentToolsMode: z.enum(["all", "opt-in", "off"]).default("all"),
    allowBackgroundAgents: z.boolean().default(false),
    appendAgentInstructions: z.boolean().default(true),
    allowWindowClose: z.boolean().default(true),
    showControlOverlay: z.boolean().default(true),
    queueEnabled: z.boolean().default(true),
    queueSubagentGraceMs: z.number().int().min(0).max(30000).default(3000),
    streamFps: z.number().int().min(1).max(15).default(3),
    streamQuality: z.number().int().min(20).max(95).default(65),
    streamMaxWidth: z.number().int().min(480).max(3840).default(1280),
    includeCursor: z.boolean().default(true),
    agentScreenshotMaxWidth: z.number().int().min(640).max(3840).default(1600),
  }),
});

export type ComputerControlSettingsValues = z.infer<typeof computerControlSettings.schema>;

export const DEFAULT_SETTINGS: ComputerControlSettingsValues =
  computerControlSettings.schema.parse({});

export const desktopStateRpc = defineRpc({
  name: "desktop.state",
  input: z.object({}),
  output: z.object({
    platform: z.string(),
    supported: z.boolean(),
    error: z.string().nullable(),
    virtualBounds: rectSchema,
    cursor: pointSchema,
    displays: z.array(displayInfoSchema),
    activeWindow: windowInfoSchema.nullable(),
    controlActive: z.boolean().default(false),
    controlLabel: z.string().nullable().default(null),
  }),
});

export const desktopControlStopRpc = defineRpc({
  name: "desktop.control.stop",
  input: z.object({}),
  output: z.object({
    ok: z.literal(true),
    stoppedAgents: z.number(),
  }),
});

export const desktopCaptureRpc = defineRpc({
  name: "desktop.capture",
  input: z.object({
    displayId: z.string().default("primary"),
    format: z.enum(["jpeg", "png"]).default("jpeg"),
    quality: z.number().int().min(10).max(100).default(70),
    maxWidth: z.number().int().min(320).max(4096).default(1280),
    includeCursor: z.boolean().default(true),
    region: rectSchema.optional(),
  }),
  output: captureFrameSchema,
});

export const mouseButtonSchema = z.enum(["left", "right", "middle"]);
export type MouseButton = z.infer<typeof mouseButtonSchema>;

export const desktopMouseRpc = defineRpc({
  name: "desktop.mouse",
  input: z.discriminatedUnion("action", [
    z.object({
      action: z.literal("move"),
      x: z.number(),
      y: z.number(),
    }),
    z.object({
      action: z.literal("click"),
      x: z.number(),
      y: z.number(),
      button: mouseButtonSchema.default("left"),
      count: z.number().int().min(1).max(3).default(1),
    }),
    z.object({
      action: z.literal("down"),
      x: z.number(),
      y: z.number(),
      button: mouseButtonSchema.default("left"),
    }),
    z.object({
      action: z.literal("up"),
      x: z.number(),
      y: z.number(),
      button: mouseButtonSchema.default("left"),
    }),
    z.object({
      action: z.literal("drag"),
      fromX: z.number(),
      fromY: z.number(),
      toX: z.number(),
      toY: z.number(),
      button: mouseButtonSchema.default("left"),
      steps: z.number().int().min(2).max(60).default(12),
      durationMs: z.number().int().min(0).max(5000).default(180),
    }),
    z.object({
      action: z.literal("scroll"),
      x: z.number().optional(),
      y: z.number().optional(),
      deltaX: z.number().default(0),
      deltaY: z.number().default(0),
    }),
  ]),
  output: z.object({
    ok: z.literal(true),
    cursor: pointSchema,
  }),
});

export const desktopKeyboardTypeRpc = defineRpc({
  name: "desktop.keyboard.type",
  input: z.object({
    text: z.string(),
    delayMs: z.number().int().min(0).max(200).default(0),
  }),
  output: z.object({
    ok: z.literal(true),
    length: z.number(),
  }),
});

export const desktopKeyboardPressRpc = defineRpc({
  name: "desktop.keyboard.press",
  input: z.object({
    keys: z.array(z.string().min(1)).min(1).max(6),
    action: z.enum(["tap", "down", "up"]).default("tap"),
  }),
  output: z.object({
    ok: z.literal(true),
  }),
});

export const desktopWindowsListRpc = defineRpc({
  name: "desktop.windows.list",
  input: z.object({
    includeMinimized: z.boolean().default(true),
  }),
  output: z.object({
    windows: z.array(windowInfoSchema),
  }),
});

export const desktopWindowActionRpc = defineRpc({
  name: "desktop.windows.action",
  input: z.object({
    action: z.enum(["focus", "minimize", "maximize", "restore", "close", "move"]),
    hwnd: z.string().optional(),
    titleContains: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
  }),
  output: z.object({
    ok: z.literal(true),
    window: windowInfoSchema,
  }),
});

export const desktopClipboardGetRpc = defineRpc({
  name: "desktop.clipboard.get",
  input: z.object({}),
  output: z.object({
    text: z.string(),
  }),
});

export const desktopClipboardSetRpc = defineRpc({
  name: "desktop.clipboard.set",
  input: z.object({
    text: z.string(),
  }),
  output: z.object({
    ok: z.literal(true),
  }),
});

export const desktopStreamSub = defineSubscription({
  name: "desktop.stream",
  input: z.object({
    displayId: z.string().default("primary"),
    fps: z.number().int().min(1).max(15).default(3),
    quality: z.number().int().min(20).max(95).default(65),
    maxWidth: z.number().int().min(480).max(3840).default(1280),
    includeCursor: z.boolean().default(true),
  }),
  event: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("frame"),
      frame: captureFrameSchema,
    }),
    z.object({
      type: z.literal("error"),
      message: z.string(),
    }),
  ]),
});

export interface QuickKeyPreset {
  label: string;
  keys: string[];
}

export const QUICK_KEY_PRESETS: QuickKeyPreset[] = [
  { label: "Enter", keys: ["enter"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Win", keys: ["win"] },
  { label: "Alt+Tab", keys: ["alt", "tab"] },
  { label: "Ctrl+C", keys: ["ctrl", "c"] },
  { label: "Ctrl+V", keys: ["ctrl", "v"] },
  { label: "Ctrl+Z", keys: ["ctrl", "z"] },
  { label: "Ctrl+A", keys: ["ctrl", "a"] },
  { label: "Ctrl+S", keys: ["ctrl", "s"] },
  { label: "Alt+F4", keys: ["alt", "f4"] },
  { label: "Win+D", keys: ["win", "d"] },
  { label: "Task Mgr", keys: ["ctrl", "shift", "escape"] },
];
