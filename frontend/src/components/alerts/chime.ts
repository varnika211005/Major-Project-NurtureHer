/**
 * A short, soft two-note chime made with the Web Audio API (no audio files).
 *
 * Browsers keep audio locked until the user interacts with the page. `unlockChime` is wired to the
 * first click/key press; until then `playChime` returns false and callers show the visual alert only.
 */
type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

function audioCtor(): AudioCtor | null {
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function unlockChime(): void {
  const Ctor = audioCtor();
  if (!Ctor) return;
  try {
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  } catch {
    ctx = null;
  }
}

/** Play the chime; returns false when sound is unavailable or still blocked by the browser. */
export function playChime(): boolean {
  if (!ctx || ctx.state !== "running") return false;
  try {
    const start = ctx.currentTime + 0.02;
    [
      { freq: 880, at: 0 },
      { freq: 660, at: 0.22 },
    ].forEach(({ freq, at }) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + at);
      gain.gain.exponentialRampToValueAtTime(0.08, start + at + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.5);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start + at);
      osc.stop(start + at + 0.55);
    });
    return true;
  } catch {
    return false;
  }
}

/** Fired by Settings when the user changes the alert sound, so the alert centre updates at once. */
export const SOUND_PREF_EVENT = "nurtureher:care-alert-sound";
