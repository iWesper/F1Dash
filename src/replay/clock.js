// Playback clock for the replay. Time is in seconds on the session clock
// (0 = the manifest's t0). The clock holds the authoritative time so the
// canvas can read it every frame without React re-rendering; React
// subscribes at a lower rate for the tower and the timeline.

export const SPEEDS = [1, 2, 4, 8, 16, 32];

/**
 * @param start     initial time
 * @param end       last second of the session
 * @param rewindTo  where play() restarts once the end is reached (lights out)
 */
export function createClock({ start = 0, end, speed = 8, rewindTo = 0 }) {
  let time = Math.min(end, Math.max(0, start));
  let playing = false;
  let rate = speed;
  let version = 0;
  const listeners = new Set();
  const emit = () => {
    version++;
    listeners.forEach((fn) => fn());
  };

  return {
    get time() {
      return time;
    },
    get playing() {
      return playing;
    },
    get speed() {
      return rate;
    },
    /** Bumps on every change, including frame advances, so readers can skip redundant redraws. */
    get version() {
      return version;
    },
    end,
    /** Move time forward by `dt` real seconds at the current speed. Returns true while still playing. */
    advance(dt) {
      if (!playing) return false;
      time = Math.min(end, time + dt * rate);
      version++;
      if (time >= end) {
        playing = false;
        emit();
        return false;
      }
      return true;
    },
    play() {
      if (time >= end) time = rewindTo;
      playing = true;
      emit();
    },
    pause() {
      playing = false;
      emit();
    },
    toggle() {
      if (playing) this.pause();
      else this.play();
    },
    seek(t) {
      time = Math.min(end, Math.max(0, t));
      emit();
    },
    setSpeed(s) {
      rate = s;
      emit();
    },
    /** Notified on play/pause/seek/speed changes (not on every frame). */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
