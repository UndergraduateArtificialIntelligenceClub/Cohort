// Grey shapes in the layout of what's loading, instead of a "Loading" line: the page keeps its shape, so nothing
// jumps when the real content arrives. Screen readers hear `label` once (role="status"); the shapes are hidden from
// them. The pulse stops under Reduce motion (.skel in index.css). With the tabs' data cached (lib/cache.ts), these
// mostly show on the first visit after opening Cohort.

type Props = { label: string };

// A sidebar or list of deadlines: a heading, then rows of a dot and two lines
export function SkeletonDeadlines({ label, rows = 5 }: Props & { rows?: number }) {
  return (
    <div className="skel-wrap" role="status">
      <span className="sr-only">{label}</span>
      <span className="skel skel-heading" aria-hidden="true" />
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="skel-row" aria-hidden="true">
          <span className="skel skel-dot" />
          <span className="skel-lines">
            <span className="skel skel-line" style={{ width: `${70 - ((i * 13) % 30)}%` }} />
            <span className="skel skel-line is-short" />
          </span>
        </span>
      ))}
    </div>
  );
}

// The Classmates inbox: a course heading, then chats as a picture and two lines
export function SkeletonChats({ label, rows = 3 }: Props & { rows?: number }) {
  return (
    <div className="skel-wrap" role="status">
      <span className="sr-only">{label}</span>
      <span className="skel skel-heading" aria-hidden="true" />
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="skel-row" aria-hidden="true">
          <span className="skel skel-avatar" />
          <span className="skel-lines">
            <span className="skel skel-line" style={{ width: `${55 + ((i * 17) % 30)}%` }} />
            <span className="skel skel-line is-short" />
          </span>
        </span>
      ))}
    </div>
  );
}

// A chat's messages: bubbles on both sides
export function SkeletonMessages({ label }: Props) {
  const bubbles = [
    { mine: false, width: 46 },
    { mine: false, width: 30 },
    { mine: true, width: 52 },
    { mine: false, width: 38 },
    { mine: true, width: 28 },
  ];
  return (
    <div className="skel-messages" role="status">
      <span className="sr-only">{label}</span>
      {bubbles.map((b, i) => (
        <span
          key={i}
          className={`skel skel-bubble${b.mine ? " is-mine" : ""}`}
          style={{ width: `${b.width}%` }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

// A page whose code is still downloading: a title, a line under it and a panel
export function SkeletonPage({ label }: Props) {
  return (
    <main className="page" role="status">
      <span className="sr-only">{label}</span>
      <span className="skel skel-title" aria-hidden="true" />
      <span className="skel skel-line is-sub" aria-hidden="true" />
      <span className="skel skel-panel" aria-hidden="true" />
    </main>
  );
}
