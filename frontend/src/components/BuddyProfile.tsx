import { useEffect, useState, type CSSProperties } from "react";
import type { AvatarLook } from "../lib/avatar";
import { loadCourseColors, PALETTE, type ColorChoices } from "../lib/courseColors";
import { loadBuddyBio } from "../lib/profile";
import { loadMutualCourses } from "../lib/studyBuddy";
import type { Flair } from "../lib/shop";
import Avatar from "./Avatar";
import { FlairName, Framed, PinnedBadges } from "./Flair";
import Sheet from "./Sheet";

type Props = {
  matchId?: number;
  name: string;
  // Their picture, if they've picked one (lib/avatar.ts)
  look: AvatarLook | undefined;
  // null for a friend (lib/friends.ts)
  course: string | null;
  // Their looks from the shop: frame, name color and font, title and pinned badges (lib/shop.ts)
  flair?: Flair;
  onClose: () => void;
  onBlock?: () => void;
  onReport?: () => void;
};

// A study buddy's profile, opened by clicking their avatar or the chat's header: their picture, first name,
// the course you matched in, their bio and the classes you share. Only ever the first name (#67); the bio and
// shared classes are only readable while the match is active (study_buddy_bio in 20261201120000_profiles_bio.sql,
// mutual_courses in 20261205130000_mutual_courses.sql).
function BuddyProfile({ matchId, name, look, course, flair, onClose, onBlock, onReport }: Props) {
  // undefined while loading, null if the chat has ended, "" if they haven't written a bio
  const [bio, setBio] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  // Classes we both have this term, in my own course colors. Empty until loaded, and stays empty if it fails:
  // it's extra, so the popup just leaves the section out.
  const [shared, setShared] = useState<string[]>([]);
  const [colors, setColors] = useState<ColorChoices>({});

  useEffect(() => {
    if (matchId === undefined) return;
    let active = true;
    loadBuddyBio(matchId)
      .then((value) => { if (active) setBio(value); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Couldn't load their profile."); });
    loadMutualCourses(matchId)
      // The course you matched in first, since that's how you know them, then the rest in order
      .then((courses) => {
        if (active) setShared((courses ?? []).sort((a, b) => Number(b === course) - Number(a === course)));
      })
      .catch(console.error);
    loadCourseColors()
      .then((value) => { if (active) setColors(value); })
      .catch(console.error);
    return () => { active = false; };
  }, [matchId, course]);

  return (
    <Sheet title={`${name}'s profile`} showTitle={false} onClose={onClose}>
      <div className="looks-live flex flex-col items-center gap-2 pt-2 text-center">
        <Framed frame={flair?.frame}>
          <Avatar name={name} look={look} size="xl" />
        </Framed>
        <div>
          <p className="modal-title">
            <FlairName name={name} flair={flair} withTitle />
          </p>
          {flair && flair.badges.length > 0 && (
            <div className="my-2 flex justify-center">
              <PinnedBadges badges={flair.badges} size={30} number={flair.founder_number} />
            </div>
          )}
          <p className="muted text-sm">
            {matchId === undefined
              ? `In your group chat for ${course}`
              : course === null ? "Your friend on Cohort" : `Your study buddy in ${course}`}
          </p>
        </div>
      </div>

      {matchId !== undefined && <div className="mt-4 border-t border-border pt-4">
        <h3 className="field-label mb-1">About</h3>
        {error ? (
          <p className="error-text">{error}</p>
        ) : bio === undefined ? (
          <p className="muted">Loading…</p>
        ) : bio === null ? (
          <p className="muted">This chat has ended.</p>
        ) : bio ? (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{bio}</p>
        ) : (
          <p className="muted">{name} hasn't written anything about themselves yet.</p>
        )}
      </div>}

      {shared.length > 0 && (
        <div className="mt-4 border-t border-border pt-4">
          <h3 className="field-label mb-2">
            {shared.length === 1 ? "1 class together" : `${shared.length} classes together`}
          </h3>
          <ul className="chips" aria-label="Classes you share">
            {shared.map((c) => (
              <li
                key={c}
                className="chip chip-course"
                style={{ "--c": PALETTE[colors[c]]?.hex } as CSSProperties}
              >
                <i className="dot" />
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {onBlock && <button type="button" className="btn btn-quiet btn-sm btn-danger-text" onClick={onBlock}>
          Block
        </button>}
        {onReport && <button type="button" className="btn btn-quiet btn-sm btn-danger-text" onClick={onReport}>
          Report
        </button>}
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
    </Sheet>
  );
}

export default BuddyProfile;
