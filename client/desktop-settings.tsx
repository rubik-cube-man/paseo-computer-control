import {
  type PluginSurfaceProps,
  useRpc,
  useSettings,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Text, View } from "react-native";
import {
  type ComputerControlSettingsValues,
  computerControlSettings,
  desktopStateRpc,
} from "../shared/contracts";

const AGENT_MODE_OPTIONS = [
  { label: "All interactive agents", value: "all" },
  { label: "Per-agent opt-in (composer toggle)", value: "opt-in" },
  { label: "Disabled", value: "off" },
] as const;

const FPS_OPTIONS = [
  { label: "1 FPS (lowest bandwidth)", value: "1" },
  { label: "2 FPS", value: "2" },
  { label: "3 FPS (recommended)", value: "3" },
  { label: "5 FPS", value: "5" },
  { label: "8 FPS", value: "8" },
  { label: "10 FPS", value: "10" },
  { label: "15 FPS (highest CPU)", value: "15" },
] as const;

const QUALITY_OPTIONS = [
  { label: "45% (compact)", value: "45" },
  { label: "65% (balanced)", value: "65" },
  { label: "80% (crisp)", value: "80" },
  { label: "90% (high)", value: "90" },
] as const;

const STREAM_WIDTH_OPTIONS = [
  { label: "800 px", value: "800" },
  { label: "1024 px", value: "1024" },
  { label: "1280 px (balanced)", value: "1280" },
  { label: "1600 px", value: "1600" },
  { label: "1920 px", value: "1920" },
] as const;

const AGENT_WIDTH_OPTIONS = [
  { label: "1024 px", value: "1024" },
  { label: "1280 px", value: "1280" },
  { label: "1600 px (recommended)", value: "1600" },
  { label: "1920 px", value: "1920" },
  { label: "2560 px", value: "2560" },
] as const;

const GRACE_PERIOD_OPTIONS = [
  { label: "0s (release immediately)", value: "0" },
  { label: "1.5 seconds", value: "1500" },
  { label: "3 seconds (recommended)", value: "3000" },
  { label: "5 seconds", value: "5000" },
  { label: "10 seconds", value: "10000" },
] as const;

export function DesktopSettingsScreen({ theme, host }: PluginSurfaceProps) {
  const settings = useSettings(computerControlSettings);
  const getState = useRpc(desktopStateRpc);
  const toast = useToast();

  const hostState = useQuery({
    queryKey: ["paseo-computer-control", host.id, "settings-diagnostics"],
    queryFn: () => getState({}),
    retry: false,
  });

  if (settings.status === "loading") {
    return (
      <View style={{ padding: 24, alignItems: "center" }}>
        <ActivityIndicator color={theme.colors.accent} />
      </View>
    );
  }

  if (settings.status === "invalid" || settings.status === "error") {
    return (
      <SettingsSection title="Computer Control Settings">
        <SettingsCard>
          <SettingsRow
            label="Settings state error"
            hint={settings.error}
            error={settings.saveError}
          />
          <SettingsAction
            label="Recover settings"
            hint="Reset the stored configuration back to defaults."
            actionLabel="Reset defaults"
            disabled={settings.saving}
            onPress={() => {
              void settings.reset().then((ok) => {
                if (ok) toast.show("Settings reset to defaults", { variant: "success" });
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  const { values, revision, saving, saveError } = settings;

  const patch = (partial: Partial<ComputerControlSettingsValues>) => {
    void settings.save({ ...values, ...partial }, revision).then((ok) => {
      if (!ok) {
        toast.error("Failed to save settings.");
      }
    });
  };

  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title="Agent Desktop Tools">
        <SettingsCard>
          <SettingsSelect
            label="Agent tool access"
            hint="Controls whether agents receive desktop screenshot, mouse, keyboard, window, and clipboard tools."
            value={values.agentToolsMode}
            options={AGENT_MODE_OPTIONS}
            disabled={saving}
            error={saveError}
            onValueChange={(agentToolsMode) => patch({ agentToolsMode })}
          />
          <SettingsSwitch
            label="Allow background agents"
            hint="Attach desktop control tools to background helper agents as well."
            value={values.allowBackgroundAgents}
            disabled={saving || values.agentToolsMode === "off"}
            onValueChange={(allowBackgroundAgents) => patch({ allowBackgroundAgents })}
          />
          <SettingsSwitch
            label="Append usage instructions"
            hint="Inject short coordinate-mapping and verification guidance into agent prompts."
            value={values.appendAgentInstructions}
            disabled={saving || values.agentToolsMode === "off"}
            onValueChange={(appendAgentInstructions) => patch({ appendAgentInstructions })}
          />
          <SettingsSwitch
            label="Allow closing windows"
            hint="Permit the UI and agents to send WM_CLOSE to desktop windows."
            value={values.allowWindowClose}
            disabled={saving}
            onValueChange={(allowWindowClose) => patch({ allowWindowClose })}
          />
          <SettingsSwitch
            label="Show desktop border & Stop button"
            hint="Display an orange border around all monitors and a top Stop Control button while an agent controls the desktop."
            value={values.showControlOverlay}
            disabled={saving}
            onValueChange={(showControlOverlay) => patch({ showControlOverlay })}
          />
          <SettingsSelect
            label="Agent screenshot max width"
            hint="Downscales wider monitors before saving screenshots for agent inspection."
            value={String(values.agentScreenshotMaxWidth)}
            options={AGENT_WIDTH_OPTIONS}
            disabled={saving}
            onValueChange={(next) => patch({ agentScreenshotMaxWidth: Number(next) })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Work Queue & Project Locks">
        <SettingsCard>
          <SettingsSwitch
            label="Enable per-project work queue"
            hint="Hold one lock per project across workspaces while keeping sub-agents unblocked and retaining the parent workspace lock until descendant sub-agents finish."
            value={values.queueEnabled}
            disabled={saving}
            onValueChange={(queueEnabled) => patch({ queueEnabled })}
          />
          <SettingsSelect
            label="Sub-agent handoff grace period"
            hint="How long to hold the project lock after a sub-agent finishes so the parent agent can wake up without losing the lock."
            value={String(values.queueSubagentGraceMs)}
            options={GRACE_PERIOD_OPTIONS}
            disabled={saving || !values.queueEnabled}
            onValueChange={(next) => patch({ queueSubagentGraceMs: Number(next) })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Live Desktop Stream">
        <SettingsCard>
          <SettingsSelect
            label="Frame rate"
            hint="Target refresh rate for the interactive Desktop Control screen."
            value={String(values.streamFps)}
            options={FPS_OPTIONS}
            disabled={saving}
            onValueChange={(next) => patch({ streamFps: Number(next) })}
          />
          <SettingsSelect
            label="JPEG quality"
            hint="Lower values reduce bandwidth over Tailscale or mobile connections."
            value={String(values.streamQuality)}
            options={QUALITY_OPTIONS}
            disabled={saving}
            onValueChange={(next) => patch({ streamQuality: Number(next) })}
          />
          <SettingsSelect
            label="Stream max width"
            hint="Maximum width of streamed frames; clicks still map to exact physical pixels."
            value={String(values.streamMaxWidth)}
            options={STREAM_WIDTH_OPTIONS}
            disabled={saving}
            onValueChange={(next) => patch({ streamMaxWidth: Number(next) })}
          />
          <SettingsSwitch
            label="Show mouse cursor"
            hint="Draw the Windows pointer onto streamed frames and snapshots."
            value={values.includeCursor}
            disabled={saving}
            onValueChange={(includeCursor) => patch({ includeCursor })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Host Status">
        <SettingsCard>
          <SettingsRow
            label={`Host: ${host.label}`}
            hint={
              hostState.isLoading
                ? "Checking desktop backend..."
                : hostState.data?.supported
                  ? `Windows desktop ready (${hostState.data.displays.length} display${hostState.data.displays.length === 1 ? "" : "s"}, virtual desktop ${hostState.data.virtualBounds.width}x${hostState.data.virtualBounds.height})`
                  : (hostState.data?.error ?? "Unavailable")
            }
          >
            <Text
              style={{
                color: hostState.data?.supported
                  ? theme.colors.statusSuccess
                  : theme.colors.foregroundMuted,
                fontSize: 12,
                fontWeight: "600",
              }}
            >
              {hostState.isLoading ? "..." : hostState.data?.supported ? "Ready" : "Unavailable"}
            </Text>
          </SettingsRow>

          <SettingsAction
            label="Reset settings"
            hint="Restore all Computer Control preferences to their defaults."
            actionLabel="Reset"
            disabled={saving}
            onPress={() => {
              void settings.reset().then((ok) => {
                if (ok) {
                  toast.show("Settings restored to defaults", { variant: "success" });
                }
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
