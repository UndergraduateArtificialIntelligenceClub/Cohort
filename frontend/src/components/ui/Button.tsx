import type { ComponentPropsWithRef, ReactNode } from "react";
import { Link, type LinkProps } from "react-router";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./buttonClass";
import Spinner from "./Spinner";

// Every button in Cohort. Pick what it does with `variant`, how big with `size`; the look (glass edge, colors, dark
// mode) comes from .btn in index.css, so a new screen never needs its own button styles.
//
//   <Button variant="primary" onClick={save}>Save</Button>
//   <Button variant="quiet" size="sm" icon={<IconPlus />}>Add a deadline</Button>
//   <Button to="/upload" variant="primary" size="lg">Upload a syllabus</Button>   (a link that looks like a button)
//   <Button loading={saving}>Save</Button>   (spinner, and can't be pressed twice)
//
// variant:
//   primary      the one main action on a screen (lime)
//   secondary    everything else (the default)
//   quiet        low-key actions next to a main one: Cancel, Back
//   danger       destroys something, after asking: "Yes, delete all"
//   danger-text  a red word that leads to a danger question: "Delete all 5..."
//   quiet-danger a quiet button with red words, for a serious choice that asks first: Block, Report
type Own = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  // Full width of its column
  block?: boolean;
  // Drawn before the text
  icon?: ReactNode;
  // Shows a spinner before the text and can't be pressed until it's done
  loading?: boolean;
  className?: string;
  children?: ReactNode;
};

type AsButton = Own & Omit<ComponentPropsWithRef<"button">, keyof Own> & { to?: undefined };
type AsLink = Own & Omit<LinkProps, keyof Own> & { to: LinkProps["to"] };
export type ButtonProps = AsButton | AsLink;

function Button(props: ButtonProps) {
  const { variant, size, block, icon, loading, className, children, ...rest } = props;
  const classes = buttonClass({ variant, size, block, className });
  const inside = (
    <>
      {loading ? <Spinner /> : icon}
      {children}
    </>
  );
  if (rest.to !== undefined) {
    return (
      <Link {...(rest as Omit<AsLink, keyof Own>)} className={classes}>
        {inside}
      </Link>
    );
  }
  const { type = "button", disabled, ...button } = rest as Omit<AsButton, keyof Own>;
  return (
    <button {...button} type={type} disabled={disabled || loading} className={classes}>
      {inside}
    </button>
  );
}

export default Button;
