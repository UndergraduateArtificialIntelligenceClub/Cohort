import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AvatarLook } from "../lib/avatar";
import { MAX_REPORT, block, report, unmatch } from "../lib/studyBuddy";
import BuddyProfile from "./BuddyProfile";
import ConfirmDialog from "./ConfirmDialog";
import { IconChevronLeft, IconMore } from "./Icons";
import { Avatar, Button, Field, FieldError, IconButton, MenuItem, MenuList, Sheet, Textarea } from "./ui";

// The top of a chat with one study buddy (components/StudyChatThread.tsx): their avatar, name and course (which open
// their profile), and ··· for Unmatch, Block and Report. A dropdown on desktop, a bottom sheet on phones.

type Props = {
  matchId: number;
  name: string;
  // Their user id, so their avatar is the same color as in the list (components/ui/Avatar.tsx)
  seed?: string;
  // Their picture, if they've picked one (lib/avatar.ts)
  look: AvatarLook | undefined;
  course: string;
  onLeave: (notice: string) => void;
  // Phones only: back to the course list. Also opens the ··· menu as a bottom sheet instead of a dropdown.
  onBack?: () => void;
  profileOpen: boolean;
  setProfileOpen: (open: boolean) => void;
};

function PairStudyChatHeader({ matchId, name, seed, look, course, onLeave, onBack, profileOpen, setProfileOpen }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  // The ··· menu: Unmatch, Block and Report
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Unmatch or Block was pressed: asks in ConfirmDialog first
  const [asking, setAsking] = useState<"unmatch" | "block" | null>(null);

  // The desktop dropdown closes on Escape or a click anywhere else, like the + menu (components/AddMenu.tsx)
  useEffect(() => {
    if (!menuOpen || onBack) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuOpen, onBack]);

  // Run unmatch, block or report, then close the chat with a message
  async function run(action: () => Promise<void>, notice: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      onLeave(notice);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  function confirmUnmatch() {
    setAsking("unmatch");
  }

  function confirmBlock() {
    setAsking("block");
  }

  function sendReport(e: FormEvent) {
    e.preventDefault();
    run(() => report(matchId, reason), `Thanks for telling us. The Cohort team will look at your report, and ${name} is blocked.`);
  }

  // The ··· menu's items: a dropdown on desktop, a bottom sheet on phones
  function pick(action: () => void) {
    setMenuOpen(false);
    action();
  }
  const menuItems = (
    <MenuList>
      <MenuItem onClick={() => pick(confirmUnmatch)}>Unmatch</MenuItem>
      <MenuItem danger onClick={() => pick(confirmBlock)}>
        Block {name}
      </MenuItem>
      <MenuItem danger onClick={() => pick(() => setReporting(true))}>
        Report {name}
      </MenuItem>
    </MenuList>
  );

  return (
    <>
      <div className="chat-head">
        {onBack && (
          <IconButton label="Back to your courses" onClick={onBack}>
            <IconChevronLeft size={22} />
          </IconButton>
        )}
        <button type="button" className="chat-profile" onClick={() => setProfileOpen(true)}>
          <Avatar name={name} seed={seed} look={look} size="lg" />
          <span className="row-text">
            <span className="row-title">{name}</span>
            <span className="row-meta">{course}</span>
          </span>
          <span className="sr-only">View profile</span>
        </button>
        <div ref={menuRef} className="chat-menu">
          <IconButton
            label="Chat options"
            title="Chat options"
            className="chat-more"
            aria-haspopup="true"
            aria-expanded={menuOpen}
            disabled={busy}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <IconMore size={20} />
          </IconButton>
          {menuOpen && !onBack && <div className="account-menu chat-menu-list">{menuItems}</div>}
        </div>
      </div>

      {menuOpen && onBack && (
        <Sheet title={`Chat with ${name}`} showTitle={false} onClose={() => setMenuOpen(false)}>
          {menuItems}
          <Button size="lg" block className="mt-3" onClick={() => setMenuOpen(false)}>
            Cancel
          </Button>
        </Sheet>
      )}

      {asking === "unmatch" && (
        <ConfirmDialog
          title={`Unmatch with ${name}?`}
          confirmLabel="Unmatch"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => unmatch(matchId), `You unmatched with ${name}. You won't be paired again in ${course} for a day.`);
          }}
        >
          The chat closes for both of you, and you won't be paired again in {course} for a day. To never be paired with{" "}
          {name} again, block them instead.
        </ConfirmDialog>
      )}

      {asking === "block" && (
        <ConfirmDialog
          title={`Block ${name}?`}
          confirmLabel="Block"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => block(matchId), `You blocked ${name}. You won't be paired with them again. You can undo this on the Manage account page.`);
          }}
        >
          Your chats with {name} will end and you'll leave every study group you share. You won't be paired with them
          again unless you unblock them from Manage account.
        </ConfirmDialog>
      )}

      {profileOpen && (
        <BuddyProfile
          matchId={matchId}
          name={name}
          seed={seed}
          look={look}
          course={course}
          onClose={() => setProfileOpen(false)}
          onBlock={() => {
            setProfileOpen(false);
            confirmBlock();
          }}
          onReport={() => {
            setProfileOpen(false);
            setReporting(true);
          }}
        />
      )}

      {reporting && (
        <form onSubmit={sendReport} className="chat-report">
          <Field
            label={
              <>
                What happened? The Cohort team receives your reason and a copy of this chat, not {name}. Reporting blocks{" "}
                {name} and removes you from every study group you share.
              </>
            }
          >
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_REPORT}
              className="h-20"
              autoFocus
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="danger" size="sm" disabled={busy || !reason.trim()}>
              Send report and block
            </Button>
            <Button variant="quiet" size="sm" onClick={() => setReporting(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && (
        <div role="alert">
          <FieldError className="chat-error">{error}</FieldError>
        </div>
      )}
    </>
  );
}

export default PairStudyChatHeader;
