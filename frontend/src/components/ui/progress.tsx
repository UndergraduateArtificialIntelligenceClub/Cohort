// Progress: how far along something is, as a lime bar in a soft track. Usage: ui.shadcn.com/docs/components/progress
import * as React from "react"
import { cn } from "./cn"
import { Progress as ProgressPrimitive } from "radix-ui"

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(
        "relative h-2.5 w-full overflow-hidden rounded-full bg-subtle",
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full flex-1 rounded-full bg-primary shadow-[var(--glass-edge-lime-sm),inset_0_0_0_1px_var(--accent-icon)] transition-transform duration-(--duration-3) ease-(--ease-out)"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
