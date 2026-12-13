import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getSoundPrefs, getSoundVolume, previewSound, SOUND_CATALOG, SOUND_EVENT, SOUND_GROUPS, setSoundEnabled, setSoundVolume, type SoundName,
} from '../lib/sound';

/** What each category covers, in a few words. */
const GROUP_DETAIL: Record<string, string> = {
  Trading: 'Swaps, filled orders, price warnings, errors',
  Alerts: 'Wallets you follow',
  'Wallets & invites': 'Connect, disconnect, money received, invites',
  Interface: 'PicoSafety, copied, connection, menu taps',
};

/**
 * Sound settings (from the header's sound icon), in the centred window. All sounds on or off, the volume, then each
 * category with its own switch (owner, 26 Nov); tapping a category opens its sounds right below it, each with a ▶
 * preview and its own switch. Lines and text only, no boxes. Esc, ✕ or a click on the blurred page closes it.
 */
export default function SoundMenu({ muted, onMutedChange, onClose }: {
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
  onClose: () => void;
}) {
  const [prefs, setPrefs] = useState(getSoundPrefs);
  const [volume, setVolume] = useState(getSoundVolume);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => { setPrefs(getSoundPrefs()); setVolume(getSoundVolume()); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener(SOUND_EVENT, sync);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener(SOUND_EVENT, sync); window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const groupItems = (group: string) => SOUND_CATALOG.filter((item) => item.group === group);
  // A category is on while any of its sounds is on.
  const groupOn = (group: string) => groupItems(group).some((item) => prefs[item.name] !== false);
  const toggleGroup = (group: string, on: boolean) => {
    const items = groupItems(group);
    for (const item of items) setSoundEnabled(item.name, on);
    setPrefs(getSoundPrefs());
    if (on && !muted && items[0]) previewSound(items[0].name);
  };
  const toggleOne = (name: SoundName, on: boolean) => { setSoundEnabled(name, on); setPrefs(getSoundPrefs()); if (on && !muted) previewSound(name); };
  const percent = Math.round(volume * 100);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="wallet-pop-layer sound-sheet-layer">
      <button type="button" className="wallet-pop-scrim" aria-label="Close" onClick={onClose} />
      <div className="wallet-pop sound-menu" role="dialog" aria-labelledby="sound-sheet-title">
        <div className="wallet-pop-head">
          <h2 id="sound-sheet-title">Sounds</h2>
          <p>Short, soft cues for what happens.</p>
          <button type="button" className="wallet-pop-close" aria-label="Close sound settings" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="sound-menu-body">
          <label className="snd-line">
            <span className="snd-copy"><strong>All sounds</strong></span>
            <input type="checkbox" role="switch" className="earn-switch" checked={!muted} onChange={(event) => onMutedChange(!event.target.checked)} />
          </label>
          <label className={`snd-line snd-volume${muted ? ' is-off' : ''}`}>
            <span className="snd-copy"><strong>Volume</strong></span>
            <input type="range" min={0} max={100} step={5} value={percent} disabled={muted} aria-valuetext={`${percent}%`}
              onChange={(event) => { const next = Number(event.target.value) / 100; setVolume(next); setSoundVolume(next); }}
              onPointerUp={() => previewSound('success')} onKeyUp={(event) => { if (event.key.startsWith('Arrow')) previewSound('success'); }} />
            <b className="num">{percent}%</b>
          </label>
          {SOUND_GROUPS.map((group) => {
            const expanded = open === group;
            return (
              <section key={group} className={`snd-group${expanded ? ' is-open' : ''}${muted ? ' is-off' : ''}`}>
                <div className="snd-line">
                  <button type="button" className="snd-copy snd-toggle" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : group)}>
                    <strong>{group}<svg className="snd-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></strong>
                    <small>{GROUP_DETAIL[group]}</small>
                  </button>
                  <input type="checkbox" role="switch" className="earn-switch" aria-label={`${group} sounds`} checked={groupOn(group)} disabled={muted}
                    onChange={(event) => toggleGroup(group, event.target.checked)} />
                </div>
                {expanded && (
                  <ul className="snd-items">
                    {groupItems(group).map((item) => (
                      <li key={item.name}>
                        <button type="button" className="snd-play" aria-label={`Play the ${item.label.toLowerCase()} sound`} title="Play" disabled={muted} onClick={() => previewSound(item.name)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
                        </button>
                        <span className="snd-copy"><span>{item.label}</span><small>{item.detail}</small></span>
                        <input type="checkbox" role="switch" className="earn-switch" aria-label={`${item.label} sound`} checked={prefs[item.name] !== false} disabled={muted}
                          onChange={(event) => toggleOne(item.name, event.target.checked)} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          <p className="sound-menu-note">Saved in this browser.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
