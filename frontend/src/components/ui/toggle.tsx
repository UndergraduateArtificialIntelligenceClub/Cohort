// Toggle: a pill that stays pressed (on) until pressed again. On, it turns lime. Usage: ui.shadcn.com/docs/components/toggle
import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "./cn"
import { Toggle as TogglePrimitive } from "radix-ui"

const toggleVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full font-bold whitespace-nowrap text-ink-2 transition-[background-color,box-shadow,color,scale] duration-(--duration) ease-(--ease-out) hover:bg-subtle hover:text-ink active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45 aria-invalid:text-danger data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-[var(--glass-edge-lime-sm),var(--glass-lift-sm)] data-[state=on]:hover:bg-(--brand-hover) data-[state=on]:hover:text-primary-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline:
          "bg-[color-mix(in_srgb,var(--subtle)_70%,transparent)] text-ink shadow-[var(--glass-edge-sm),0_0_0_1px_color-mix(in_srgb,var(--ink)_6%,transparent)] hover:bg-[color-mix(in_srgb,var(--border)_80%,transparent)]",
      },
      size: {
        default: "h-(--control) min-w-(--control) px-3 text-[length:var(--text-md)]",
        sm: "h-(--control-sm) min-w-(--control-sm) px-2.5 text-[length:var(--text-sm)]",
        lg: "h-11 min-w-11 px-4 text-[length:var(--text-md)]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
