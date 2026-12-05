import { useEffect, useState } from "react";
import type { AvatarLook } from "../lib/avatar";
import { loadCourseColors, PALETTE, type ColorChoices } from "../lib/courseColors";
import { loadBuddyBio } from "../lib/profile";
import { loadMutualCourses } from "../lib/studyBuddy";
import { Avatar, Button, Dot, FieldError, FieldLabel, Sheet } from "./ui";

type Props = {
  matchId?: number;
  name: string;
  // Their user id, so their avatar is the same color as in the chat (components/ui/Avatar.tsx)
  seed?: string;
  // Their picture, if they've picked one (lib/avatar.ts)
  look: AvatarLook | undefined;
  course: string;
  onClose: () => void;
  onBlock?: () => void;
  onReport?: () => void;
};

// A study buddy's profile, opened by clicking their avatar or the chat's header: their picture, first name,
// the course you matched in, their bio and the classes you share. Only ever the first name (#67); the bio and
// shared classes are only readable while the match is active (study_buddy_bio in 20261201120000_profiles_bio.sql,
// mutual_courses in 20261205130000_mutual_courses.sql). A study group member you aren't matched with (no matchId)
// shows just their name and the group's course.
function BuddyProfile({ matchId, name, seed, look, course, onClose, onBlock, onReport }: Props) {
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
      <div className="buddy-card">
        <Avatar name={name} seed={seed} look={look} size="xl" />
        <div>
          <p className="modal-title">{name}</p>
          <p className="muted text-sm">{matchId === undefined ? `In your study group for ${course}` : `Your study buddy in ${course}`}</p>
        </div>
      </div>

      {matchId !== undefined && <div className="mt-4 border-t border-border pt-4">
        <FieldLabel as="h3" className="mb-1">
          About
        </FieldLabel>
        {error ? (
          <FieldError>{error}</FieldError>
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
          <FieldLabel as="h3" className="mb-2">
            {shared.length === 1 ? "1 class together" : `${shared.length} classes together`}
          </FieldLabel>
          <ul className="buddy-shared" aria-label="Classes you share">
            {shared.map((c) => (
              <li key={c} className="ag-owner">
                <Dot color={PALETTE[colors[c]]?.hex} />
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {onBlock && (
          <Button variant="quiet-danger" size="sm" onClick={onBlock}>
            Block
          </Button>
        )}
        {onReport && (
          <Button variant="quiet-danger" size="sm" onClick={onReport}>
            Report
          </Button>
        )}
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
    </Sheet>
  );
}

export default BuddyProfile;
