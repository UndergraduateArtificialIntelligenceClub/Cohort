import { useEffect, useState } from "react";
import { instagramUrl, linkedinUrl, loadBuddyProfile, type StudyBuddyProfile } from "../lib/profile";
import Avatar from "./Avatar";
import { InstagramIcon, LinkedInIcon } from "./Icons";
import Sheet from "./Sheet";

type Props = {
  matchId?: number;
  name: string;
  course: string;
  onClose: () => void;
  onBlock?: () => void;
  onReport?: () => void;
};

// A study buddy's profile, opened by clicking their avatar or the chat's header: their initial, first name,
// the course you matched in, their Instagram, LinkedIn and contact email if they added them, and their bio. Only ever
// the first name (#67); the bio and links are only readable while the match is active (study_buddy_profile in
// 20261208100000_profile_links.sql), so a study group, which has no match, shows neither.
function BuddyProfile({ matchId, name, course, onClose, onBlock, onReport }: Props) {
  // undefined while loading, null if the chat has ended
  const [profile, setProfile] = useState<StudyBuddyProfile | null | undefined>(undefined);
  const [error, setError] = useState("");

  useEffect(() => {
    if (matchId === undefined) return;
    let active = true;
    loadBuddyProfile(matchId)
      .then((value) => { if (active) setProfile(value); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Couldn't load their profile."); });
    return () => { active = false; };
  }, [matchId]);

  return (
    <Sheet title={`${name}'s profile`} showTitle={false} onClose={onClose}>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <Avatar name={name} size="xl" />
        <div>
          <p className="modal-title">{name}</p>
          <p className="muted text-sm">{matchId === undefined ? `In your study group for ${course}` : `Your study buddy in ${course}`}</p>
        </div>
        {profile && (profile.instagram || profile.linkedin || profile.email) && (
          <div className="flex flex-wrap items-center justify-center gap-1">
            {profile.instagram && (
              <a
                className="icon-btn"
                href={instagramUrl(profile.instagram)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${name} on Instagram`}
              >
                <InstagramIcon size={18} />
              </a>
            )}
            {profile.linkedin && (
              <a
                className="icon-btn"
                href={linkedinUrl(profile.linkedin)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${name} on LinkedIn`}
              >
                <LinkedInIcon size={18} />
              </a>
            )}
            {profile.email && (
              <span className="px-1 text-sm text-ink-2 select-all [overflow-wrap:anywhere]">{profile.email}</span>
            )}
          </div>
        )}
      </div>

      {matchId !== undefined && <div className="mt-4 border-t border-border pt-4">
        <h3 className="field-label mb-1">About</h3>
        {error ? (
          <p className="error-text">{error}</p>
        ) : profile === undefined ? (
          <p className="muted">Loading…</p>
        ) : profile === null ? (
          <p className="muted">This chat has ended.</p>
        ) : profile.bio ? (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{profile.bio}</p>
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
