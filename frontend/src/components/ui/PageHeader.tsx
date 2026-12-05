import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";

// The top of a page: its title (the page's one h1), an optional line under it, and anything that sits on the
// right (a view switch, a button).
//
//   <PageHeader title="Study buddy" />
//   <PageHeader title="Manage account" sub="demo@ualberta.ca">{actions}</PageHeader>
//
// For a different layout (a back button before the title, a title with no header row), build it from the pieces:
// PageHead is the row, PageTitle the h1, PageSub the line under it.
type Props = { title: ReactNode; sub?: ReactNode; className?: string; children?: ReactNode };

function PageHeader({ title, sub, className, children }: Props) {
  return (
    <PageHead className={className}>
      <div className="min-w-0">
        <PageTitle>{title}</PageTitle>
        {sub && <PageSub>{sub}</PageSub>}
      </div>
      {children}
    </PageHead>
  );
}

export function PageHead({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("page-head", className)}>{children}</div>;
}

export function PageTitle({ className, ...rest }: ComponentPropsWithRef<"h1">) {
  return <h1 {...rest} className={cx("page-title", className)} />;
}

export function PageSub({ className, ...rest }: ComponentPropsWithRef<"p">) {
  return <p {...rest} className={cx("page-sub", className)} />;
}

export default PageHeader;
