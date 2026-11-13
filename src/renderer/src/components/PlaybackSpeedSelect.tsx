import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import Select from './Select';
import { withBlur } from '../util';


const speedPresets = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3];

const formatSpeed = (speed: number) => `${Number(speed.toFixed(2))}x`;

// Broccocut: pick a playback speed. J/L can still fine-tune it, which shows up here as a custom value.
function PlaybackSpeedSelect({ speed, onChange }: { speed: number, onChange: (newSpeed: number) => void }) {
  const { t } = useTranslation();

  const preset = speedPresets.find((p) => Math.abs(p - speed) < 0.005);

  return (
    <Select
      title={t('Playback speed')}
      value={preset != null ? String(preset) : 'custom'}
      onChange={withBlur((e) => onChange(Number(e.target.value)))}
      style={{ width: '4.4em', height: '1.8em' }}
    >
      {preset == null && <option value="custom" disabled>{formatSpeed(speed)}</option>}
      {speedPresets.map((p) => <option key={p} value={String(p)}>{formatSpeed(p)}</option>)}
    </Select>
  );
}

export default memo(PlaybackSpeedSelect);
