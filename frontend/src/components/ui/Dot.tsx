import type { CSSProperties } from "react";
import { cx } from "./cx";

// A course's color as a small dot, next to its name. Without `color` it takes --c from the element around it
// (a row styled with its course color).
//
//   <Dot color={courseColors["CMPUT 174"]} />
function Dot({ color, className }: { color?: string; className?: string }) {
  return <i className={cx("dot", className)} style={color ? ({ "--c": color } as CSSProperties) : undefined} />;
}

export default Dot;
