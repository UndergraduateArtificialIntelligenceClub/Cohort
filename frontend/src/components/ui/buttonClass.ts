import { cx } from "./cx";

// The class names behind <Button>, for the rare element that must look like a button but can't be one (a file
// input's label, an external <a>). Everything else uses <Button>.
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger" | "danger-text" | "quiet-danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT: Record<ButtonVariant, string | undefined> = {
  primary: "btn-primary",
  secondary: undefined,
  quiet: "btn-quiet",
  danger: "btn-danger",
  "danger-text": "btn-danger-text",
  "quiet-danger": "btn-quiet btn-danger-text",
};
const SIZE: Record<ButtonSize, string | undefined> = { sm: "btn-sm", md: undefined, lg: "btn-lg" };

export function buttonClass({
  variant = "secondary",
  size = "md",
  block = false,
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string } = {}): string {
  return cx("btn", VARIANT[variant], SIZE[size], block && "btn-block", className);
}


// The class names behind <IconButton>, for a link that is only an icon (the top bar's study buddy link)
export function iconButtonClass({ variant = "plain", className }: { variant?: "plain" | "raised"; className?: string } = {}): string {
  return cx(variant === "raised" ? "btn btn-icon" : "icon-btn", className);
}
