"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@wiserfiles/ui/dialog";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";

type Level = "read" | "write" | "admin";
type Sharing = {
  invites: { id: number; shared_with_email: string; access_level: Level; joined: boolean }[];
  members: { userId: string; access: Level | "owner"; you: boolean; name: string; email: string }[];
  links: number;
  canManage: boolean;
};
type Props = {
  projectId: string;
  projectName: string;
  /** The project as it is on the screen. */
  snapshot: () => object;
  onShared: () => void;
  onInvited: (access: Level) => void;
  onClose: () => void;
};

const CAN = { read: "Can comment", write: "Can edit", admin: "Can edit and invite", owner: "Owner" };

/** Who is on a project, and how they got in. */
export default function SharingDialog({ projectId, projectName, snapshot, onShared, onInvited, onClose }: Props) {
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [problem, setProblem] = useState("");
  const [email, setEmail] = useState("");
  const [access, setAccess] = useState<Level>("write");
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/project-invites?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setSharing(data);
      else setProblem(data.error || "The list could not be loaded.");
    } catch {
      setProblem("The list could not be loaded. Check your connection.");
    }
  }, [projectId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function makeLink(level: Level): Promise<string> {
    const res = await fetch("/api/share-project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectData: snapshot(), accessLevel: level }) });
    const data = (await res.json().catch(() => null)) as { shareId?: string; error?: string } | null;
    if (!res.ok || !data?.shareId) throw new Error(data?.error || "The project could not be shared. Try again.");
    onShared();
    return data.shareId;
  }

  async function run(name: string, work: () => Promise<void>) {
    setBusy(name);
    setProblem("");
    try {
      await work();
      await load();
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : "That did not work. Try again.");
    } finally {
      setBusy("");
      setSure("");
    }
  }

  const copyLink = () => run("link", async () => {
    const id = await makeLink("read");
    await navigator.clipboard.writeText(`${window.location.origin}/research-studio?share=${id}`);
    showToast("Share link copied", "success");
  });

  const invite = () => run("invite", async () => {
    const to = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(to)) throw new Error("Enter an email address.");
    const shareId = await makeLink(access);
    const res = await fetch("/api/project-invites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, projectName, email: to, accessLevel: access, shareId }) });
    const data = (await res.json().catch(() => null)) as { emailSent?: boolean; error?: string } | null;
    if (!res.ok) throw new Error(data?.error || "The invitation could not be sent.");
    setEmail("");
    onInvited(access);
    if (data?.emailSent) showToast(`Invitation sent to ${to}`, "success");
    else setProblem(`${to} is invited, but the email could not be sent. Remove the invitation and try again later.`);
  });

  const take = (name: string, query: string, done: (removed: number) => string) => run(name, async () => {
    const res = await fetch(`/api/project-invites?projectId=${encodeURIComponent(projectId)}&${query}`, { method: "DELETE" });
    const data = (await res.json().catch(() => null)) as { removed?: number; error?: string } | null;
    if (!res.ok) throw new Error(data?.error || "That did not work. Try again.");
    showToast(done(data?.removed ?? 0), "success");
  });

  const waiting = sharing?.invites.filter((i) => !i.joined && !sharing.members.some((m) => m.email.toLowerCase() === i.shared_with_email)) ?? [];
  const others = sharing?.members.filter((m) => m.access !== "owner" || sharing.members.length > 1) ?? [];
  const mayInvite = sharing?.canManage ?? true;

  const remove = (key: string, label: string, onYes: () => void) =>
    sure === key ? (
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => setSure("")}>Cancel</Button>
        <Button variant="destructive" size="sm" disabled={Boolean(busy)} onClick={onYes}>{busy === key ? "Removing…" : "Yes, remove"}</Button>
      </div>
    ) : (
      <Button variant="outline" size="sm" disabled={Boolean(busy)} aria-label={label} onClick={() => setSure(key)}>Remove</Button>
    );

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Collaborate</DialogTitle>
          <DialogDescription>Share this project or invite people by email. Files you add later reach them too.</DialogDescription>
        </DialogHeader>

        {problem ? <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">{problem}</p> : null}

        {mayInvite ? (
          <div className="grid gap-2 rounded-lg border p-3">
            <Label htmlFor="invite-email">Invite by email</Label>
            <Input id="invite-email" type="email" placeholder="colleague@university.edu" value={email} onChange={(e) => setEmail(e.target.value)} />
            <select
              value={access}
              onChange={(e) => setAccess(e.target.value as Level)}
              aria-label="Access level"
              className="rounded-lg border border-[var(--border,#cbd5e1)] bg-transparent px-3 py-2 text-sm"
            >
              <option value="read">Can view, comment and suggest changes</option>
              <option value="write">Can edit files</option>
              <option value="admin">Can edit, invite and remove people</option>
            </select>
            <Button onClick={() => void invite()} disabled={Boolean(busy)}>{busy === "invite" ? "Sending…" : "Send invite"}</Button>
          </div>
        ) : null}

        <div className="grid gap-2 rounded-lg border p-3">
          <Label>Share link</Label>
          <p className="text-xs text-muted-foreground">Anyone with the link can view and copy this project. Once signed in, they can also comment on it.</p>
          <Button variant="secondary" onClick={() => void copyLink()} disabled={Boolean(busy)}>{busy === "link" ? "Copying…" : "Copy share link"}</Button>
          {sharing?.canManage && sharing.links ? (
            <Button variant="outline" disabled={Boolean(busy)} onClick={() => void take("links", "links=1", () => "Share links turned off")}>
              {busy === "links" ? "Turning off…" : `Turn off ${sharing.links === 1 ? "the link" : `all ${sharing.links} links`}`}
            </Button>
          ) : null}
        </div>

        <div className="grid gap-2 rounded-lg border p-3">
          <Label>People</Label>
          {!sharing ? (
            <p className="text-xs text-muted-foreground">{problem ? "Not loaded." : "Loading…"}</p>
          ) : !others.length && !waiting.length ? (
            <p className="text-xs text-muted-foreground">Only you, so far.</p>
          ) : (
            <ul className="divide-y">
              {others.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{m.name || m.email || "Someone without a name"}{m.you ? " (you)" : ""}</p>
                    <p className="truncate text-xs text-muted-foreground">{CAN[m.access]}{m.name && m.email ? `, ${m.email}` : ""}</p>
                  </div>
                  {sharing.canManage && !m.you && m.access !== "owner"
                    ? remove(m.userId, `Remove ${m.name || m.email}`, () => void take(m.userId, `userId=${encodeURIComponent(m.userId)}`, () => `${m.name || m.email || "They"} can no longer open this project`))
                    : null}
                </li>
              ))}
              {waiting.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{i.shared_with_email}</p>
                    <p className="text-xs text-muted-foreground">Invited: {CAN[i.access_level].toLowerCase()}. Not opened yet.</p>
                  </div>
                  {sharing.canManage
                    ? remove(`i${i.id}`, `Remove ${i.shared_with_email}`, () => void take(`i${i.id}`, `id=${i.id}`, () => `The invitation to ${i.shared_with_email} no longer works`))
                    : null}
                </li>
              ))}
            </ul>
          )}
          {others.length > 1 ? <p className="text-xs text-muted-foreground">Someone you remove keeps the copy they had, but gets no more changes.</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
