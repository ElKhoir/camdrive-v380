import React from 'react';
import { cn } from '@/lib/utils';

interface ShimmerButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  shimmerColor?: string;
  background?: string;
}

export function ShimmerButton({
  shimmerColor = '#34d399',
  background = 'linear-gradient(180deg, #059669 0%, #047857 100%)',
  className,
  children,
  ...props
}: ShimmerButtonProps) {
  return (
    <button
      style={
        {
          '--speed': '2.8s',
          '--shimmer-color': shimmerColor,
          background,
        } as React.CSSProperties
      }
      className={cn(
        'group relative inline-flex cursor-pointer items-center justify-center gap-2 overflow-hidden whitespace-nowrap rounded-xl border border-emerald-400/25 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_0_24px_-6px_rgba(16,185,129,0.55)] transition-all duration-200 hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    >
      <span
        className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-1000 group-hover:translate-x-full"
        aria-hidden="true"
      />
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </button>
  );
}
