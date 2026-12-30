"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import type { ReportComment } from "@/lib/report-store";
import styles from "./report.module.css";

GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

export type Place = Pick<ReportComment, "page" | "x" | "y" | "w" | "h">;
type Size = { width: number; height: number };

/** Smaller than this share of the page is a click, not an area. */
const CLICK = 0.012;

/** A handed-in PDF with its comments on it. With `onPlace`, a click or a drag
 *  over part of a page says where a new comment goes. */
export default function ReportPages({ url, comments, chosen, draft, onChoose, onPlace }: {
  url: string;
  comments: ReportComment[];
  chosen: number | null;
  draft?: Place | null;
  onChoose: (id: number) => void;
  onPlace?: (place: Place) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [error, setError] = useState("");
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    let gone = false;
    const task = getDocument({ url });
    (async () => {
      const doc = await task.promise;
      const all: Size[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 });
        all.push({ width, height });
      }
      if (!gone) { setPdf(doc); setSizes(all); }
    })().catch(() => { if (!gone) setError("This PDF can't be shown here. It may be damaged or have a password. Try downloading it."); });
    return () => { gone = true; void task.destroy(); };
  }, [url]);

  useEffect(() => {
    if (!box.current) return;
    const seen = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    seen.observe(box.current);
    return () => seen.disconnect();
  }, []);

  // Bring the chosen comment into view.
  useEffect(() => {
    if (chosen != null) box.current?.querySelector(`[data-comment="${chosen}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [chosen]);

  const number = new Map(comments.map((c, i) => [c.id, i + 1]));
  return (
    <div className={styles.viewer}>
      <div className={styles.tools}>
        <span>{sizes.length ? `${sizes.length} page${sizes.length === 1 ? "" : "s"}` : ""}</span>
        <button type="button" aria-label="Smaller" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>−</button>
        <span className={styles.zoom}>{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="Larger" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>+</button>
      </div>
      <div ref={box} className={styles.pages} tabIndex={0} aria-label="The report">
        {error ? <p role="alert" className={styles.pageNote}>{error}</p> : !pdf ? <p className={styles.pageNote}>Opening the report…</p> : null}
        {pdf && width ? sizes.map((size, i) => (
          <Page key={i} pdf={pdf} page={i + 1} size={size} width={Math.min(width, 980) * zoom} onPlace={onPlace}>
            {comments.filter((c) => c.page === i + 1).map((c) => (
              <button key={c.id} type="button" data-comment={c.id} data-on={c.id === chosen || undefined} className={styles.mark} style={area(c)} aria-label={`Comment ${number.get(c.id)}: ${c.body}`} onClick={() => onChoose(c.id)}>
                <span>{number.get(c.id)}</span>
              </button>
            ))}
            {draft?.page === i + 1 ? <div className={`${styles.mark} ${styles.draft}`} style={area(draft)} /> : null}
          </Page>
        )) : null}
      </div>
    </div>
  );
}

const area = (p: Place) => ({ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` });

function Page({ pdf, page, size, width, onPlace, children }: { pdf: PDFDocumentProxy; page: number; size: Size; width: number; onPlace?: (p: Place) => void; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [near, setNear] = useState(false);
  const [drag, setDrag] = useState<Place | null>(null);

  // Drawn when it comes near the screen, so a long thesis opens at once.
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "900px 0px" });
    if (root.current) seen.observe(root.current);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let stop: (() => void) | undefined;
    let gone = false;
    const wait = setTimeout(async () => {
      try {
        const p = await pdf.getPage(page);
        const viewport = p.getViewport({ scale: (width / size.width) * Math.min(2, window.devicePixelRatio || 1) });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const drawing = p.render({ canvas, viewport });
        stop = () => drawing.cancel();
        await drawing.promise;
        // The earlier picture stays until this one is ready.
        if (!gone) holder.current?.replaceChildren(canvas);
      } catch { /* cancelled, or the file was closed */ }
    }, 60);
    return () => { gone = true; clearTimeout(wait); stop?.(); };
  }, [near, pdf, page, size.width, width]);

  const at = (e: { clientX: number; clientY: number }) => {
    const r = root.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const between = (a: { x: number; y: number }, b: { x: number; y: number }): Place => ({ page, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const onMark = (e: { target: EventTarget }) => (e.target as Element).closest("[data-comment]");

  // A finger scrolls, so on a touch screen a tap places the comment.
  const down = (e: ReactPointerEvent) => {
    if (!onPlace || e.button !== 0 || e.pointerType === "touch" || onMark(e)) return;
    from.current = at(e);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => { if (from.current) setDrag(between(from.current, at(e))); };
  const up = (e: ReactPointerEvent) => {
    if (!from.current) return;
    const p = between(from.current, at(e));
    from.current = null;
    setDrag(null);
    onPlace?.(p.w < CLICK && p.h < CLICK ? { ...p, w: 0, h: 0 } : p);
  };
  return (
    <div
      ref={root}
      className={styles.page}
      data-place={onPlace ? true : undefined}
      style={{ width, height: (width * size.height) / size.width }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => { from.current = null; setDrag(null); }}
      onClick={(e) => { if (onPlace && (e.nativeEvent as PointerEvent).pointerType === "touch" && !onMark(e)) onPlace({ page, ...at(e), w: 0, h: 0 }); }}
    >
      <div ref={holder} />
      {children}
      {drag ? <div className={`${styles.mark} ${styles.draft}`} style={area(drag)} /> : null}
    </div>
  );
}
