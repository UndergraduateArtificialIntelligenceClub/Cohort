// Toggle group: a row of toggles. Joined (spacing 0, the default) it is Cohort's Segmented pill: one track, the
// chosen ones raised. With spacing, each is its own toggle that turns lime. Usage: ui.shadcn.com/docs/components/toggle-group
import * as React from "react"
import { type VariantProps } from "class-variance-authority"
import { cn } from "./cn"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

import { toggleVariants } from "./toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    spacing?: number
  }
>({
  size: "default",
  variant: "default",
  spacing: 0,
})

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 0,
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  VariantProps<typeof toggleVariants> & {
    spacing?: number
  }) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      style={{ "--gap": spacing } as React.CSSProperties}
      className={cn(
        "group/toggle-group flex w-fit items-center gap-[--spacing(var(--gap))] data-[spacing=0]:rounded-full data-[spacing=0]:bg-subtle data-[spacing=0]:p-[3px]",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size, spacing }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        "w-auto min-w-0 shrink-0 focus:z-10 focus-visible:z-10",
        "data-[spacing=0]:bg-transparent data-[spacing=0]:px-4 data-[spacing=0]:text-ink-2 data-[spacing=0]:shadow-none data-[spacing=0]:hover:bg-transparent data-[spacing=0]:hover:text-ink",
        "data-[spacing=0]:data-[state=on]:bg-surface data-[spacing=0]:data-[state=on]:text-ink data-[spacing=0]:data-[state=on]:shadow-[var(--glass-edge-sm),var(--glass-lift-sm)] data-[spacing=0]:data-[state=on]:hover:bg-surface data-[spacing=0]:data-[state=on]:hover:text-ink",
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }
