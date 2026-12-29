/// <reference types="next/image-types/global" />
"use client";

import { useEffect, useRef, useState } from "react";
import Image, { type StaticImageData } from "next/image";
import type { CoursePhoto } from "@/lib/subject-photo";
import { roadStops } from "@/lib/course-road";
import styles from "./course-scene.module.css";
// Where each photo came from is in course-photos/CREDITS.md.
import blackboard from "./course-photos/blackboard.webp";
import bookshelves from "./course-photos/bookshelves.webp";
import calculator from "./course-photos/calculator.webp";
import cardCatalogue from "./course-photos/card-catalogue.webp";
import cardDrawer from "./course-photos/card-drawer.webp";
import circuitBoard from "./course-photos/circuit-board.webp";
import codeEditor from "./course-photos/code-editor.webp";
import codeOnMonitor from "./course-photos/code-on-monitor.webp";
import coderAtLaptop from "./course-photos/coder-at-laptop.webp";
import dashboard from "./course-photos/dashboard.webp";
import designerScreen from "./course-photos/designer-screen.webp";
import greenCable from "./course-photos/green-cable.webp";
import laptopAndMug from "./course-photos/laptop-and-mug.webp";
import libraryReadingRoom from "./course-photos/library-reading-room.webp";
import motherboard from "./course-photos/motherboard.webp";
import networkSwitch from "./course-photos/network-switch.webp";
import notebookAndRuler from "./course-photos/notebook-and-ruler.webp";
import oldBooks from "./course-photos/old-books.webp";
import serverAisle from "./course-photos/server-aisle.webp";
import ruler from "./course-photos/ruler.webp";
import webPageCode from "./course-photos/web-page-code.webp";
import writingNotes from "./course-photos/writing-notes.webp";

const PHOTOS: Record<CoursePhoto, StaticImageData> = {
  "code-editor": codeEditor,
  "code-on-monitor": codeOnMonitor,
  "coder-at-laptop": coderAtLaptop,
  motherboard,
  "circuit-board": circuitBoard,
  "laptop-and-mug": laptopAndMug,
  "notebook-and-ruler": notebookAndRuler,
  "card-catalogue": cardCatalogue,
  "card-drawer": cardDrawer,
  "server-aisle": serverAisle,
  "network-switch": networkSwitch,
  "green-cable": greenCable,
  blackboard,
  ruler,
  dashboard,
  calculator,
  "web-page-code": webPageCode,
  "designer-screen": designerScreen,
  "old-books": oldBooks,
  "library-reading-room": libraryReadingRoom,
  bookshelves,
  "writing-notes": writingNotes,
};

/** A course's photo, above a road that is the next five weeks. `ownPhoto`, the
 *  address of a picture chosen for the course, takes the place of the subject's. */
export default function CourseScene({ photo, ownPhoto, dueAt }: { photo: CoursePhoto; ownPhoto?: string | null; dueAt: string[] }) {
  const road = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The clock is only read once the list has loaded in the browser.
  const [now] = useState(() => new Date());
  useEffect(() => {
    if (!road.current) return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(road.current);
    return () => watch.disconnect();
  }, []);
  const stops = width ? roadStops(dueAt, now, width) : [];
  return (
    <div className={styles.scene}>
      {/* Already cropped and compressed, so served as it is. */}
      <div className={styles.photo}><Image src={ownPhoto || PHOTOS[photo]} alt="" fill sizes="(max-width: 860px) 100vw, 900px" unoptimized /></div>
      <div ref={road} className={styles.road}>
        <span aria-hidden="true" className={styles.today}>Today</span>
        {stops.length ? <span className="sr-only">Work due in the next five weeks:</span> : null}
        {stops.map((stop) => (
          <span key={stop.x} className={styles.stop} style={{ left: stop.x }}>
            {Array.from({ length: stop.dots }, (_, i) => <span key={i} className={styles.dot} />)}
            <span className={styles.date}>{stop.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
