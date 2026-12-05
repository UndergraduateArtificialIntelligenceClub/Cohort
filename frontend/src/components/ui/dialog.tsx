// Dialog: a popup with a question or a short form, the same as Cohort's .modal (a bottom sheet on phones). Usage: ui.shadcn.com/docs/components/dialog
import * as React from "react"
import { cn } from "./cn"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"

import Button from "./Button"
import IconButton from "./IconButton"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-(--scrim) backdrop-blur-[4px] data-[state=open]:animate-[fade-in_var(--duration-2)_var(--ease-out)_backwards]",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed top-[10vh] left-1/2 z-50 grid max-h-[80vh] w-[calc(100%-2rem)] max-w-[520px] -translate-x-1/2 gap-4 overflow-y-auto overscroll-contain rounded-[var(--radius-xl)] border border-transparent bg-surface px-8 py-6 text-ink shadow-[var(--shadow-float)] outline-none data-[state=open]:animate-[pop-in_var(--duration-3)_var(--ease-pop)_backwards] dark:border-border",
          "max-[720px]:inset-x-0 max-[720px]:top-auto max-[720px]:bottom-0 max-[720px]:max-h-[92dvh] max-[720px]:w-full max-[720px]:max-w-none max-[720px]:translate-x-0 max-[720px]:rounded-b-none max-[720px]:border-0 max-[720px]:px-4 max-[720px]:pt-2 max-[720px]:pb-[calc(var(--space-4)+env(safe-area-inset-bottom))] max-[720px]:before:mx-auto max-[720px]:before:-mb-1 max-[720px]:before:block max-[720px]:before:h-[5px] max-[720px]:before:w-10 max-[720px]:before:rounded-full max-[720px]:before:bg-border-strong max-[720px]:data-[state=open]:animate-[sheet-up_var(--duration-3)_cubic-bezier(0.22,1,0.36,1)_backwards]",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <IconButton label="Close" className="absolute top-5 right-5 max-[720px]:top-4 max-[720px]:right-3">
              <XIcon size={16} strokeWidth={1.75} />
            </IconButton>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1 pr-8 text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "mt-2 flex flex-wrap items-center justify-end gap-2 max-[720px]:*:h-12 max-[720px]:*:flex-1",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button>Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-[length:var(--text-lg)] leading-[1.3] font-extrabold tracking-[-0.01em] text-ink", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-[length:var(--text-md)] text-ink-2", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
