// Input group: Cohort's input box with icons, words or buttons inside it (a search icon, "@ualberta.ca", a send
// button). Usage: ui.shadcn.com/docs/components/input-group
import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "./cn"

import Button from "./Button"
import type { ButtonVariant } from "./buttonClass"
import { Input, Textarea } from "./Field"

const CONTROL = "[data-slot=input-group-control]"

function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        "group/input-group relative flex w-full min-w-0 items-center rounded-(--radius) border-[1.5px] border-border bg-surface text-ink transition-[border-color,box-shadow] duration-(--duration) ease-(--ease-out) hover:border-border-hover",
        "h-[calc(var(--control)+4px)] has-[>textarea]:h-auto",

        "has-[>[data-align=inline-start]]:[&>input]:pl-2",
        "has-[>[data-align=inline-end]]:[&>input]:pr-2",
        "has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>[data-align=block-start]]:[&>input]:pb-3",
        "has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-end]]:[&>input]:pt-3",

        "has-[[data-slot=input-group-control]:focus]:border-accent has-[[data-slot=input-group-control]:focus]:shadow-[0_0_0_4px_var(--accent-subtle)]",
        "has-[[data-slot=input-group-control][aria-invalid=true]]:border-danger has-[[data-slot=input-group-control][aria-invalid=true]:focus]:shadow-[0_0_0_4px_var(--danger-subtle)]",
        "has-[[data-slot=input-group-control]:disabled]:opacity-50",

        className
      )}
      {...props}
    />
  )
}

const inputGroupAddonVariants = cva(
  "flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-[length:var(--text-md)] text-ink-2 select-none [&>svg]:text-ink-3 [&>svg:not([class*='size-'])]:size-4 [&>svg]:stroke-[1.75]",
  {
    variants: {
      align: {
        "inline-start":
          "order-first pl-3 has-[>button]:ml-[-0.3rem] has-[>kbd]:ml-[-0.2rem]",
        "inline-end":
          "order-last pr-3 has-[>button]:mr-[-0.3rem] has-[>kbd]:mr-[-0.2rem]",
        "block-start":
          "order-first w-full justify-start px-3 pt-3 group-has-[>input]/input-group:pt-2.5 [.border-b]:pb-3",
        "block-end":
          "order-last w-full justify-start px-3 pb-3 group-has-[>input]/input-group:pb-2.5 [.border-t]:pt-3",
      },
    },
    defaultVariants: {
      align: "inline-start",
    },
  }
)

function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) {
          return
        }
        e.currentTarget.parentElement?.querySelector<HTMLElement>(CONTROL)?.focus()
      }}
      {...props}
    />
  )
}

const inputGroupButtonVariants = cva("shadow-none", {
  variants: {
    size: {
      xs: "h-7 gap-1 px-2.5 text-[length:var(--text-sm)] [&>svg:not([class*='size-'])]:size-3.5",
      sm: "h-(--control-sm) gap-1.5 px-3 text-[length:var(--text-sm)]",
      "icon-xs": "size-7 p-0 [&>svg:not([class*='size-'])]:size-4",
      "icon-sm": "size-(--control-sm) p-0 [&>svg:not([class*='size-'])]:size-4",
    },
  },
  defaultVariants: {
    size: "xs",
  },
})

type ShadcnVariant = "default" | "secondary" | "outline" | "ghost" | "destructive" | "link"

const VARIANT: Record<ShadcnVariant, ButtonVariant> = {
  default: "primary",
  secondary: "secondary",
  outline: "secondary",
  ghost: "quiet",
  destructive: "danger",
  link: "quiet",
}

function InputGroupButton({
  className,
  type = "button",
  variant = "ghost",
  size = "xs",
  ...props
}: Omit<React.ComponentProps<"button">, "type"> & {
  type?: "button" | "submit" | "reset"
  variant?: ShadcnVariant | ButtonVariant
} & VariantProps<typeof inputGroupButtonVariants>) {
  return (
    <Button
      type={type}
      data-size={size}
      variant={variant in VARIANT ? VARIANT[variant as ShadcnVariant] : (variant as ButtonVariant)}
      size="sm"
      className={cn(inputGroupButtonVariants({ size }), className)}
      {...props}
    />
  )
}

function InputGroupText({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "flex items-center gap-2 text-[length:var(--text-md)] text-ink-2 [&_svg]:pointer-events-none [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function InputGroupInput({
  className,
  ...props
}: React.ComponentProps<"input">) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        "h-full min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none outline-none hover:border-0 focus:shadow-none",
        className
      )}
      {...props}
    />
  )
}

function InputGroupTextarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={cn(
        "min-w-0 flex-1 resize-none rounded-none border-0 bg-transparent py-3 shadow-none outline-none focus:shadow-none",
        className
      )}
      {...props}
    />
  )
}

export {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
  InputGroupInput,
  InputGroupTextarea,
}
