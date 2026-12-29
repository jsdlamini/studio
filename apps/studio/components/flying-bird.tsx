"use client";

import { useLayoutEffect, useRef } from "react";
import sitting from "./bee-eater.webp";
import flight from "./bee-eater-flight.webp";
import styles from "./flying-bird.module.css";

// The flight sheet: wings raised to take off or land, then one wingbeat.
const RAISED = 0;
const BEAT = [1, 2, 3, 4];
const FRAMES = 5;
const LIFT_MS = 110;
const LAND_MS = 170;
const FRAME_MS = 50;

type Props = {
  /** Where its feet go, as CSS lengths inside the nearest positioned box. */
  left: string;
  top: string;
  /** Fly in from this far away when it first appears, in bird widths. */
  enter?: [x: number, y: number];
  /** How far the things under it have just moved left, as a share of the box:
   *  the running total. A row that slides along carries the bird with it. */
  slid?: number;
  className?: string;
};

/** A real bird that flaps from its last place to its next one. Its width is
 *  one em of its class. With less movement asked for, it is simply there. */
export default function FlyingBird({ left, top, enter, slid = 0, className }: Props) {
  const spot = useRef<HTMLSpanElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  // Where it is on screen now, relative to the box, even in the middle of a flight.
  const here = useRef<{ x: number; y: number; slid: number; turn: number; box: number } | null>(null);
  const first = useRef(enter);

  useLayoutEffect(() => {
    const at = spot.current;
    const bird = body.current;
    if (!at || !bird) return;
    const em = parseFloat(getComputedStyle(at).fontSize);
    const goal = { x: at.offsetLeft, y: at.offsetTop };
    const box = (at.offsetParent as HTMLElement | null)?.clientWidth ?? 0;
    // A resized window moves its place too: keep its share of the box.
    const was = here.current?.box ? here.current : null;
    const start = was ? { x: (was.x * box) / was.box - (slid - was.slid) * box, y: was.y } : first.current ? { x: goal.x + first.current[0] * em, y: goal.y + first.current[1] * em } : goal;
    const dx = goal.x - start.x;
    const dy = goal.y - start.y;
    const far = Math.hypot(dx, dy);
    const turn = Math.abs(dx) < 1 ? (was?.turn ?? 1) : Math.sign(dx);
    const pose = bird.firstElementChild as HTMLElement;
    const wings = bird.lastElementChild as HTMLElement;
    const rest = () => {
      here.current = { ...goal, slid, turn, box };
      bird.style.transform = `scaleX(${turn})`;
      pose.style.opacity = "1";
      wings.style.opacity = "0";
    };
    if (!box || far < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { rest(); return; }

    const cross = 480 + Math.min(900, (far / em) * 240);
    const arc = em * Math.min(0.62, 0.18 + (far / em) * 0.1);
    let frame = 0;
    let began = 0;
    const show = (n: number) => {
      pose.style.opacity = "0";
      wings.style.opacity = "1";
      wings.style.backgroundPositionX = `${(n / (FRAMES - 1)) * 100}%`;
    };
    const step = (now: number) => {
      began ||= now;
      const t = now - began;
      if (t >= LIFT_MS + cross + LAND_MS) { rest(); return; }
      // Slow away from the wire, quick in the middle, slow on to the next one.
      const u = Math.min(1, Math.max(0, (t - LIFT_MS * 0.5) / (cross + LAND_MS * 0.6)));
      const eased = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
      const x = start.x + dx * eased;
      const up = Math.sin(Math.PI * Math.min(1, u)) * arc;
      const y = start.y + dy * eased - up;
      const beat = Math.floor((t - LIFT_MS) / FRAME_MS);
      const flapping = t > LIFT_MS && t < LIFT_MS + cross;
      show(flapping ? BEAT[beat % BEAT.length] : RAISED);
      // Nose up while it climbs, down as it comes in.
      const tilt = flapping ? -Math.cos(Math.PI * u) * 11 : 0;
      here.current = { x, y, slid, turn, box };
      bird.style.transform = `translate(${x - goal.x}px, ${y - goal.y}px) scaleX(${turn}) rotate(${tilt}deg)`;
      frame = requestAnimationFrame(step);
    };
    bird.style.transform = `translate(${-dx}px, ${-dy}px) scaleX(${turn})`;
    show(RAISED);
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [left, top, slid]);

  return (
    <span ref={spot} aria-hidden="true" className={`${styles.spot} ${className ?? ""}`} style={{ left, top }}>
      <span ref={body} className={styles.body}>
        <span className={styles.sitting} style={{ backgroundImage: `url("${sitting.src}")` }} />
        <span className={styles.flying} style={{ backgroundImage: `url("${flight.src}")` }} />
      </span>
    </span>
  );
}
