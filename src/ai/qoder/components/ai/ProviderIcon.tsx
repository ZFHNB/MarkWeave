import { getProviderIconSpec } from "../../ai/provider-icons";

export function ProviderIcon({
  id,
  size = 13,
  className,
}: {
  id: string;
  size?: number;
  className?: string;
}) {
  const spec = getProviderIconSpec(id);
  return (
    <svg
      width={size}
      height={size}
      viewBox={spec.viewBox}
      fill={spec.fill ?? "none"}
      className={className}
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      {spec.paths.map((path, index) => (
        <path
          key={index}
          d={path.d}
          fill={path.fill}
          fillRule={path.fillRule}
          stroke={path.stroke}
          strokeWidth={path.strokeWidth}
          strokeLinecap={path.strokeLinecap}
          strokeLinejoin={path.strokeLinejoin}
        />
      ))}
    </svg>
  );
}
