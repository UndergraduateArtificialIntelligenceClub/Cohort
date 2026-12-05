// Side sheet (shadcn's Sheet): a panel that slides in from an edge of the screen, for filters or details. Usage: ui.shadcn.com/docs/components/sheet
"use client"

import * as React from "react"
import { cn } from "./cn"
import { XIcon } from "lucide-react"
import { Dialog as SideSheetPrimitive } from "radix-ui"

import IconButton from "./IconButton"

function SideSheet({ ...props }: React.ComponentProps<typeof SideSheetPrimitive.Root>) {
  return <SideSheetPrimitive.Root data-slot="sheet" {...props} />
}

function SideSheetTrigger({
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Trigger>) {
  return <SideSheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SideSheetClose({
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Close>) {
  return <SideSheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SideSheetPortal({
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Portal>) {
  return <SideSheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SideSheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Overlay>) {
  return (
    <SideSheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-(--scrim) backdrop-blur-[4px] data-[state=open]:animate-[fade-in_var(--duration-2)_var(--ease-out)_backwards]",
        className
      )}
      {...props}
    />
  )
}

function SideSheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
}) {
  return (
    <SideSheetPortal>
      <SideSheetOverlay />
      <SideSheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "fixed z-50 flex flex-col gap-4 overflow-y-auto overscroll-contain border-transparent bg-surface text-ink shadow-[var(--shadow-float)] outline-none transition-[translate,opacity] duration-(--duration-3) ease-(--ease-out) starting:opacity-0 dark:border-border",
          side === "right" &&
            "inset-y-0 right-0 h-full w-3/4 rounded-l-[var(--radius-xl)] border-l motion-safe:starting:translate-x-full sm:max-w-sm",
          side === "left" &&
            "inset-y-0 left-0 h-full w-3/4 rounded-r-[var(--radius-xl)] border-r motion-safe:starting:-translate-x-full sm:max-w-sm",
          side === "top" &&
            "inset-x-0 top-0 h-auto max-h-[92dvh] rounded-b-[var(--radius-xl)] border-b motion-safe:starting:-translate-y-full",
          side === "bottom" &&
            "inset-x-0 bottom-0 h-auto max-h-[92dvh] rounded-t-[var(--radius-xl)] border-t pb-[env(safe-area-inset-bottom)] motion-safe:starting:translate-y-full",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SideSheetPrimitive.Close asChild>
            <IconButton label="Close" className="absolute top-5 right-5">
              <XIcon size={16} strokeWidth={1.75} />
            </IconButton>
          </SideSheetPrimitive.Close>
        )}
      </SideSheetPrimitive.Content>
    </SideSheetPortal>
  )
}

function SideSheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1 px-6 pt-6 pr-14", className)}
      {...props}
    />
  )
}

function SideSheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 px-6 pb-6", className)}
      {...props}
    />
  )
}

function SideSheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Title>) {
  return (
    <SideSheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-heading text-[length:var(--text-lg)] leading-[1.3] font-extrabold tracking-[-0.01em] text-ink", className)}
      {...props}
    />
  )
}

function SideSheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SideSheetPrimitive.Description>) {
  return (
    <SideSheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-[length:var(--text-md)] text-ink-2", className)}
      {...props}
    />
  )
}

export {
  SideSheet,
  SideSheetTrigger,
  SideSheetClose,
  SideSheetContent,
  SideSheetHeader,
  SideSheetFooter,
  SideSheetTitle,
  SideSheetDescription,
}
