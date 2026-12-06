import { useAiMode, modeToneClass, type AiModeInfo } from "../../lib/aiMode";
import { cn } from "../../lib/utils";
import { ProviderIcon } from "./ProviderIcon";

export function AiModeBadge({
  info,
  short = false,
  className,
}: {
  info?: AiModeInfo;
  short?: boolean;
  className?: string;
}) {
  const current = useAiMode();
  const mode = info ?? current;
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 truncate rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-4",
        modeToneClass(mode.tone),
        className,
      )}
      title={mode.hover}
    >
      {mode.mode === "custom" && mode.providerId !== undefined ? (
        <ProviderIcon id={mode.providerId} size={12} className="shrink-0" />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            mode.mode === "unavailable"
              ? "bg-[var(--danger)]"
              : mode.mode === "local-demo"
                ? "bg-[var(--text-muted)]"
                : "bg-[var(--accent)]",
          )}
        />
      )}
      <span className="truncate">{short ? mode.compact : mode.badge}</span>
    </span>
  );
}
