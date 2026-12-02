import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { cn } from "../../lib/utils";

interface PanelResizerProps {
  panel: "sidebar" | "ai";
  edge: "left" | "right";
  value: number;
  min: number;
  max: number;
  onChange: (width: number) => void;
  label: string;
}

function clampWidth(width: number, min: number, max: number): number {
  return Math.round(Math.min(Math.max(width, min), Math.max(min, max)));
}

export function PanelResizer({
  panel,
  edge,
  value,
  min,
  max,
  onChange,
  label,
}: PanelResizerProps) {
  const dragging = useRef(false);
  const start = useRef({ x: 0, width: value });

  useEffect(() => () => document.body.classList.remove("panel-resizing"), []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragging.current = true;
    start.current = { x: event.clientX, width: value };
    event.currentTarget.setPointerCapture(event.pointerId);
    document.body.classList.add("panel-resizing");
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const delta = event.clientX - start.current.x;
    const next =
      edge === "right"
        ? start.current.width + delta
        : start.current.width - delta;
    onChange(clampWidth(next, min, max));
  };

  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    document.body.classList.remove("panel-resizing");
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 16;
    const grow =
      (event.key === "ArrowRight" && edge === "right") ||
      (event.key === "ArrowLeft" && edge === "left");
    onChange(clampWidth(value + (grow ? step : -step), min, max));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={Math.max(min, Math.round(max))}
      tabIndex={0}
      data-panel={panel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onKeyDown={onKeyDown}
      className={cn("panel-resizer", `panel-resizer-${edge}`)}
    />
  );
}
