// Command: a search box with a list of results under it, like Cohort's ⌘K menu (the highlighted row is lime). Usage: ui.shadcn.com/docs/components/command
import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { cn } from "./cn"
import { SearchIcon } from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./dialog"

function Command({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-[var(--radius-lg)] bg-surface text-ink",
        className
      )}
      {...props}
    />
  )
}

function CommandDialog({
  title = "Search",
  description = "Search for a command to run",
  children,
  className,
  showCloseButton = false,
  ...props
}: React.ComponentProps<typeof Dialog> & {
  title?: string
  description?: string
  className?: string
  showCloseButton?: boolean
}) {
  return (
    <Dialog {...props}>
      <DialogHeader className="sr-only">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogContent
        className={cn(
          "top-[12vh] block max-h-[min(560px,76vh)] max-w-[640px] overflow-hidden border-transparent bg-[color-mix(in_srgb,var(--surface)_88%,transparent)] p-0 shadow-[var(--glass-edge),var(--shadow-float)] backdrop-blur-[18px] backdrop-saturate-180 dark:border-transparent",
          "max-[720px]:top-0 max-[720px]:bottom-auto max-[720px]:max-h-[85dvh] max-[720px]:rounded-t-none max-[720px]:rounded-b-[var(--radius-xl)] max-[720px]:p-0 max-[720px]:pt-[env(safe-area-inset-top)] max-[720px]:before:hidden max-[720px]:data-[state=open]:animate-[cmdk-sheet_var(--duration-3)_cubic-bezier(0.22,1,0.36,1)_backwards]",
          className
        )}
        showCloseButton={showCloseButton}
      >
        <Command className="rounded-none bg-transparent **:data-[slot=command-input-wrapper]:py-4 **:data-[slot=command-input-wrapper]:pl-5 **:data-[slot=command-input]:text-[length:var(--text-lg)] **:data-[slot=command-list]:max-h-[min(480px,calc(76vh-66px))]">
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  )
}

function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="flex items-center gap-3 border-b border-border px-4 py-2"
    >
      <SearchIcon className="size-5 shrink-0 text-ink-3" strokeWidth={1.75} />
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "flex h-8 w-full min-w-0 bg-transparent text-[length:var(--text-md)] font-semibold text-ink placeholder:font-medium placeholder:text-ink-3 focus-visible:outline-none disabled:cursor-not-allowed disabled:text-ink-3",
          className
        )}
        {...props}
      />
    </div>
  )
}

function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "max-h-[300px] scroll-py-2 overflow-x-hidden overflow-y-auto overscroll-contain px-2 pt-1 pb-3 [scrollbar-width:thin]",
        className
      )}
      {...props}
    />
  )
}

function CommandEmpty({
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className="px-5 py-8 text-center text-ink-2"
      {...props}
    />
  )
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden text-ink [&_[cmdk-group-heading]]:px-4 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[length:var(--text-sm)] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:text-ink-3",
        className
      )}
      {...props}
    />
  )
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn("mx-4 my-2 h-px bg-border", className)}
      {...props}
    />
  )
}

function CommandItem({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex min-h-11 cursor-pointer items-center gap-3 rounded-[var(--radius)] px-4 py-2 font-semibold text-ink outline-hidden transition-[scale,color] duration-(--duration) ease-(--ease-out) select-none active:scale-96 data-[disabled=true]:pointer-events-none data-[disabled=true]:text-ink-3 data-[selected=true]:bg-primary data-[selected=true]:text-primary-foreground data-[selected=true]:shadow-[var(--glass-edge-lime)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-ink-3 data-[selected=true]:[&_svg:not([class*='text-'])]:text-primary-foreground",
        className
      )}
      {...props}
    />
  )
}

function CommandShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        "ml-auto pl-4 text-[length:var(--text-sm)] font-medium text-ink-3 tabular-nums group-data-[selected=true]/command-item:text-[color-mix(in_srgb,var(--on-brand)_80%,var(--brand))]",
        className
      )}
      {...props}
    />
  )
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
}
