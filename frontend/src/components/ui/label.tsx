// Label: a field's name, above a box (like Field's label) or beside a checkbox, radio or switch. Usage: ui.shadcn.com/docs/components/label
import * as React from "react"
import { cn } from "./cn"
import { Label as LabelPrimitive } from "radix-ui"

function Label({
  className,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-[length:var(--text-sm)] leading-snug font-bold text-ink-2 select-none",
        "peer-data-[slot=checkbox]:text-[length:var(--text-md)] peer-data-[slot=checkbox]:font-semibold peer-data-[slot=checkbox]:text-ink peer-data-[slot=radio-group-item]:text-[length:var(--text-md)] peer-data-[slot=radio-group-item]:font-semibold peer-data-[slot=radio-group-item]:text-ink",
        "group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { Label }
