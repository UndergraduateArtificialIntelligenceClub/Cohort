import type { CSSProperties, ReactNode } from "react";
import { ALL, FRIENDS, courseParts, type Inbox, type SpaceKey } from "../lib/classmatesInbox";
import { IconHeart, IconInbox, IconQr } from "./Icons";

// The spaces down the side of Classmates, like Discord's servers: All, one tile per current course in its calendar
// color, and Friends. Computers: a column on the left. Phones: a row of chips that scrolls sideways, under the
// title. The space's unread count sits on its tile. lib/classmatesInbox.ts decides what's in each.

type Props = {
  inbox: Inbox;
  space: SpaceKey;
  onPick: (space: SpaceKey) => void;
  // A course's calendar color, if it has one
  colorOf: (course: string) => string | undefined;
  onAddFriend: () => void;
  layout: "column" | "row";
};

const unreadLabel = (n: number) => (n ? `, ${n} new` : "");

export default function ClassmatesRail({ inbox, space, onPick, colorOf, onAddFriend, layout }: Props) {
  const tile = (key: SpaceKey, label: string, unread: number, content: ReactNode, color?: string) => {
    const picked = space === key;
    return (
      <li key={key}>
        <button
          type="button"
          className={`rail-tile${picked ? " is-picked" : ""}${unread ? " has-new" : ""}`}
          style={color ? ({ "--c": color } as CSSProperties) : undefined}
          aria-current={picked || undefined}
          aria-label={`${label}${unreadLabel(unread)}`}
          data-tip={label}
          onClick={() => onPick(key)}
        >
          {content}
          {unread > 0 && (
            <span className="rail-badge" aria-hidden="true">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      </li>
    );
  };

  const column = layout === "column";
  return (
    <nav className={`rail is-${layout}`} aria-label="Chat spaces" data-tour="classmates-spaces">
      <ul className="rail-list">
        {tile(
          ALL,
          "All chats",
          inbox.allUnread,
          column ? <IconInbox size={20} /> : <span className="rail-chip-text">All</span>,
        )}
        {column && inbox.courses.length > 0 && <li className="rail-rule" aria-hidden="true" />}
        {inbox.courses.map(({ course, unread }) => {
          const { subject, number } = courseParts(course);
          return tile(
            course,
            course,
            unread,
            column ? (
              <span className="rail-course" aria-hidden="true">
                {subject && <span className="rail-course-subject">{subject}</span>}
                <span className="rail-course-number">{number}</span>
              </span>
            ) : (
              <>
                <span className="dot" aria-hidden="true" />
                <span className="rail-chip-text">{course}</span>
              </>
            ),
            colorOf(course),
          );
        })}
        {column && <li className="rail-rule" aria-hidden="true" />}
        {tile(
          FRIENDS,
          "Friends",
          inbox.friendsUnread,
          column ? <IconHeart size={20} /> : <span className="rail-chip-text">Friends</span>,
        )}
      </ul>
      {column && (
        <button type="button" className="rail-tile rail-add" aria-label="Add a friend" data-tip="Add a friend" data-tour="classmates-friend" onClick={onAddFriend}>
          <IconQr size={20} />
        </button>
      )}
    </nav>
  );
}
