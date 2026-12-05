// Input OTP: a one-time code typed into a row of boxes, each like Cohort's input. Usage: ui.shadcn.com/docs/components/input-otp
import * as React from "react"
import { cn } from "./cn"
import { OTPInput, OTPInputContext } from "input-otp"
import { MinusIcon } from "lucide-react"

function InputOTP({
  className,
  containerClassName,
  ...props
}: React.ComponentProps<typeof OTPInput> & {
  containerClassName?: string
}) {
  return (
    <OTPInput
      data-slot="input-otp"
      containerClassName={cn(
        "flex items-center gap-2 has-disabled:opacity-50",
        containerClassName
      )}
      className={cn("disabled:cursor-not-allowed", className)}
      {...props}
    />
  )
}

function InputOTPGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="input-otp-group"
      className={cn("flex items-center gap-1.5", className)}
      {...props}
    />
  )
}

function InputOTPSlot({
  index,
  className,
  ...props
}: React.ComponentProps<"div"> & {
  index: number
}) {
  const inputOTPContext = React.useContext(OTPInputContext)
  const { char, hasFakeCaret, isActive } = inputOTPContext?.slots[index] ?? {}

  return (
    <div
      data-slot="input-otp-slot"
      data-active={isActive}
      className={cn(
        "relative flex h-12 w-10 items-center justify-center rounded-(--radius) border-[1.5px] border-border bg-surface text-[length:var(--text-lg)] font-bold text-ink tabular-nums transition-[border-color,box-shadow] duration-(--duration) ease-(--ease-out) aria-invalid:border-danger data-[active=true]:z-10 data-[active=true]:border-accent data-[active=true]:shadow-[0_0_0_4px_var(--accent-subtle)] data-[active=true]:aria-invalid:border-danger data-[active=true]:aria-invalid:shadow-[0_0_0_4px_var(--danger-subtle)]",
        className
      )}
      {...props}
    >
      {char}
      {hasFakeCaret && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-5 w-0.5 animate-pulse rounded-full bg-ink" />
        </div>
      )}
    </div>
  )
}

function InputOTPSeparator({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="input-otp-separator" role="separator" className={cn("text-ink-3", className)} {...props}>
      <MinusIcon className="size-4" strokeWidth={1.75} />
    </div>
  )
}

export { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator }
