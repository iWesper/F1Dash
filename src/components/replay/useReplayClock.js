import { useEffect, useMemo, useRef, useState } from "react";
import { createClock, SPEEDS } from "../../replay/clock";

/**
 * One requestAnimationFrame loop per replay: advance the clock, then run
 * every registered frame callback (canvases) with the current time. Frame
 * callbacks decide themselves whether anything needs redrawing.
 * `initialSpeed` seeds the playback speed; anything not in SPEEDS falls back to 8.
 */
export function useReplayClock(model, initialTime, initialSpeed) {
  const clock = useMemo(
    () =>
      createClock({
        start: initialTime ?? model.start,
        end: model.end,
        rewindTo: model.start,
        speed: SPEEDS.includes(initialSpeed) ? initialSpeed : 8,
      }),
    // A new model (another session) gets a new clock; initialTime only seeds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model],
  );
  const frames = useRef(new Set());

  useEffect(() => {
    let raf;
    let last = performance.now();
    const loop = (now) => {
      // Cap the step so a backgrounded tab doesn't jump minutes on return.
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      clock.advance(dt);
      frames.current.forEach((fn) => fn(clock.time, now));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [clock]);

  return useMemo(() => ({ clock, onFrame: (fn) => (frames.current.add(fn), () => frames.current.delete(fn)) }), [clock]);
}

/**
 * Clock state for React: playing and speed immediately, time at most every
 * `intervalMs` while playing (the tower doesn't need 60 fps) and
 * immediately on seeks.
 */
export function useClockState({ clock, onFrame }, intervalMs = 100) {
  const read = () => ({ time: clock.time, playing: clock.playing, speed: clock.speed });
  const [state, setState] = useState(read);
  useEffect(() => {
    let lastPush = 0;
    const push = () => setState(read());
    const offChange = clock.subscribe(push);
    const offFrame = onFrame((time, now) => {
      if (clock.playing && now - lastPush >= intervalMs) {
        lastPush = now;
        setState((s) => (s.time === time ? s : read()));
      }
    });
    push();
    return () => {
      offChange();
      offFrame();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, onFrame, intervalMs]);
  return state;
}
