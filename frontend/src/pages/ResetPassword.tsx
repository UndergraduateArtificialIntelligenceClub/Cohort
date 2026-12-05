import { useState, type FormEvent } from "react";
import AuthCard, { AuthMessage, type Message } from "../components/AuthCard";
import { IconEye, IconEyeOff } from "../components/Icons";
import { Button, Field, IconButton, Input } from "../components/ui";
import { rememberResetting } from "../lib/recovery";
import { authErrorText, supabase } from "../lib/supabase";

const MIN_LENGTH = 6;

type Props = {
  email: string | undefined;
  onDone: () => void;
};

function ResetPassword({ email, onDone }: Props) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (password.length < MIN_LENGTH) {
      setMessage({ text: `Use at least ${MIN_LENGTH} characters.`, kind: "error" });
      return;
    }
    if (password !== confirm) {
      setMessage({ text: "The passwords don't match.", kind: "error" });
      return;
    }

    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setMessage({ text: authErrorText(error), kind: "error" });
      } else {
        setSaved(true);
        // Done: a refresh from here goes into the app
        rememberResetting(false);
        setMessage({ text: "Password updated. Use it next time you sign in.", kind: "info" });
      }
    } catch {
      setMessage({ text: "Something went wrong. Check your connection and try again.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  if (saved && message) {
    return (
      <AuthCard title="Set a new password" description={email ? `For ${email}.` : "For your account."}>
        <AuthMessage message={message} />
        <Button variant="primary" block onClick={onDone}>
          Continue to Cohort
        </Button>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Set a new password"
      description={email ? `Choose a new password for ${email}.` : "Choose a new password for your account."}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
        <Field label="New password">
          <div className="relative">
            <Input
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder={`At least ${MIN_LENGTH} characters`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-9"
            />
            <IconButton
              label={showPassword ? "Hide passwords" : "Show passwords"}
              onClick={() => setShowPassword((s) => !s)}
              className="absolute top-1/2 right-0.5 -translate-y-1/2"
            >
              {showPassword ? <IconEyeOff /> : <IconEye />}
            </IconButton>
          </div>
        </Field>

        <Field label="Confirm password">
          <Input
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>

        {message && <AuthMessage message={message} />}

        <Button type="submit" variant="primary" block loading={busy}>
          Save password
        </Button>

        {/* A way out for someone who remembered their password. The link already logged them in (bug 68). */}
        <p className="muted text-center text-xs">
          <button type="button" onClick={onDone} className="link">
            Not now
          </button>
        </p>
      </form>
    </AuthCard>
  );
}

export default ResetPassword;
