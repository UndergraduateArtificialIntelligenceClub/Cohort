// Alert dialog: a popup that asks before something can't be undone ("Delete all 3?"), a bottom sheet on phones. Usage: ui.shadcn.com/docs/components/alert-dialog
"use client"

import * as React from "react"
import { cn } from "./cn"
import { AlertDialog as AlertDialogPrimitive } from "radix-ui"

import Button from "./Button"
import type { ButtonSize, ButtonVariant } from "./buttonClass"

function AlertDialog({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

function AlertDialogTrigger({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  )
}

function AlertDialogPortal({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  )
}

function AlertDialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  return (
    <AlertDialogPrimitive.Overlay
      data-slot="alert-dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-(--scrim) backdrop-blur-[4px] data-[state=open]:animate-[fade-in_var(--duration-2)_var(--ease-out)_backwards]",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogContent({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content> & {
  size?: "default" | "sm"
}) {
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        data-size={size}
        className={cn(
          "group/alert-dialog-content fixed top-[10vh] left-1/2 z-50 grid max-h-[80vh] w-[calc(100%-2rem)] max-w-[480px] -translate-x-1/2 gap-4 overflow-y-auto overscroll-contain rounded-[var(--radius-xl)] border border-transparent bg-surface px-8 py-6 text-ink shadow-[var(--shadow-float)] outline-none data-[size=sm]:max-w-[360px] data-[size=sm]:px-6 data-[state=open]:animate-[pop-in_var(--duration-3)_var(--ease-pop)_backwards] dark:border-border",
          "max-[720px]:inset-x-0 max-[720px]:top-auto max-[720px]:bottom-0 max-[720px]:max-h-[92dvh] max-[720px]:w-full max-[720px]:max-w-none max-[720px]:translate-x-0 max-[720px]:rounded-b-none max-[720px]:border-0 max-[720px]:px-4 max-[720px]:pt-2 max-[720px]:pb-[calc(var(--space-4)+env(safe-area-inset-bottom))] max-[720px]:before:mx-auto max-[720px]:before:-mb-1 max-[720px]:before:block max-[720px]:before:h-[5px] max-[720px]:before:w-10 max-[720px]:before:rounded-full max-[720px]:before:bg-border-strong max-[720px]:data-[size=sm]:max-w-none max-[720px]:data-[size=sm]:px-4 max-[720px]:data-[state=open]:animate-[sheet-up_var(--duration-3)_cubic-bezier(0.22,1,0.36,1)_backwards]",
          className
        )}
        {...props}
      />
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "grid grid-rows-[auto_1fr] place-items-start gap-1 text-left has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] group-data-[size=sm]/alert-dialog-content:place-items-center group-data-[size=sm]/alert-dialog-content:text-center",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "mt-2 flex flex-wrap items-center justify-end gap-2 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 max-[720px]:*:h-12 max-[720px]:*:flex-1",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "font-heading text-[length:var(--text-lg)] leading-[1.3] font-extrabold tracking-[-0.01em] text-ink",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("text-[length:var(--text-md)] text-ink-2", className)}
      {...props}
    />
  )
}

function AlertDialogMedia({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "mb-2 inline-flex size-14 items-center justify-center rounded-full bg-accent-subtle text-accent *:[svg:not([class*='size-'])]:size-6",
        className
      )}
      {...props}
    />
  )
}

type ActionProps<T> = T & { variant?: ButtonVariant; size?: ButtonSize }

function AlertDialogAction({
  className,
  variant = "primary",
  size = "md",
  children,
  ...props
}: ActionProps<React.ComponentProps<typeof AlertDialogPrimitive.Action>>) {
  return (
    <AlertDialogPrimitive.Action data-slot="alert-dialog-action" {...props} asChild>
      <Button variant={variant} size={size} className={className}>
        {children}
      </Button>
    </AlertDialogPrimitive.Action>
  )
}

function AlertDialogCancel({
  className,
  variant = "quiet",
  size = "md",
  children,
  ...props
}: ActionProps<React.ComponentProps<typeof AlertDialogPrimitive.Cancel>>) {
  return (
    <AlertDialogPrimitive.Cancel data-slot="alert-dialog-cancel" {...props} asChild>
      <Button variant={variant} size={size} className={className}>
        {children}
      </Button>
    </AlertDialogPrimitive.Cancel>
  )
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
}
