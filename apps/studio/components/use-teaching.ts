"use client";

import { useCallback, useEffect, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import type { Notice, Question, Session } from "@/lib/course-teaching";

export type Teaching = {
  data: { sessions: Session[]; notices: Notice[]; questions: Question[]; noticeEmails: { ready: boolean; on: boolean } | null } | null;
  busy: boolean;
  reload: () => Promise<void>;
  post: (body: Record<string, unknown>, done?: string) => Promise<Record<string, unknown> | null>;
};

/** The online classes, notices and questions of a course, kept up to date. */
export function useTeaching(courseId: number): Teaching {
  const [data, setData] = useState<Teaching["data"]>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/courses/teaching?courseId=${courseId}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (json) setData(json);
  }, [courseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 20_000);
    return () => clearInterval(timer);
  }, [load]);

  const post = useCallback<Teaching["post"]>(async (body, done) => {
    setBusy(true);
    try {
      const res = await fetch("/api/courses/teaching", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        showToast(json?.error || "That didn't work. Try again.", "error");
        return null;
      }
      if (done) showToast(done, "success");
      await load();
      return json;
    } catch {
      showToast("That didn't work. Check your connection and try again.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  }, [courseId, load]);

  return { data, busy, post, reload: load };
}
