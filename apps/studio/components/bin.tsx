"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@wiserfiles/ui/dialog";
import { showToast } from "@wiserfiles/ui/toast";
import type { BinItem, BinKind } from "@/lib/bin";
import styles from "./studio-home.module.css";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** The way back for deleted courses or projects. Not there while the bin is empty. */
export default function Bin({ kind, changed, onRestored }: { kind: BinKind; /** Counts up after something is deleted. */ changed: number; onRestored: (id: string) => void }) {
  const [items, setItems] = useState<BinItem[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/bin?kind=${kind}`, { cache: "no-store" }).catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => null)) as { items?: BinItem[] } | null) : null;
    if (data?.items) setItems(data.items);
  }, [kind]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load, changed]);

  async function act(item: BinItem, action: "restore" | "delete-for-good") {
    setBusy(item.id);
    try {
      const res = await fetch("/api/bin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id: item.id }) });
      const data = (await res.json().catch(() => null)) as { error?: string; id?: string; name?: string } | null;
      if (!res.ok) {
        showToast(data?.error || "That did not work. Try again.", "error");
      } else if (action === "restore") {
        showToast(`"${data?.name ?? item.name}" is back`, "success");
        onRestored(data?.id ?? "");
        if (items.length === 1) setOpen(false);
      }
      await load();
    } catch {
      showToast("That did not work. Check your connection and try again.", "error");
    } finally {
      setBusy("");
      setSure("");
    }
  }

  if (!items.length && !open) return null;
  return (
    <>
      <button type="button" className={styles.binLink} onClick={() => setOpen(true)}>
        Deleted {kind === "course" ? "courses" : "projects"} ({items.length})
      </button>
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); setSure(""); }}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Deleted {kind === "course" ? "courses" : "projects"}</DialogTitle>
            <DialogDescription>
              {kind === "course" ? "A course comes back with its students, marks, notes and work." : "A project comes back with its files, pictures and earlier versions."}
            </DialogDescription>
          </DialogHeader>
          {items.length ? (
            <ul className="divide-y">
              {items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-52">
                    <p className="font-medium [overflow-wrap:anywhere]">{item.detail.code ? `${item.detail.code} ` : ""}{item.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {item.detail.period ? `${item.detail.period}. ` : ""}Deleted {day(item.deletedAt)}, kept until {day(item.goneAt)}.
                    </p>
                  </div>
                  {sure === item.id ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => setSure("")}>Keep it</Button>
                      <Button size="sm" variant="destructive" disabled={Boolean(busy)} onClick={() => void act(item, "delete-for-good")}>
                        {busy === item.id ? "Deleting…" : "Yes, delete for good"}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={Boolean(busy)} onClick={() => void act(item, "restore")}>{busy === item.id ? "Putting back…" : "Put back"}</Button>
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => setSure(item.id)}>Delete for good</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing here.</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
