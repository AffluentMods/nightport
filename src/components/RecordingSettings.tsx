import { useRecording } from '../recording';
import { useKeybindings } from '../keybindings';
import { SettingRow, SettingsGroup } from './SettingsKit';
import { Select } from './Select';

/** Settings for recording mode: the switch, and how names are disguised. On this computer only. */
export function RecordingSettings({ onError }: { onError(message: string): void }) {
  const keys = useKeybindings();
  const { state, set } = useRecording();
  const change = (c: Parameters<typeof set>[0]) =>
    void set(c).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  return (
    <SettingsGroup
      id="settings-recording"
      title="Recording mode"
      description="For a screenshot, a stream or a demo video. While it is on, Nightport shows stand-ins for project, folder and chat names, folder paths, account names and paired devices, and covers the phone pairing code. It can't change what a model writes in a chat or what a command prints."
      testId="recording-settings"
    >
      <SettingRow
        label="Hide names, paths and accounts"
        hint={
          state.on
            ? 'On. The top bar says so the whole time; one click there turns it off.'
            : `Off. Also in the command palette (${keys.palette}, "Recording mode").`
        }
        htmlFor="recording-on"
      >
        <input
          id="recording-on"
          type="checkbox"
          role="switch"
          className="switch"
          checked={state.on}
          onChange={(e) => change({ on: e.target.checked })}
          data-testid="recording-on"
        />
      </SettingRow>
      <SettingRow
        label="How names are disguised"
        hint={
          state.level === 'strict'
            ? 'Unrelated words, like "willow basalt". Right for anything public.'
            : 'First two letters, three zeros, last two. Keeps the shape of a name, for a bug report.'
        }
        htmlFor="recording-level"
      >
        <Select
          id="recording-level"
          value={state.level}
          onChange={(e) => change({ level: e.target.value === 'layout' ? 'layout' : 'strict' })}
          data-testid="recording-level"
        >
          <option value="strict">Unrelated words</option>
          <option value="layout">Shape of the name</option>
        </Select>
      </SettingRow>
    </SettingsGroup>
  );
}
