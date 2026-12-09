import { groupMark, isEmojiMark } from "../lib/classmatesInbox";
import { IconUsers } from "./Icons";

// A group chat's picture: a rounded square in its course's color (--c, set by the row or header around it) with the
// group's own mark, an emoji from its name or its initials (groupMark in lib/classmatesInbox.ts). Square, so a
// group never reads as a person, whose pictures are round. Purely visual: the name is always written beside it.
export default function GroupTile({
  name,
  course,
  size = "md",
}: {
  name: string;
  course: string | null;
  size?: "md" | "xl";
}) {
  const mark = groupMark(name, course);
  const emoji = mark !== null && isEmojiMark(mark);
  return (
    <span className={`group-tile is-${size}${emoji ? " is-emoji" : ""}`} aria-hidden="true">
      {mark ?? <IconUsers size={size === "xl" ? 30 : 18} />}
    </span>
  );
}
