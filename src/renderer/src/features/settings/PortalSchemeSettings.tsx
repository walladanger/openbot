import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import {
  PORTAL_PRESETS,
  PORTAL_TINTS,
  type PortalPreset,
  type PortalTint,
  setPortalPreset,
  setPortalTint,
  usePortalPreset,
  usePortalTint,
} from "../../portal-preset";

const PRESET_LABEL = {
  night: "settings.portalPreset.night",
  portal: "settings.portalPreset.portal",
  ember: "settings.portalPreset.ember",
  cream: "settings.portalPreset.cream",
} as const;

const TINT_LABEL = {
  "0": "settings.schemeTint.off",
  "4": "settings.schemeTint.4",
  "8": "settings.schemeTint.8",
  "12": "settings.schemeTint.12",
} as const;

export function PortalSchemeSettings(props: { mount?: HTMLElement | undefined }): JSX.Element {
  const { t } = useText();
  const preset = usePortalPreset();
  const tint = usePortalTint();
  return (
    <>
      <Item data-settings-row="settings.portalPreset.title" class="settings-modal-row">
        <ItemContent>
          <ItemTitle>{t("settings.portalPreset.title")}</ItemTitle>
          <ItemDescription>{t("settings.portalPreset.description")}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <Select<PortalPreset>
            class="settings-modal-select"
            options={[...PORTAL_PRESETS]}
            value={preset()}
            onChange={(value) => value && setPortalPreset(value)}
            placement="bottom-end"
            itemComponent={(itemProps) => (
              <SelectItem item={itemProps.item}>{t(PRESET_LABEL[itemProps.item.rawValue])}</SelectItem>
            )}
          >
            <SelectTrigger size="sm" aria-label={t("settings.portalPreset.title")}>
              <SelectValue<PortalPreset>>{(state) => t(PRESET_LABEL[state.selectedOption()])}</SelectValue>
            </SelectTrigger>
            <SelectContent mount={props.mount} />
          </Select>
        </ItemActions>
      </Item>
      <Item data-settings-row="settings.schemeTint.title" class="settings-modal-row">
        <ItemContent>
          <ItemTitle>{t("settings.schemeTint.title")}</ItemTitle>
          <ItemDescription>{t("settings.schemeTint.description")}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <Select<PortalTint>
            class="settings-modal-select"
            options={[...PORTAL_TINTS]}
            value={tint()}
            onChange={(value) => value && setPortalTint(value)}
            placement="bottom-end"
            itemComponent={(itemProps) => (
              <SelectItem item={itemProps.item}>{t(TINT_LABEL[itemProps.item.rawValue])}</SelectItem>
            )}
          >
            <SelectTrigger size="sm" aria-label={t("settings.schemeTint.title")}>
              <SelectValue<PortalTint>>{(state) => t(TINT_LABEL[state.selectedOption()])}</SelectValue>
            </SelectTrigger>
            <SelectContent mount={props.mount} />
          </Select>
        </ItemActions>
      </Item>
    </>
  );
}
