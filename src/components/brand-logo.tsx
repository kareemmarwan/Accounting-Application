import Image from "next/image";

export function BrandLogo({
  size = 36,
  withName = false,
  nameClass = "text-sm font-bold leading-tight",
  variant = "mark"
}: {
  size?: number;
  withName?: boolean;
  nameClass?: string;
  variant?: "mark" | "full";
}) {
  if (variant === "full") {
    return (
      <Image
        src="/icons/logo.png"
        alt="Fatora"
        width={size}
        height={size}
        priority
      />
    );
  }
  return (
    <span className="flex items-center gap-2.5">
      <span
        className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary"
        style={{ width: size, height: size }}
      >
        <Image
          src="/icons/icon-192.png"
          alt="Fatora"
          width={size}
          height={size}
          className="h-full w-full object-cover"
          priority={size >= 36}
        />
      </span>
      {withName && (
        <span className={nameClass} dir="ltr">
          Fatora
        </span>
      )}
    </span>
  );
}
