import { useRef, useState, type CSSProperties } from "react";
import { AVATAR_EMOJIS, photoFromFile, saveAvatar, useMe, type AvatarLook, type Me } from "../lib/avatar";
import { PALETTE } from "../lib/courseColors";
import Avatar from "./Avatar";
import { IconCheck, IconPencil } from "./Icons";
import Sheet from "./Sheet";
import Glider from "./Glider";

// Your picture at the top of Manage account. Pressing it opens the picker: your letter on a color, an emoji on a
// color, or a photo. Your study buddies see it (lib/avatar.ts); nobody else does.
function AvatarPicker({ email }: { email: string | undefined }) {
  const me = useMe();
  const [open, setOpen] = useState(false);

  // Before it loads, or with no login (no Supabase keys): your email's first letter
  if (!me) {
    return email ? <Avatar name={email} size="xl" /> : null;
  }

  return (
    <>
      <button
        type="button"
        className="relative flex-none cursor-pointer rounded-full border-0 bg-transparent p-0 transition-transform active:scale-95"
        aria-label="Change your picture"
        title="Change your picture"
        onClick={() => setOpen(true)}
      >
        <Avatar name={me.name} look={me.look} size="xl" />
        <span className="absolute -right-0.5 -bottom-0.5 grid size-6 place-items-center rounded-full bg-ink text-surface ring-2 ring-surface">
          <IconPencil size={13} />
        </span>
      </button>
      {open && <PickerSheet me={me} onClose={() => setOpen(false)} />}
    </>
  );
}

type Tab = AvatarLook["kind"];

const TABS: { value: Tab; label: string }[] = [
  { value: "letter", label: "Letter" },
  { value: "emoji", label: "Emoji" },
  { value: "photo", label: "Photo" },
];

function PickerSheet({ me, onClose }: { me: Me; onClose: () => void }) {
  const saved = me.look;
  const [tab, setTab] = useState<Tab>(saved.kind);
  // Each tab keeps its own choice, so trying Emoji and going back to Photo doesn't lose the photo
  const [color, setColor] = useState<number | null>(saved.kind === "photo" ? null : saved.color);
  const [emoji, setEmoji] = useState<string | null>(saved.kind === "emoji" ? saved.emoji : null);
  const [photo, setPhoto] = useState<string | null>(saved.kind === "photo" ? saved.photo : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // What Save would save. null while the tab has nothing picked yet (no emoji or no photo).
  const draft: AvatarLook | null =
    tab === "letter"
      ? { kind: "letter", color }
      : tab === "emoji"
        ? emoji ? { kind: "emoji", emoji, color } : null
        : photo ? { kind: "photo", photo } : null;
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      setPhoto(await photoFromFile(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open that picture.");
    }
  }

  async function save() {
    if (!draft || !changed) return;
    setBusy(true);
    setError("");
    try {
      await saveAvatar(draft);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your picture.");
      setBusy(false);
    }
  }

  return (
    <Sheet title="Your picture" showTitle={false} onClose={onClose}>
      <div className="flex flex-col items-center gap-5 pt-2">
        {/* Shows the choice before it's saved. With nothing picked yet, the letter stands in. */}
        <Avatar name={me.name} look={draft ?? { kind: "letter", color }} size="xl" />

        <div className="seg" role="group" aria-label="Picture">
          <Glider className="seg-glider" selector='[aria-pressed="true"]' />
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              aria-pressed={t.value === tab}
              onClick={() => {
                setTab(t.value);
                setError("");
                // Straight to the file chooser the first time, since that's the only thing to do on this tab
                if (t.value === "photo" && !photo) fileRef.current?.click();
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "emoji" && (
          <div className="grid w-full max-w-sm grid-cols-8 gap-1" role="group" aria-label="Emoji">
            {AVATAR_EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={e === emoji}
                aria-label={e}
                onClick={() => setEmoji(e)}
                className="grid aspect-square cursor-pointer place-items-center rounded-full border-0 bg-transparent text-[22px] transition-transform hover:scale-110 active:scale-95 aria-pressed:bg-subtle aria-pressed:ring-2 aria-pressed:ring-ink"
              >
                {e}
              </button>
            ))}
          </div>
        )}

        {tab !== "photo" && <ColorRow value={color} onChange={setColor} />}

        {tab === "photo" && (
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            {photo ? "Choose another photo" : "Choose a photo"}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            pickPhoto(e.target.files?.[0]);
            // So picking the same file again still counts as a change
            e.target.value = "";
          }}
        />

        {error && <p className="error-text text-center">{error}</p>}

        <button type="button" className="btn btn-primary btn-block" disabled={!changed || busy} onClick={save}>
          {busy && <span className="spinner" />}
          Save
        </button>
      </div>
    </Sheet>
  );
}

// Grey (what everyone has until they pick), then the 12 course colors
function ColorRow({ value, onChange }: { value: number | null; onChange: (color: number | null) => void }) {
  const choices = [
    { name: "Grey", c: "var(--border-strong)", value: null },
    ...PALETTE.map((p, i) => ({ name: p.name, c: p.hex, value: i as number | null })),
  ];
  return (
    <div className="grid grid-cols-7 gap-2.5" role="group" aria-label="Color">
      {choices.map((choice) => (
        <button
          key={choice.name}
          type="button"
          className="swatch"
          style={{ "--c": choice.c } as CSSProperties}
          title={choice.name}
          aria-label={choice.name}
          aria-pressed={choice.value === value}
          onClick={() => onChange(choice.value)}
        >
          {choice.value === value && <IconCheck size={14} />}
        </button>
      ))}
    </div>
  );
}

export default AvatarPicker;
