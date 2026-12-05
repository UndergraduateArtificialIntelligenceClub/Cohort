// Bubble: one chat message, like study buddy's. default is mine (lime), secondary is theirs (grey).
// Usage: ui.shadcn.com/docs/components/bubble

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "./cn"
import { Slot } from "radix-ui"

function BubbleGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="bubble-group"
      className={cn("flex w-full min-w-0 flex-col gap-0.5", className)}
      {...props}
    />
  )
}

const bubbleVariants = cva(
  "group/bubble relative flex w-fit max-w-[80%] min-w-0 flex-col gap-1 group-data-[align=end]/message:self-end data-[align=end]:self-end data-[variant=ghost]:max-w-full [[data-slot=bubble-group]>&:not(:first-child):not([data-align=end]):not([data-slot=message][data-align=end]_*)>[data-slot=bubble-content]]:rounded-tl-[6px] [[data-slot=bubble-group]>&:not(:last-child):not([data-align=end]):not([data-slot=message][data-align=end]_*)>[data-slot=bubble-content]]:rounded-bl-[6px] [[data-slot=bubble-group]>&:not(:first-child):is([data-align=end],[data-slot=message][data-align=end]_*)>[data-slot=bubble-content]]:rounded-tr-[6px] [[data-slot=bubble-group]>&:not(:last-child):is([data-align=end],[data-slot=message][data-align=end]_*)>[data-slot=bubble-content]]:rounded-br-[6px]",
  {
    variants: {
      variant: {
        default:
          "*:data-[slot=bubble-content]:bg-primary *:data-[slot=bubble-content]:text-primary-foreground *:data-[slot=bubble-content]:shadow-[var(--glass-edge-lime)] [&>[data-slot=bubble-content]:is(button,a):hover]:bg-(--brand-hover)",
        secondary:
          "*:data-[slot=bubble-content]:bg-subtle *:data-[slot=bubble-content]:text-ink *:data-[slot=bubble-content]:shadow-[var(--glass-edge-soft)] [&>[data-slot=bubble-content]:is(button,a):hover]:bg-border",
        muted:
          "*:data-[slot=bubble-content]:bg-subtle *:data-[slot=bubble-content]:text-ink-2 *:data-[slot=bubble-content]:shadow-[var(--glass-edge-soft)] [&>[data-slot=bubble-content]:is(button,a):hover]:bg-border",
        tinted:
          "*:data-[slot=bubble-content]:bg-accent-subtle *:data-[slot=bubble-content]:text-ink *:data-[slot=bubble-content]:shadow-[var(--glass-edge-soft)] [&>[data-slot=bubble-content]:is(button,a):hover]:bg-[color-mix(in_srgb,var(--accent-subtle),var(--ink)_5%)]",
        outline:
          "*:data-[slot=bubble-content]:border-border *:data-[slot=bubble-content]:bg-surface *:data-[slot=bubble-content]:text-ink [&>[data-slot=bubble-content]:is(button,a):hover]:bg-subtle",
        ghost:
          "border-none *:data-[slot=bubble-content]:rounded-none *:data-[slot=bubble-content]:bg-transparent *:data-[slot=bubble-content]:p-0 *:data-[slot=bubble-content]:text-ink [&>[data-slot=bubble-content]:is(button,a):hover]:bg-subtle",
        destructive:
          "*:data-[slot=bubble-content]:bg-danger-subtle *:data-[slot=bubble-content]:text-danger [&>[data-slot=bubble-content]:is(button,a):hover]:bg-[color-mix(in_srgb,var(--danger-subtle),var(--danger)_10%)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Bubble({
  variant = "default",
  align = "start",
  className,
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof bubbleVariants> & {
    align?: "start" | "end"
  }) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      data-align={align}
      className={cn(bubbleVariants({ variant }), className)}
      {...props}
    />
  )
}

function BubbleContent({
  asChild = false,
  className,
  ...props
}: React.ComponentProps<"div"> & {
  asChild?: boolean
}) {
  const Comp = asChild ? Slot.Root : "div"

  return (
    <Comp
      data-slot="bubble-content"
      className={cn(
        "w-fit max-w-full min-w-0 overflow-hidden rounded-[20px] border-[1.5px] border-transparent px-3.5 py-2 text-[15px] leading-[1.4] whitespace-pre-wrap wrap-anywhere group-data-[align=end]/bubble:self-end [button]:cursor-pointer [button]:text-left [button]:font-[inherit] [button,a]:no-underline [button,a]:transition-colors [button,a]:duration-(--duration) [button,a]:focus-visible:rounded-[20px]",
        className
      )}
      {...props}
    />
  )
}

const bubbleReactionsVariants = cva(
  "absolute z-10 flex w-fit shrink-0 items-center justify-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[13px] font-bold text-ink-2 tabular-nums shadow-[var(--glass-edge-sm),var(--glass-lift-sm),0_0_0_2px_var(--bg)] has-[button]:p-0",
  {
    variants: {
      side: {
        top: "top-0 -translate-y-3/4",
        bottom: "bottom-0 translate-y-3/4",
      },
      align: {
        start: "left-3",
        end: "right-3",
      },
    },
    defaultVariants: {
      side: "bottom",
      align: "end",
    },
  }
)

function BubbleReactions({
  side = "bottom",
  align = "end",
  className,
  ...props
}: React.ComponentProps<"div"> & {
  align?: "start" | "end"
  side?: "top" | "bottom"
}) {
  return (
    <div
      data-slot="bubble-reactions"
      data-align={align}
      data-side={side}
      className={cn(bubbleReactionsVariants({ side, align }), className)}
      {...props}
    />
  )
}

export { BubbleGroup, Bubble, BubbleContent, BubbleReactions }
