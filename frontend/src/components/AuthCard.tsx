import { useId, type ReactNode } from "react";
import { IconAlert, IconInfo, Logo } from "./Icons";
import { APP_NAME } from "../lib/config";
import { Notice } from "./ui";

type Props = {
  title: string;
  description: ReactNode;
  children: ReactNode;
};

function AuthCard({ title, description, children }: Props) {
  const id = useId();
  return (
    <div className="min-h-svh bg-bg">
      <main className="mx-auto flex min-h-svh max-w-[380px] flex-col justify-center gap-6 px-4 py-8">
        <div className="brand">
          <Logo />
          <span>{APP_NAME}</span>
        </div>
        <section aria-labelledby={`${id}-heading`} className="panel flex flex-col gap-4 rounded-(--radius-xl) p-6">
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
    <Notice role="status" tone={message.kind}>
      {message.kind === "error" ? <IconAlert /> : <IconInfo />}
      <span>{message.text}</span>
    </Notice>
  );
}

export default AuthCard;
