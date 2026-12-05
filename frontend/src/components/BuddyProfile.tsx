import { useEffect, useState } from "react";
import type { AvatarLook } from "../lib/avatar";
import { loadBuddyBio } from "../lib/profile";
import Avatar from "./Avatar";
import Sheet from "./Sheet";

type Props = {
  matchId?: number;
  name: string;
  // Their picture, if they've picked one (lib/avatar.ts)
  look: AvatarLook | undefined;
  course: string;
  onClose: () => void;
  onBlock?: () => void;
  onReport?: () => void;
};

// A study buddy's profile, opened by clicking their avatar or the chat's header: their picture, first name,
// the course you matched in and their bio. Only ever the first name (#67); the bio is only readable while the
// match is active (study_buddy_bio in 20261201120000_profiles_bio.sql).
function BuddyProfile({ matchId, name, look, course, onClose, onBlock, onReport }: Props) {
  // undefined while loading, null if the chat has ended, "" if they haven't written a bio
  const [bio, setBio] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");

  useEffect(() => {
    if (matchId === undefined) return;
    let active = true;
    loadBuddyBio(matchId)
      .then((value) => { if (active) setBio(value); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Couldn't load their profile."); });
    return () => { active = false; };
  }, [matchId]);

  return (
    <Sheet title={`${name}'s profile`} showTitle={false} onClose={onClose}>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <Avatar name={name} look={look} size="xl" />
        <div>
          <p className="modal-title">{name}</p>
          <p className="muted text-sm">{matchId === undefined ? `In your study group for ${course}` : `Your study buddy in ${course}`}</p>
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
