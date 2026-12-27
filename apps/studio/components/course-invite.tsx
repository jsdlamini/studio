"use client";

// Everything a lecturer needs to get students into a course: a QR code to show
// in class, a short code to say out loud, a link to send, and who may use them.
import { useState } from "react";
import dynamic from "next/dynamic";
import { CopyIcon, MaximizeIcon, MessageCircleIcon } from "lucide-react";
import { Button } from "@wiserfiles/ui/button";
import { showToast } from "@wiserfiles/ui/toast";
import type { JoinPolicy } from "@/lib/class-list";

const QRCodeSVG = dynamic(() => import("qrcode.react").then((m) => m.QRCodeSVG), { ssr: false });

const siteOrigin = () =>
  (process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/$/, "");

export const JOIN_POLICIES: [JoinPolicy, string, string][] = [
  ["open", "Anyone with the link", "Students are in as soon as they join."],
  ["approve", "I approve students first", "Students ask to join. You accept them one by one or all together."],
  ["list", "Only my class list", "Students must be on the list you add."],
];

export default function CourseInvite({
  course,
  joinCode,
  policy,
  onJoinCode,
  onPolicy,
}: {
  course: { id: number; code: string; title: string };
  joinCode: string | null;
  policy: JoinPolicy;
  onJoinCode: (code: string | null) => void;
  onPolicy: (policy: JoinPolicy) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [projecting, setProjecting] = useState(false);
  const url = joinCode ? `${siteOrigin()}/join?code=${encodeURIComponent(joinCode)}` : "";
  const spaced = joinCode ? (joinCode.match(/.{1,3}/g) ?? []).join(" ") : "";

  async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId: course.id, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok) return json ?? {};
      showToast(json?.error || "That didn't work. Try again.", "error");
    } catch {
      showToast("That didn't work. Check your connection and try again.", "error");
    } finally {
      setBusy(false);
    }
    return null;
  }

  async function newLink() {
    if (joinCode && !window.confirm("Make a new link? The old link and QR code stop working. Students already in the course stay.")) return;
    const result = await post("/api/courses", { action: "regenerate-join-code" });
    if (result) onJoinCode((result.joinCode as string) ?? null);
  }

  async function turnOff() {
    if (!window.confirm("Turn off joining? Nobody new can join until you turn it on again.")) return;
    if (await post("/api/courses", { action: "revoke-join" })) onJoinCode(null);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copied", "success");
    } catch {
      showToast("Could not copy. Select the link and copy it yourself.", "error");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {joinCode ? (
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={() => setProjecting(true)}
            aria-label="Show the QR code full screen"
            className="self-center rounded-xl border border-input bg-white p-3"
          >
            <QRCodeSVG value={url} size={148} bgColor="#ffffff" fgColor="#10201a" title={`Join ${course.code}`} />
          </button>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div>
              <p className="font-mono text-3xl font-semibold tracking-wide">{spaced}</p>
              <p className="mt-1 text-sm break-all text-muted-foreground">{url}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setProjecting(true)}>
                <MaximizeIcon aria-hidden="true" />
                Show on the projector
              </Button>
              <Button size="sm" variant="outline" onClick={() => void copy()}>
                <CopyIcon aria-hidden="true" />
                Copy link
              </Button>
              <a
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-input px-2.5 text-[0.8rem] font-medium hover:bg-muted"
                href={`https://wa.me/?text=${encodeURIComponent(`Join ${course.code} ${course.title}: ${url}`)}`}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircleIcon className="size-3.5" aria-hidden="true" />
                Send on WhatsApp
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">Joining is turned off.</p>
          <Button size="sm" onClick={() => void newLink()} disabled={busy}>Turn it on</Button>
        </div>
      )}

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1.5 text-sm font-semibold">Who can join</legend>
        {JOIN_POLICIES.map(([value, label, help]) => (
          <label key={value} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1 py-1.5 text-sm">
            <input
              type="radio"
              name={`join-policy-${course.id}`}
              className="mt-1"
              checked={policy === value}
              disabled={busy}
              onChange={() => {
                void post("/api/courses/members", { action: "set-policy", policy: value }).then((ok) => {
                  if (!ok) return;
                  onPolicy(value);
                  const letIn = Number(ok.accepted) || 0;
                  if (letIn) showToast(`${letIn} waiting student${letIn === 1 ? " is" : "s are"} in the course now`, "success");
                });
              }}
            />
            <span>
              {label}
              <span className="block text-xs text-muted-foreground">{help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {joinCode ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => void newLink()} disabled={busy}>Make a new link</Button>
          <Button size="sm" variant="ghost" onClick={() => void turnOff()} disabled={busy}>Turn off joining</Button>
        </div>
      ) : null}

      {projecting && joinCode ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Join ${course.code}`}
          className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-[3vh] bg-white p-6 text-center text-[#10201a]"
          onKeyDown={(e) => { if (e.key === "Escape") setProjecting(false); }}
        >
          <p className="text-[clamp(1.4rem,4vh,3rem)] font-semibold">{course.code} {course.title}</p>
          <div className="w-[min(56vh,80vw)] [&>svg]:h-auto [&>svg]:w-full">
            <QRCodeSVG value={url} size={640} bgColor="#ffffff" fgColor="#10201a" title={`Join ${course.code}`} />
          </div>
          <p className="text-[clamp(1rem,2.6vh,1.8rem)]">Scan with your phone, or go to {siteOrigin().replace(/^https?:\/\//, "")}/join and enter</p>
          <p className="font-mono text-[clamp(2.2rem,9vh,6rem)] leading-none font-bold tracking-wider">{spaced}</p>
          <button type="button" autoFocus onClick={() => setProjecting(false)} className="absolute top-4 right-4 rounded-lg border border-[#c9d5cf] px-4 py-2 text-base">
            Close
          </button>
        </div>
      ) : null}
    </div>
  );
}
