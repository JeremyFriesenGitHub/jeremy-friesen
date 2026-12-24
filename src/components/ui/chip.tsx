import { cn } from "~/lib/utils";

interface ChipProps {
  children: React.ReactNode;
  className?: string;
}

export function Chip({ children, className }: ChipProps) {
  return (
    <span
      className={cn(
        "glass-pane inline-flex items-center gap-1.5 rounded-full px-2.5 py-[0.3125rem] text-xs leading-none font-medium whitespace-nowrap text-muted-foreground tabular-nums glass-pill",
        className,
      )}
    >
      {children}
    </span>
  );
}
