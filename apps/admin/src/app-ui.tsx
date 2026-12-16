import { Slot } from '@radix-ui/react-slot'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { ComponentProps } from 'react'

export function cn(...values: ClassValue[]) { return twMerge(clsx(values)) }

export function Button({ className, asChild = false, variant = 'default', ...props }: ComponentProps<'button'> & {
  asChild?: boolean; variant?: 'default' | 'outline'
}) {
  const Component = asChild ? Slot : 'button'
  return <Component data-slot="button" className={cn(
    'inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-2 disabled:pointer-events-none disabled:opacity-50',
    variant === 'outline' ? 'border border-border bg-card text-foreground' : 'border-0 bg-primary text-primary-foreground',
    className
  )} {...props} />
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn('h-9 w-full rounded-md border border-border bg-card px-3 py-1 text-sm focus-visible:outline-2', className)} {...props} />
}

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section data-slot="card" className={cn('grid gap-4 rounded-xl border border-border bg-card p-5 text-foreground shadow-sm', className)} {...props} />
}

export function Badge({ className, ...props }: ComponentProps<'span'>) {
  return <span data-slot="badge" className={cn('inline-flex rounded-full border border-border px-2 py-0.5 text-xs font-medium', className)} {...props} />
}

export function Dialog({ open, close, side = false, children }: { open: boolean; close: () => void; side?: boolean; children: React.ReactNode }) {
  return open ? <dialog open aria-label={side ? 'Sheet' : 'Dialog'} className={cn('fixed z-40 rounded-lg border border-border bg-card p-5 shadow-lg', side ? 'inset-y-0 right-0 left-auto m-0 w-80' : 'inset-0 m-auto h-fit max-w-lg')}>
    <Button variant="outline" onClick={close}>Close</Button>{children}
  </dialog> : null
}
