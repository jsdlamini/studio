"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Label } from "@wiserfiles/ui/label";

/** What saving will do: use the photo drawn on this canvas, go back to the automatic photo, or nothing. */
export type PhotoChange = HTMLCanvasElement | "remove" | null;

const SHAPE = 3; // three times as wide as it is high
const MAX_WIDTH = 1600;

/** Sends the change. Returns what went wrong, or an empty string. */
export async function savePhoto(courseId: number, change: PhotoChange): Promise<string> {
  if (!change) return "";
  try {
    // Drawing it again also leaves out what a phone hides in a photo, such as where it was taken.
    const body = change === "remove" ? null : await new Promise<Blob | null>((done) => change.toBlob(done, "image/jpeg", 0.86));
    if (change !== "remove" && !body) return "The photo could not be saved. Try another one.";
    const res = await fetch(`/api/courses/photo?courseId=${courseId}`, { method: body ? "POST" : "DELETE", body });
    if (res.ok) return "";
    return (await res.json().catch(() => null))?.error || "The photo could not be saved. Try again.";
  } catch {
    return "The photo could not be saved. Check your connection and try again.";
  }
}

/** Choose a course's photo and which part of it shows. */
export default function CoursePhotoField({ id, current, change, onChange }: { id: string; current?: string | null; change: PhotoChange; onChange: (change: PhotoChange) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const [place, setPlace] = useState(50);
  const [error, setError] = useState("");
  useEffect(() => () => picture?.close(), [picture]);

  useEffect(() => {
    const c = canvas.current;
    if (!picture || !c) return;
    const w = Math.min(picture.width, picture.height * SHAPE);
    const h = w / SHAPE;
    c.width = Math.max(1, Math.round(Math.min(MAX_WIDTH, w)));
    c.height = Math.max(1, Math.round(c.width / SHAPE));
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(picture, ((picture.width - w) * place) / 100, ((picture.height - h) * place) / 100, w, h, 0, 0, c.width, c.height);
  }, [picture, place]);

  async function choose(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      const next = await createImageBitmap(file);
      setPlace(50);
      setPicture(next);
      onChange(canvas.current);
    } catch {
      setError("This photo can't be opened here. Choose a JPG or PNG.");
    }
  }

  const kept = current && change !== "remove" ? current : null;
  const shape = picture ? picture.width / picture.height : SHAPE;
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="space-y-1.5">
      <Label id={`${id}-label`} htmlFor={id}>Course photo (optional)</Label>
      <canvas ref={canvas} role="img" aria-label="The photo as it will be saved" hidden={!picture} className="w-full rounded-md" style={{ aspectRatio: SHAPE }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {!picture && kept ? <img src={kept} alt="The course's photo now" className="w-full rounded-md object-cover" style={{ aspectRatio: SHAPE }} /> : null}
      {picture ? (
        <>
          {/* Nothing to move when the photo already has the right shape. */}
          {Math.abs(shape - SHAPE) > 0.02 ? <label className="flex items-center gap-3 text-sm">
            <span className="shrink-0">{shape < SHAPE ? "Move up or down" : "Move left or right"}</span>
            <input type="range" min={0} max={100} value={place} onChange={(e) => setPlace(Number(e.target.value))} className="min-w-0 flex-1" />
          </label> : null}
          <p className="text-xs text-muted-foreground">Keep the main part in the middle. Wide screens trim the top and bottom.</p>
        </>
      ) : !kept ? <p className="text-xs text-muted-foreground">Without one, the course gets a photo that fits its subject.</p> : null}
      <input ref={input} id={id} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>{picture || kept ? "Change photo" : "Choose photo"}</Button>
        {picture ? <Button type="button" variant="ghost" size="sm" onClick={() => { setPicture(null); onChange(null); }}>{current ? "Undo" : "Remove photo"}</Button>
          : kept ? <Button type="button" variant="ghost" size="sm" onClick={() => onChange("remove")}>Use the automatic photo</Button>
          : current ? <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>Undo</Button> : null}
      </div>
      {error ? <p role="alert" className="text-xs font-semibold text-destructive">{error}</p> : null}
    </div>
  );
}
