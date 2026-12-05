import type { ReactNode } from "react";
import { cx } from "./cx";

// What a screen shows when there's nothing to show yet, or it couldn't load: an icon, a title, a line of text and
// the one thing to do next. Centered, with plenty of room.
//
//   <EmptyState icon={<IconUpload size={24} />} title="Add your first syllabus" text="Every due date in it lands here."
//     actions={<Button to="/upload" variant="primary" size="lg">Upload a syllabus</Button>} />
//
// tone="error" tints the icon red (couldn't load); tone="quiet" greys it (nothing found). children replace the usual
// parts in the same spot, for something opened in place of the invitation (the first deadline's editor).
// StateRow below is the small one-line version for inside a list.
type Props = {
  icon?: ReactNode;
  title?: ReactNode;
  text?: ReactNode;
  actions?: ReactNode;
  tone?: "error" | "quiet";
  role?: string;
  children?: ReactNode;
  // The title's heading level, so it fits the page's outline (h2 under the page's h1 by default)
  titleAs?: "h2" | "h3" | "p";
  className?: string;
};

export function EmptyState({ icon, title, text, actions, tone, role, titleAs: Title = "h2", className, children }: Props) {
  return (
    <div className={cx("state", tone && `state-${tone}`, className)} role={role}>
      {children ? (
        <div className="state-editor">{children}</div>
      ) : (
        <>
          <span className="state-icon" aria-hidden="true">
            {icon}
          </span>
          <Title className="state-title">{title}</Title>
          {text && <p className="state-text">{text}</p>}
          {actions && <div className="state-actions">{actions}</div>}
        </>
      )}
    </div>
  );
}

// One line inside a list: "Nothing due", "3 in hidden courses · Show all". quiet greys it out; text adds a
// smaller second line.
//
//   <StateRow icon={<IconCheck size={16} />} title="Nothing due" />
type RowProps = {
  icon: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  quiet?: boolean;
  role?: string;
  className?: string;
};

export function StateRow({ icon, title, text, action, quiet, role, className }: RowProps) {
  return (
    <div className={cx("state-row", quiet && "state-quiet", className)} role={role}>
      <span className="state-icon" aria-hidden="true">
        {icon}
      </span>
      {text ? (
        <span className="min-w-0">
          <span className="state-title block">{title}</span>
          <span className="block text-sm">{text}</span>
        </span>
      ) : (
        <p className="state-title">{title}</p>
      )}
      {action}
    </div>
  );
}
