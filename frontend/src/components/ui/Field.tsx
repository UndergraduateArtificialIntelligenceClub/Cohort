import { createContext, useContext, useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { cx } from "./cx";

// A labelled form field. Put an Input or Textarea inside: they pick up the label's id and the error by themselves,
// so the label is clickable and screen readers read the error with the box.
//
//   <Field label="Email" error={emailError}>
//     <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
//   </Field>
//
// hint: a quiet line under the box ("Only your study buddies see this").
type FieldIds = { id: string; errorId?: string };
const FieldContext = createContext<FieldIds | null>(null);

type Props = { label: ReactNode; error?: ReactNode; hint?: ReactNode; id?: string; className?: string; children: ReactNode };

export function Field({ label, error, hint, id, className, children }: Props) {
  const generated = useId();
  const ids = { id: id ?? generated, errorId: error ? `${id ?? generated}-error` : undefined };
  return (
    <FieldContext.Provider value={ids}>
      <div className={cx("field", className)}>
        <FieldLabel htmlFor={ids.id}>{label}</FieldLabel>
        {children}
        {hint && <p className="muted text-xs mt-1">{hint}</p>}
        {error && (
          <p id={ids.errorId} className="error-text mt-1">
            {error}
          </p>
        )}
      </div>
    </FieldContext.Provider>
  );
}

// The ids from the Field around it, for any other control put inside one
// eslint-disable-next-line react-refresh/only-export-components
export function useFieldIds(): FieldIds | null {
  return useContext(FieldContext);
}

export function Input({ className, id, ...rest }: ComponentPropsWithRef<"input">) {
  const field = useFieldIds();
  return (
    <input
      {...rest}
      id={id ?? field?.id}
      aria-describedby={rest["aria-describedby"] ?? field?.errorId}
      aria-invalid={rest["aria-invalid"] ?? (field?.errorId ? true : undefined)}
      className={cx("input", className)}
    />
  );
}

export function Textarea({ className, id, ...rest }: ComponentPropsWithRef<"textarea">) {
  const field = useFieldIds();
  return (
    <textarea
      {...rest}
      id={id ?? field?.id}
      aria-describedby={rest["aria-describedby"] ?? field?.errorId}
      aria-invalid={rest["aria-invalid"] ?? (field?.errorId ? true : undefined)}
      className={cx("input", className)}
    />
  );
}

// A field's name on its own, for a label that shares its row with something else ("Password · Forgot password?")
// or names a block that isn't a form box (as="h3")
type LabelProps = { htmlFor?: string; as?: "label" | "h3" | "span"; className?: string; children: ReactNode };

export function FieldLabel({ htmlFor, as: Tag = "label", className, children }: LabelProps) {
  return Tag === "label" ? (
    <label htmlFor={htmlFor} className={cx("field-label", className)}>
      {children}
    </label>
  ) : (
    <Tag className={cx("field-label", className)}>{children}</Tag>
  );
}

// An error line under something that isn't in a Field. Give it an id when a control's aria-describedby points at it.
export function FieldError({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <p id={id} className={cx("error-text", className)}>
      {children}
    </p>
  );
}
