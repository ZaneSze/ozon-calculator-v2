import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ring-offset-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "border border-primary/80 bg-primary text-primary-foreground shadow-sm font-semibold hover:bg-primary/90",
        destructive:
          "border border-destructive/80 bg-destructive text-destructive-foreground shadow-sm font-semibold hover:bg-destructive/90",
        outline:
          "border-[1.5px] border-slate-400/80 dark:border-slate-500 bg-card text-foreground shadow-xs font-semibold hover:border-primary hover:bg-accent hover:text-primary",
        secondary:
          "border border-border bg-secondary text-secondary-foreground font-semibold hover:bg-secondary/80",
        tint:
          "border-[1.5px] border-primary/40 bg-accent text-primary shadow-xs font-semibold hover:bg-primary/15",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        segmented:
          "border border-transparent bg-transparent text-muted-foreground font-semibold hover:bg-card/80 hover:text-foreground data-[active=true]:border-primary/80 data-[active=true]:bg-primary data-[active=true]:text-primary-foreground data-[active=true]:shadow-sm",
        successSoft:
          "border-[1.5px] border-emerald-300 bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100",
        dangerSoft:
          "border-[1.5px] border-red-300 bg-red-50 text-red-700 font-semibold hover:bg-red-100",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        xs: "h-7 rounded-md px-2 text-xs",
        compact: "h-8 rounded-md px-2.5 text-xs",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
        iconXs: "h-7 w-7",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
