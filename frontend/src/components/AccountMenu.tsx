import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useMe } from "../lib/avatar";
import { useLogOut } from "../lib/logout";
import { useLook } from "../lib/shop";
import { setTheme, useTheme, type Theme } from "../lib/theme";
import { useIsPhone } from "../lib/useIsPhone";
import Avatar from "./Avatar";
import { Framed } from "./Flair";
import { IconLogout, IconMonitor, IconMoon, IconSun, IconUserCircle } from "./Icons";
import Sheet from "./Sheet";
import Glider from "./Glider";

const THEMES: { value: Theme; icon: ReactNode; title: string }[] = [
  { value: "system", icon: <IconMonitor />, title: "Match system" },
  { value: "light", icon: <IconSun />, title: "Light" },
  { value: "dark", icon: <IconMoon />, title: "Dark" },
];

// The account button at the right of the top bar: your picture in the frame you're wearing from the shop, plus your
// email on desktop.
// It opens a short menu: Manage account (your bio, notifications and deleting your account, on pages/Account.tsx),
// then Log out, and under them light or dark mode (System follows the device, and is the default). The Terms and Privacy links are in the footer at the bottom of every page (#61).
// Desktop shows the menu as a dropdown under the button; phones show it as a bottom sheet.
function AccountMenu({ email }: { email: string | undefined }) {
  const [open, setOpen] = useState(false);
  const me = useMe();
  // Already loaded for the whole app (App.tsx), so the frame shows as soon as the look does
  const look = useLook();
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const theme = useTheme();
  const { loggingOut, logOut } = useLogOut();
  const close = () => setOpen(false);

  const items = (
    <ul className="sheet-list">
      <li>
        <button
          type="button"
          className="sheet-item"
          onClick={() => {
            close();
            navigate("/account");
          }}
        >
          <IconUserCircle size={20} />
          Manage account
        </button>
      </li>
      <li>
        <button type="button" className="sheet-item" onClick={logOut} disabled={loggingOut}>
          {loggingOut ? (
            <span className="sheet-item-spinner">
              <span className="spinner" />
            </span>
          ) : (
            <IconLogout size={20} />
          )}
          {loggingOut ? "Logging out…" : "Log out"}
        </button>
      </li>
    </ul>
  );

  const themes = (
    <div className="seg account-theme" role="group" aria-label="Theme">
      <Glider className="seg-glider" selector='[aria-pressed="true"]' />
      {THEMES.map((t) => (
        <button
          key={t.value}
          type="button"
          aria-pressed={theme === t.value}
          aria-label={t.title}
          title={t.title}
          onClick={(e) => setTheme(t.value, e.currentTarget)}
        >
          {t.icon}
        </button>
      ))}
    </div>
  );

  return (
    <div className="account">
      <button
        type="button"
        className="nav-account"
        aria-label="Account"
        aria-haspopup="true"
        aria-expanded={open}
        title={email}
        onClick={() => setOpen(!open)}
      >
        {/* Your picture, as your study buddies see it, frame included. A person icon until it loads, or with no
            login. The top bar isn't a .looks-live area, so a moving frame (Flame, Prism, Orbit, Frost) stays still
            here instead of moving on every page. Trying a frame on in the shop doesn't change it. */}
        {me ? (
          <Framed frame={look?.frame}>
            <Avatar name={me.name} look={me.look} />
          </Framed>
        ) : (
          <IconUserCircle size={isPhone ? 22 : 18} />
        )}
        <span className="nav-email">{email}</span>
      </button>

      {open &&
        (isPhone ? (
          <Sheet title="Account" showTitle={false} onClose={close}>
            {email && <p className="muted mb-2 truncate text-xs">Signed in as {email}</p>}
            {items}
            {themes}
          </Sheet>
        ) : (
          <Dropdown onClose={close}>
            {items}
            {themes}
          </Dropdown>
        ))}
    </div>
  );
}

// Desktop: the menu hangs under the account button. Escape or a click anywhere else closes it.
function Dropdown({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    // Clicks on the account button itself are left to its own toggle
    function onPointerDown(e: PointerEvent) {
      const account = ref.current?.parentElement;
      if (account && !account.contains(e.target as Node)) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="account-menu">
      {children}
    </div>
  );
}

export default AccountMenu;
