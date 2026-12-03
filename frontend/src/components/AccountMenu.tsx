import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { logOut } from "../lib/logout";
import { useIsPhone } from "../lib/useIsPhone";
import { IconLogout, IconUserCircle } from "./Icons";
import Sheet from "./Sheet";

// The account button at the right of the top bar: your email on desktop, a person icon on phones.
// It opens a short menu: Manage account (your bio, notifications and deleting your account, on pages/Account.tsx),
// then Log out. The Terms and Privacy links are in the footer at the bottom of every page (#61).
// Desktop shows the menu as a dropdown under the button; phones show it as a bottom sheet.
function AccountMenu({ email }: { email: string | undefined }) {
  const [open, setOpen] = useState(false);
  const isPhone = useIsPhone();
  const navigate = useNavigate();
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
        <button type="button" className="sheet-item" onClick={logOut}>
          <IconLogout size={20} />
          Log out
        </button>
      </li>
    </ul>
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
        <IconUserCircle size={isPhone ? 22 : 18} />
        <span className="nav-email">{email}</span>
      </button>

      {open &&
        (isPhone ? (
          <Sheet title="Account" showTitle={false} onClose={close}>
            {email && <p className="muted mb-2 truncate text-xs">Signed in as {email}</p>}
            {items}
          </Sheet>
        ) : (
          <Dropdown onClose={close}>{items}</Dropdown>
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
