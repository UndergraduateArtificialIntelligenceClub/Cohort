import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useMe } from "../lib/avatar";
import { useLogOut } from "../lib/logout";
import { setTheme, useTheme, type Theme } from "../lib/theme";
import { useIsPhone } from "../lib/useIsPhone";
import { IconLogout, IconMonitor, IconMoon, IconSun, IconUserCircle } from "./Icons";
import { Avatar, MenuItem, MenuList, Segmented, Sheet, Spinner } from "./ui";

const THEMES: { value: Theme; icon: ReactNode; title: string }[] = [
  { value: "system", icon: <IconMonitor />, title: "Match system" },
  { value: "light", icon: <IconSun />, title: "Light" },
  { value: "dark", icon: <IconMoon />, title: "Dark" },
];

// The account button at the right of the top bar: your picture, as your study buddies see it (your email is in the
// menu).
// It opens a short menu: Manage account (your bio, notifications and deleting your account, on pages/Account.tsx),
// then Log out, and under them light or dark mode (System follows the device, and is the default). The Terms and Privacy links are in the footer at the bottom of every page (#61).
// Desktop shows the menu as a dropdown under the button; phones show it as a bottom sheet.
function AccountMenu({ email }: { email: string | undefined }) {
  const [open, setOpen] = useState(false);
  const me = useMe();
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const theme = useTheme();
  const { loggingOut, logOut } = useLogOut();
  const close = () => setOpen(false);

  const items = (
    <MenuList>
      <MenuItem
        icon={<IconUserCircle size={20} />}
        onClick={() => {
          close();
          navigate("/account");
        }}
      >
        Manage account
      </MenuItem>
      {/* Busy while it runs, so a double tap doesn't log out twice (#222) */}
      <MenuItem icon={
          loggingOut ? (
            <span className="sheet-item-spinner">
              <Spinner />
            </span>
          ) : (
            <IconLogout size={20} />
          )
        } disabled={loggingOut} onClick={logOut}>
        {loggingOut ? "Logging out…" : "Log out"}
      </MenuItem>
    </MenuList>
  );

  const themes = (
    <Segmented
      label="Theme"
      className="account-theme"
      value={theme}
      onChange={setTheme}
      options={THEMES.map((t) => ({
        value: t.value,
        label: (
          <>
            {t.icon}
            <span className="sr-only">{t.title}</span>
          </>
        ),
      }))}
    />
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
        {/* Your picture, as your study buddies see it (#142). Until it loads, or with no login, your email's first letter. */}
        {me ? (
          <Avatar name={me.name} seed={me.id} look={me.look} size="lg" />
        ) : (
          <span className="avatar avatar-lg" aria-hidden="true">
            {email ? email[0].toUpperCase() : <IconUserCircle size={20} />}
          </span>
        )}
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
            {email && <p className="account-email">{email}</p>}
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
