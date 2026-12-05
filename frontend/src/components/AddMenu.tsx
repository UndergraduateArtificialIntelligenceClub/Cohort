import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { parseStatusText, useParseJob } from "../lib/parseJob";
import { IconCalendar, IconPlus, IconUpload } from "./Icons";
import { IconButton, MenuItem, MenuList } from "./ui";
import UploadBadge from "./UploadBadge";

// The + at the top right (App.tsx): the two ways to put something on the calendar, one tap away
// from any page. Add a deadline opens the calendar's editor, ready to fill in; Upload a syllabus opens the Upload page.
// While a syllabus is read in the background, the + and Upload a syllabus carry its status (UploadBadge.tsx).
function AddMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const status = parseStatusText(useParseJob());

  // Escape or a click anywhere else closes it
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onPointerDown(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  function go(to: string, state?: object) {
    setOpen(false);
    navigate(to, { state });
  }

  return (
    <div ref={ref} className="account">
      <IconButton
        label={status ? `Add, ${status}` : "Add"}
        className="nav-icon nav-add"
        title="Add"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <IconPlus size={20} />
        <UploadBadge />
      </IconButton>
      {open && (
        <div className="account-menu">
          <MenuList>
            <MenuItem icon={<IconCalendar size={16} />} onClick={() => go("/", { draft: {} })}>
              Add a deadline
            </MenuItem>
            <MenuItem icon={<IconUpload size={16} />} onClick={() => go("/upload")}>
              Upload a syllabus
              <UploadBadge />
              {status && <span className="sr-only">, {status}</span>}
            </MenuItem>
          </MenuList>
        </div>
      )}
    </div>
  );
}

export default AddMenu;
