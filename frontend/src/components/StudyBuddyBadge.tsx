// A small red dot on the study buddy icon in the nav when there are unread chats: issue #67.
// It's a dot, not a number, so it says "something new" without pulling the eye from the page; the count is in the
// link's label for screen readers (App.tsx). The number comes from lib/useUnreadCount.ts, so you notice new chats
// while on other pages.
function StudyBuddyBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return <span className="count-badge" aria-hidden="true" />;
}

export default StudyBuddyBadge;
