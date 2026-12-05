// Navigation menu: site links in a row of pills, with frosted panels that open under them. Usage: ui.shadcn.com/docs/components/navigation-menu
import * as React from "react"
import { cva } from "class-variance-authority"
import { cn } from "./cn"
import { ChevronDownIcon } from "lucide-react"
import { NavigationMenu as NavigationMenuPrimitive } from "radix-ui"

function NavigationMenu({
  className,
  children,
  viewport = true,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Root> & {
  viewport?: boolean
}) {
  return (
    <NavigationMenuPrimitive.Root
      data-slot="navigation-menu"
      data-viewport={viewport}
      className={cn(
        "group/navigation-menu relative flex max-w-max flex-1 items-center justify-center",
        className
      )}
      {...props}
    >
      {children}
      {viewport && <NavigationMenuViewport />}
    </NavigationMenuPrimitive.Root>
  )
}

function NavigationMenuList({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.List>) {
  return (
    <NavigationMenuPrimitive.List
      data-slot="navigation-menu-list"
      className={cn(
        "group flex flex-1 list-none items-center justify-center gap-1",
        className
      )}
      {...props}
    />
  )
}

function NavigationMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Item>) {
  return (
    <NavigationMenuPrimitive.Item
      data-slot="navigation-menu-item"
      className={cn("relative", className)}
      {...props}
    />
  )
}

const navigationMenuTriggerStyle = cva(
  "group inline-flex h-(--control) w-max cursor-pointer items-center justify-center rounded-full px-4 text-[length:var(--text-md)] font-bold text-ink-2 transition-[background-color,color,scale] duration-(--duration) ease-(--ease-out) hover:bg-subtle hover:text-ink active:scale-96 disabled:pointer-events-none disabled:text-ink-3 data-[active]:text-ink data-[state=open]:bg-subtle data-[state=open]:text-ink"
)

function NavigationMenuTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Trigger>) {
  return (
    <NavigationMenuPrimitive.Trigger
      data-slot="navigation-menu-trigger"
      className={cn(navigationMenuTriggerStyle(), "group", className)}
      {...props}
    >
      {children}{" "}
      <ChevronDownIcon
        strokeWidth={1.75}
        className="relative top-[1px] ml-1 size-4 transition duration-(--duration-2) group-data-[state=open]:rotate-180"
        aria-hidden="true"
      />
    </NavigationMenuPrimitive.Trigger>
  )
}

function NavigationMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Content>) {
  return (
    <NavigationMenuPrimitive.Content
      data-slot="navigation-menu-content"
      className={cn(
        "top-0 left-0 w-full p-2 data-[motion^=from-]:animate-[fade-in_var(--duration-2)_var(--ease-out)_backwards] md:absolute md:w-auto",
        "group-data-[viewport=false]/navigation-menu:top-full group-data-[viewport=false]/navigation-menu:mt-2 group-data-[viewport=false]/navigation-menu:overflow-hidden group-data-[viewport=false]/navigation-menu:rounded-[var(--radius-lg)] group-data-[viewport=false]/navigation-menu:border group-data-[viewport=false]/navigation-menu:border-[color-mix(in_srgb,var(--border)_70%,transparent)] group-data-[viewport=false]/navigation-menu:bg-[color-mix(in_srgb,var(--surface)_72%,transparent)] group-data-[viewport=false]/navigation-menu:text-ink group-data-[viewport=false]/navigation-menu:shadow-[var(--glass-edge),var(--shadow-float)] group-data-[viewport=false]/navigation-menu:backdrop-blur-[20px] group-data-[viewport=false]/navigation-menu:backdrop-saturate-180 group-data-[viewport=false]/navigation-menu:data-[state=open]:animate-[pop-in_var(--duration-2)_var(--ease-out)_backwards]",
        className
      )}
      {...props}
    />
  )
}

function NavigationMenuViewport({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Viewport>) {
  return (
    <div
      className={cn(
        "absolute top-full left-0 isolate z-50 flex justify-center"
      )}
    >
      <NavigationMenuPrimitive.Viewport
        data-slot="navigation-menu-viewport"
        className={cn(
          "relative mt-2 h-[var(--radix-navigation-menu-viewport-height)] w-full origin-top overflow-hidden rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--border)_70%,transparent)] bg-[color-mix(in_srgb,var(--surface)_72%,transparent)] text-ink shadow-[var(--glass-edge),var(--shadow-float)] backdrop-blur-[20px] backdrop-saturate-180 transition-[width,height] duration-(--duration-2) ease-(--ease-out) data-[state=open]:animate-[pop-in_var(--duration-2)_var(--ease-out)_backwards] md:w-[var(--radix-navigation-menu-viewport-width)]",
          className
        )}
        {...props}
      />
    </div>
  )
}

function NavigationMenuLink({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Link>) {
  return (
    <NavigationMenuPrimitive.Link
      data-slot="navigation-menu-link"
      className={cn(
        "flex flex-col gap-1 rounded-[var(--radius)] px-3 py-2.5 text-[length:var(--text-md)] text-ink transition-colors duration-(--duration) hover:bg-subtle data-[active]:bg-accent-subtle data-[active]:hover:bg-accent-subtle [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-ink-2",
        className
      )}
      {...props}
    />
  )
}

function NavigationMenuIndicator({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Indicator>) {
  return (
    <NavigationMenuPrimitive.Indicator
      data-slot="navigation-menu-indicator"
      className={cn(
        "top-full z-[1] flex h-2 items-end justify-center overflow-hidden data-[state=visible]:animate-[fade-in_var(--duration)_var(--ease-out)_backwards]",
        className
      )}
      {...props}
    >
      <div className="relative top-[60%] size-2.5 rotate-45 rounded-tl-[3px] bg-surface" />
    </NavigationMenuPrimitive.Indicator>
  )
}

export {
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuContent,
  NavigationMenuTrigger,
  NavigationMenuLink,
  NavigationMenuIndicator,
  NavigationMenuViewport,
  navigationMenuTriggerStyle,
}
