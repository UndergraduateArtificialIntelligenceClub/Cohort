import { useEffect, useState } from "react";
import { setAppBadge } from "./notifications";
import { subscribeStudyInbox, unreadCount } from "./studyBuddy";
import { supabaseConfigured } from "./supabase";

// Unread study buddy chats (#67): active chats with a new match or a message you haven't opened yet.
// App.tsx calls this once and hands the number to both navs (top tabs on desktop, bottom tabs on phones).
// The installed app's icon shows the same number (lib/notifications.ts); pushes update it while Cohort is closed.
// userId is who's logged in (undefined when nobody is): the count is fetched again when that changes, so it
// isn't stuck at 0 after logging in, and the next person on this browser never sees the last one's number.
export function useUnreadCount(userId: string | undefined): number {
  const [result, setResult] = useState<{ userId: string; count: number }>();
  const count = result?.userId === userId ? result?.count ?? 0 : 0;

  useEffect(() => {
    if (!supabaseConfigured || !userId) return;
    let active = true;
    let latestRequest = 0;
    const update = () => {
      const request = ++latestRequest;
      unreadCount()
        .then((count) => {
          if (active && request === latestRequest) setResult({ userId, count });
        })
        .catch(console.error);
    };
    update();
    const unsubscribe = subscribeStudyInbox("study-buddy-badge", userId, update);
    // In case a live update was missed while the tab was in the background
    window.addEventListener("focus", update);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("focus", update);
    };
  }, [userId]);

  useEffect(() => {
    setAppBadge(count);
  }, [count]);

  return count;
}
