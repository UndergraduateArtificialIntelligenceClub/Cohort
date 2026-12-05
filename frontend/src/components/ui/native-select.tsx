// Native select: the phone's own picker, in Cohort's input box. Prefer it on forms phones fill in. Usage: ui.shadcn.com/docs/components/native-select
import * as React from "react"
import { cn } from "./cn"
import { ChevronDownIcon } from "lucide-react"

function NativeSelect({
  className,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"select">, "size"> & { size?: "sm" | "default" }) {
  return (
    <div
      className="group/native-select relative w-fit has-[select:disabled]:opacity-50"
      data-slot="native-select-wrapper"
    >
      <select
        data-slot="native-select"
        data-size={size}
        className={cn(
          "input min-w-0 cursor-pointer appearance-none pr-10 disabled:cursor-not-allowed data-[size=sm]:h-(--control-sm) data-[size=sm]:rounded-(--radius-sm) data-[size=sm]:pl-2.5 data-[size=sm]:text-[length:var(--text-sm)]",
          "aria-invalid:border-danger aria-invalid:focus:shadow-[0_0_0_4px_var(--danger-subtle)]",
          className
        )}
        {...props}
      />
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-3 select-none"
        strokeWidth={1.75}
        aria-hidden="true"
        data-slot="native-select-icon"
      />
    </div>
  )
}

function NativeSelectOption({
  className,
  ...props
}: React.ComponentProps<"option">) {
  return (
    <option
      data-slot="native-select-option"
      className={cn("bg-surface text-ink", className)}
      {...props}
    />
  )
}

function NativeSelectOptGroup({
  className,
  ...props
}: React.ComponentProps<"optgroup">) {
  return (
    <optgroup
      data-slot="native-select-optgroup"
      className={cn("bg-surface text-ink", className)}
      {...props}
    />
  )
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption }
