/**
 * Care-team alarm made with the Web Audio API (no audio files): a short, clearly urgent two-tone
 * beeper (~2.4 s), repeated every ALARM_REPEAT_MS until stopped, for at most ALARM_MAX_MS.
 * Calling `startAlarm` again (a new alert) restarts the cycle.
 *
 * Browsers keep audio locked until the user interacts with the page. `unlockChime` is wired to the
 * first click/key press; until then bursts are skipped (the visual pop-up still shows) and later
 * repeats play once audio is unlocked.
 */
type AudioCtor = typeof AudioContext;

export const ALARM_REPEAT_MS = 10_000;
export const ALARM_MAX_MS = 60_000;
const TONES = [988, 740]; // alternating high/low, like a small emergency beeper
const BEEP_S = 0.2;
const GAP_S = 0.1;
const BEEPS = 8; // 8 × 0.3 s ≈ 2.4 s

let ctx: AudioContext | null = null;
let timer: number | null = null;
let startedAt = 0;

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

/** After signing in, the login click already allows audio, so the first alert can sound without another click. */
export function unlockChimeIfAllowed(): void {
  if (navigator.userActivation?.hasBeenActive) unlockChime();
}

/** One alarm burst; returns false when sound is unavailable or still blocked by the browser. */
export function playAlarmBurst(): boolean {
  if (!ctx || ctx.state !== "running") return false;
  try {
    const start = ctx.currentTime + 0.02;
    for (let i = 0; i < BEEPS; i += 1) {
      const at = start + i * (BEEP_S + GAP_S);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = TONES[i % TONES.length];
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.01);
      gain.gain.setValueAtTime(0.12, at + BEEP_S - 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + BEEP_S);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + BEEP_S + 0.01);
    }
    return true;
  } catch {
    return false;
  }
}

/** Start (or restart) the repeating alarm. */
export function startAlarm(): void {
  stopAlarm();
  startedAt = Date.now();
  playAlarmBurst();
  timer = window.setInterval(() => {
    if (Date.now() - startedAt >= ALARM_MAX_MS) {
      stopAlarm();
      return;
    }
    playAlarmBurst();
  }, ALARM_REPEAT_MS);
}

export function stopAlarm(): void {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
}

export function isAlarmActive(): boolean {
  return timer !== null;
}

/** Fired by Settings when the user changes the alert sound, so the alert centre updates at once. */
export const SOUND_PREF_EVENT = "nurtureher:care-alert-sound";
