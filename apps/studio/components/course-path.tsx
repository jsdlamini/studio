"use client";

import { useEffect, useState } from "react";
import { Bird, Pin, type Picture } from "@/components/drawings";
import type { CourseLook } from "@/lib/course-look";
import styles from "./course-page.module.css";

export type PathStop = [id: string, label: string, picture: Picture];

/** Up and down the five shades, so neighbours always match. */
const shade = (i: number) => [0, 1, 2, 3, 4, 3, 2, 1][i % 8];
const x = (i: number) => (i % 2 ? 66 : 32);

/** The parts of a course as stops on a path. The bird sits on the one you are reading. */
export default function CoursePath({ stops, look }: { stops: PathStop[]; look: CourseLook }) {
  const [here, setHere] = useState(0);
  const ids = stops.map((s) => s[0]).join(" ");
  useEffect(() => {
    const names = ids.split(" ");
    const find = () => {
      // The last part whose top has passed the upper third of the screen. Parts
      // are measured, because their order on the page differs from the path's.
      const line = window.innerHeight / 3;
      let best = -1;
      let bestTop = -Infinity;
      names.forEach((id, i) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= line && top > bestTop) { best = i; bestTop = top; }
      });
      setHere(best < 0 ? 0 : best);
    };
    find();
    window.addEventListener("scroll", find, { passive: true });
    window.addEventListener("resize", find);
    return () => { window.removeEventListener("scroll", find); window.removeEventListener("resize", find); };
  }, [ids]);

  return (
    <nav className={styles.path} aria-label="On this page">
      <ol>
        {stops.map(([id, label, picture], i) => (
          <li key={id}>
            {i < stops.length - 1 ? (
              <svg aria-hidden="true" className={styles.road} width="104" height="72" viewBox="0 0 104 72"><path d={`M${x(i)} 0C${x(i)} 36 ${x(i + 1)} 36 ${x(i + 1)} 72`} fill="none" stroke={look.shades[shade(i)]} strokeWidth="9" /></svg>
            ) : null}
            <a href={`#${id}`} className={styles.stop} aria-current={i === here ? "true" : undefined}>
              <span style={{ paddingLeft: x(i) - 21 }}><Pin picture={picture} size={42} color={look.shades[shade(i)]} deep={look.deep} /></span>
              <span className={i === here ? styles.here : undefined}>{label}</span>
            </a>
          </li>
        ))}
      </ol>
      <svg aria-hidden="true" key={here} viewBox="-40 -54 80 56" className={styles.bird} style={{ left: x(here) - 32, top: 34 + here * 72 + 36 - 21 - 43 }}><Bird awake /></svg>
    </nav>
  );
}
