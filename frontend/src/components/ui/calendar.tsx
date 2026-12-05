// Calendar: a month grid to pick a day or a range, like the When picker (today in a lime ring, the picked day a lime
// bead). Usage: ui.shadcn.com/docs/components/calendar
import * as React from "react"
import { cn } from "./cn"
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react"
import {
  DayPicker,
  getDefaultClassNames,
  type DayButton,
} from "react-day-picker"

import { iconButtonClass } from "./buttonClass"

type NavVariant = "ghost" | "outline" | "secondary" | "default"

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  captionLayout = "label",
  buttonVariant = "ghost",
  formatters,
  components,
  ...props
}: React.ComponentProps<typeof DayPicker> & {
  buttonVariant?: NavVariant
}) {
  const defaultClassNames = getDefaultClassNames()
  const navButton = iconButtonClass({
    variant: buttonVariant === "ghost" ? "plain" : "raised",
    className:
      "size-(--nav-size) p-0 select-none aria-disabled:pointer-events-none aria-disabled:opacity-40",
  })

  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn(
        "group/calendar bg-background p-3 [--cell-size:--spacing(10)] [--nav-size:--spacing(8)] [[data-slot=card-content]_&]:bg-transparent [[data-slot=popover-content]_&]:bg-transparent",
        String.raw`rtl:**:[.rdp-button\_next>svg]:rotate-180`,
        String.raw`rtl:**:[.rdp-button\_previous>svg]:rotate-180`,
        className
      )}
      captionLayout={captionLayout}
      formatters={{
        formatMonthDropdown: (date) =>
          date.toLocaleString("default", { month: "short" }),
        ...formatters,
      }}
      classNames={{
        root: cn("w-fit", defaultClassNames.root),
        months: cn(
          "relative flex flex-col gap-6 md:flex-row",
          defaultClassNames.months
        ),
        month: cn("flex w-full flex-col gap-1", defaultClassNames.month),
        nav: cn(
          "absolute inset-x-0 top-0 flex h-(--cell-size) w-full items-center justify-end gap-0.5",
          defaultClassNames.nav
        ),
        button_previous: cn(navButton, defaultClassNames.button_previous),
        button_next: cn(navButton, defaultClassNames.button_next),
        month_caption: cn(
          "flex h-(--cell-size) w-full items-center justify-start pr-[calc(var(--nav-size)*2+--spacing(1))] pl-1.5",
          defaultClassNames.month_caption
        ),
        dropdowns: cn(
          "flex h-(--cell-size) w-full items-center justify-start gap-1",
          defaultClassNames.dropdowns
        ),
        dropdown_root: cn(
          "relative rounded-full transition-colors duration-(--duration) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent hover:bg-subtle",
          defaultClassNames.dropdown_root
        ),
        dropdown: cn(
          "absolute inset-0 cursor-pointer bg-surface opacity-0",
          defaultClassNames.dropdown
        ),
        caption_label: cn(
          "font-extrabold text-ink select-none",
          captionLayout === "label"
            ? "text-[length:var(--text-md)]"
            : "flex h-8 items-center gap-1 rounded-full pr-2 pl-2.5 text-[length:var(--text-md)] [&>svg]:size-3.5 [&>svg]:text-ink-3",
          defaultClassNames.caption_label
        ),
        month_grid: cn("w-full border-collapse", defaultClassNames.month_grid),
        weekdays: cn("flex", defaultClassNames.weekdays),
        weekday: cn(
          "flex-1 pb-1 text-[12px] font-extrabold text-ink-3 select-none",
          defaultClassNames.weekday
        ),
        week: cn("mt-0.5 flex w-full", defaultClassNames.week),
        week_number_header: cn(
          "w-(--cell-size) select-none",
          defaultClassNames.week_number_header
        ),
        week_number: cn(
          "text-[12px] font-bold text-ink-3 select-none",
          defaultClassNames.week_number
        ),
        day: cn(
          "group/day relative aspect-square h-full w-full p-0 text-center select-none",
          defaultClassNames.day
        ),
        range_start: cn(
          "rounded-l-full bg-subtle",
          defaultClassNames.range_start
        ),
        range_middle: cn("rounded-none", defaultClassNames.range_middle),
        range_end: cn("rounded-r-full bg-subtle", defaultClassNames.range_end),
        today: cn(defaultClassNames.today),
        outside: cn("text-ink-3", defaultClassNames.outside),
        disabled: cn("text-ink-3 opacity-50", defaultClassNames.disabled),
        hidden: cn("invisible", defaultClassNames.hidden),
        ...classNames,
      }}
      components={{
        Root: ({ className, rootRef, ...props }) => {
          return (
            <div
              data-slot="calendar"
              ref={rootRef}
              className={cn(className)}
              {...props}
            />
          )
        },
        Chevron: ({ className, orientation, ...props }) => {
          if (orientation === "left") {
            return (
              <ChevronLeftIcon className={cn("size-[18px]", className)} strokeWidth={1.75} {...props} />
            )
          }

          if (orientation === "right") {
            return (
              <ChevronRightIcon
                className={cn("size-[18px]", className)}
                strokeWidth={1.75}
                {...props}
              />
            )
          }

          return (
            <ChevronDownIcon className={cn("size-4", className)} strokeWidth={1.75} {...props} />
          )
        },
        DayButton: CalendarDayButton,
        WeekNumber: ({ children, ...props }) => {
          return (
            <td {...props}>
              <div className="flex size-(--cell-size) items-center justify-center text-center">
                {children}
              </div>
            </td>
          )
        },
        ...components,
      }}
      {...props}
    />
  )
}

function CalendarDayButton({
  className,
  day,
  modifiers,
  ...props
}: React.ComponentProps<typeof DayButton>) {
  const defaultClassNames = getDefaultClassNames()

  const ref = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (modifiers.focused) ref.current?.focus()
  }, [modifiers.focused])

  const inRange = modifiers.range_start || modifiers.range_end || modifiers.range_middle

  return (
    <button
      ref={ref}
      type="button"
      data-day={day.date.toLocaleDateString()}
      data-today={modifiers.today && !modifiers.selected}
      data-selected-single={modifiers.selected && !inRange}
      data-range-start={modifiers.range_start}
      data-range-end={modifiers.range_end}
      data-range-middle={modifiers.range_middle}
      className={cn(
        "flex aspect-square size-auto w-full min-w-(--cell-size) cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[15px] leading-none font-extrabold text-inherit tabular-nums transition-[background-color,box-shadow,color,scale] duration-(--duration) ease-(--ease-out) [&:not([data-selected-single=true],[data-range-start=true],[data-range-end=true],:disabled):hover]:bg-subtle active:scale-[0.96] disabled:cursor-not-allowed",
        "data-[today=true]:text-accent data-[today=true]:shadow-[inset_0_0_0_2px_var(--brand)]",
        "data-[range-middle=true]:rounded-none data-[range-middle=true]:bg-subtle data-[range-middle=true]:text-ink data-[range-middle=true]:active:scale-100",
        "data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground data-[selected-single=true]:shadow-[var(--glass-edge-lime-sm),var(--glass-lift-sm)]",
        "data-[range-start=true]:bg-primary data-[range-start=true]:text-primary-foreground data-[range-start=true]:shadow-[var(--glass-edge-lime-sm),var(--glass-lift-sm)]",
        "data-[range-end=true]:bg-primary data-[range-end=true]:text-primary-foreground data-[range-end=true]:shadow-[var(--glass-edge-lime-sm),var(--glass-lift-sm)]",
        "[&>span]:text-xs [&>span]:opacity-70",
        defaultClassNames.day,
        className
      )}
      {...props}
    />
  )
}

export { Calendar, CalendarDayButton }
