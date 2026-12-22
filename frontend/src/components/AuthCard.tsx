import { useId, type ReactNode } from "react";
import { IconAlert, IconInfo, Logo } from "./Icons";
import { APP_NAME } from "../lib/config";

type Props = {
  title: string;
  description: ReactNode;
  children: ReactNode;
};

// The one-card pages around signing in (Forgot password, Set a new password, the Terms check). The card is the
// login page's (.login-card in index.css), so the steps before and after it look like the same place.
function AuthCard({ title, description, children }: Props) {
  const id = useId();
  return (
    <div className="min-h-svh bg-bg">
      <main className="mx-auto flex min-h-svh max-w-[452px] flex-col justify-center gap-6 px-4 py-8">
        <div className="brand px-2">
          <Logo />
          <span className="brand-name">{APP_NAME}</span>
        </div>
        <section aria-labelledby={`${id}-heading`} className="panel login-card">
          <div>
            <h1 id={`${id}-heading`} className="modal-title">
              {title}
            </h1>
            <p className="muted mt-1">{description}</p>
          </div>
          {children}
        </section>
      </main>
    </div>
  );
}

export type Message = { text: string; kind: "error" | "info" };

export function AuthMessage({ message }: { message: Message }) {
  return (
    <p role="status" className={`notice ${message.kind === "error" ? "notice-error" : "notice-info"}`}>
      {message.kind === "error" ? <IconAlert /> : <IconInfo />}
      <span>{message.text}</span>
    </p>
  );
}

export default AuthCard;
