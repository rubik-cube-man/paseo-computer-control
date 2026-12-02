import { useComposer, useSettings } from "@getpaseo/plugin/client";
import { Toggle } from "@getpaseo/plugin/client/ui";
import {
  AGENT_METADATA_KEY,
  DEFAULT_SETTINGS,
  computerControlSettings,
} from "../shared/contracts";

export function DesktopComposerToggle() {
  const composer = useComposer();
  const settingsState = useSettings(computerControlSettings);
  const settings = settingsState.status === "ready" ? settingsState.values : DEFAULT_SETTINGS;

  if (settings.agentToolsMode === "off") {
    return null;
  }

  const rawOverride = composer.agent.metadata[AGENT_METADATA_KEY];
  const enabled =
    typeof rawOverride === "boolean" ? rawOverride : settings.agentToolsMode === "all";

  return (
    <Toggle
      title="Desktop control"
      icon="Monitor"
      value={enabled}
      onValueChange={({ value }) => composer.setMetadata({ [AGENT_METADATA_KEY]: value })}
    />
  );
}
