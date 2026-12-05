// Radio group: pick one of a short list. The chosen circle fills with lime and a dark dot. Usage: ui.shadcn.com/docs/components/radio-group
import * as React from "react"
import { cn } from "./cn"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn("grid gap-3", className)}
      {...props}
    />
  )
}

function RadioGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        "peer inline-grid aspect-square size-[18px] shrink-0 cursor-pointer place-content-center rounded-full border-[1.5px] border-ink-3 bg-surface transition-[background-color,border-color] duration-(--duration) ease-(--ease-out) disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger data-[state=checked]:border-accent-icon data-[state=checked]:bg-primary",
        className
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        forceMount
        data-slot="radio-group-indicator"
        className="size-2 scale-0 rounded-full bg-primary-foreground transition-[scale] duration-(--duration-2) ease-(--ease-pop) data-[state=checked]:scale-100"
      />
    </RadioGroupPrimitive.Item>
  )
}

export { RadioGroup, RadioGroupItem }
