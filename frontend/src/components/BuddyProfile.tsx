import { useEffect, useState } from "react";
import { loadBuddyBio } from "../lib/profile";
import { Avatar, Button, FieldError, FieldLabel, Sheet } from "./ui";

type Props = {
  matchId: number;
  name: string;
  // Their user id, so their avatar is the same color as in the chat (components/Avatar.tsx)
  seed: string;
  course: string;
  onClose: () => void;
  // The chat's own Block and Report (pages/StudyBuddy.tsx), so they work the same from here
  onBlock: () => void;
  onReport: () => void;
};

// A study buddy's profile, opened by clicking their avatar or the chat's header: their initial, first name,
// the course you matched in and their bio. Only ever the first name (#67); the bio is only readable while the
// match is active (study_buddy_bio in 20261201120000_profiles_bio.sql).
function BuddyProfile({ matchId, name, seed, course, onClose, onBlock, onReport }: Props) {
  // undefined while loading, null if the chat has ended, "" if they haven't written a bio
  const [bio, setBio] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");

  useEffect(() => {
    loadBuddyBio(matchId)
      .then(setBio)
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load their profile."));
  }, [matchId]);

  return (
    <Sheet title={`${name}'s profile`} showTitle={false} onClose={onClose}>
      <div className="buddy-card">
        <Avatar name={name} seed={seed} size="xl" />
        <div>
          <p className="modal-title">{name}</p>
          <p className="muted text-sm">Your study buddy in {course}</p>
        </div>
      </div>

      <div className="mt-4 border-t border-border pt-4">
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
      </div>

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="quiet-danger" size="sm" onClick={onBlock}>
          Block
        </Button>
        <Button variant="quiet-danger" size="sm" onClick={onReport}>
          Report
        </Button>
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
    </Sheet>
  );
}

export default BuddyProfile;
