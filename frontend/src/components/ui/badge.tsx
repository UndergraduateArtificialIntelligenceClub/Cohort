// Badge: a small label next to something, like "Big week" or "Final". Usage: ui.shadcn.com/docs/components/badge
import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "./cn"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-[13px] leading-[18px] font-extrabold whitespace-nowrap transition-[color,background-color,box-shadow] duration-(--duration) aria-invalid:border-danger [&>svg]:pointer-events-none [&>svg]:size-3.5",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[var(--glass-edge-lime-sm)] [a&]:hover:bg-[var(--brand-hover)]",
        secondary: "bg-subtle text-ink-2 [a&]:hover:text-ink",
        destructive: "bg-danger-subtle text-danger",
        outline:
          "border-border-strong text-ink-2 [a&]:hover:bg-subtle [a&]:hover:text-ink",
        ghost: "text-ink-2 [a&]:hover:bg-subtle [a&]:hover:text-ink",
        link: "text-accent underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
