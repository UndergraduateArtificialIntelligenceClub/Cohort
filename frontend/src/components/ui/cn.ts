import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// Joins class names like cx, and lets a className passed in win over the component's own Tailwind classes
// ("rounded-md" then "rounded-full" keeps only "rounded-full"). The shadcn-based components use it.
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
