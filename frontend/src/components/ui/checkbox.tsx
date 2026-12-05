// Checkbox: a rounded square that fills with lime and a dark tick, like Cohort's .checkbox. Usage: ui.shadcn.com/docs/components/checkbox
import * as React from "react"
import { cn } from "./cn"
import { CheckIcon, MinusIcon } from "lucide-react"
import { Checkbox as CheckboxPrimitive } from "radix-ui"

function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer inline-grid size-[18px] shrink-0 cursor-pointer place-content-center rounded-[5px] border-[1.5px] border-ink-3 bg-surface text-primary-foreground transition-[background-color,border-color] duration-(--duration) ease-(--ease-out) disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger data-[state=checked]:border-accent-icon data-[state=checked]:bg-primary data-[state=indeterminate]:border-accent-icon data-[state=indeterminate]:bg-primary",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        forceMount
        data-slot="checkbox-indicator"
        className="group/indicator grid scale-0 place-content-center transition-[scale] duration-(--duration-2) ease-(--ease-pop) data-[state=checked]:scale-100 data-[state=indeterminate]:scale-100"
      >
        <CheckIcon className="size-3 group-data-[state=indeterminate]/indicator:hidden" strokeWidth={4} />
        <MinusIcon className="hidden size-3 group-data-[state=indeterminate]/indicator:block" strokeWidth={4} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
