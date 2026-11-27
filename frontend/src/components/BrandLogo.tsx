import Image from "next/image";

/**
 * 品牌标志（纯展示，不含 hooks，可在任意服务端/客户端组件使用）
 * - 横版组合标志：zh 含「Pathway 知途」，en 仅 Pathway
 * - 纯符号：symbol-mark.png
 * 站点所有位置统一从这里取图，避免各处硬编码图形。
 */
export default function BrandLogo({
  locale = "zh",
  variant = "horizontal",
  className,
  priority = false,
}: {
  locale?: "zh" | "en";
  variant?: "horizontal" | "symbol";
  className?: string;
  priority?: boolean;
}) {
  const alt = locale === "zh" ? "Pathway 知途" : "Pathway";
  if (variant === "symbol") {
    return (
      <Image
        src="/brand/symbol-mark.png"
        alt={alt}
        width={685}
        height={722}
        priority={priority}
        className={`w-auto ${className ?? "h-8"}`}
      />
    );
  }
  const isZh = locale === "zh";
  return (
    <Image
      src={isZh ? "/brand/logo-horizontal.png" : "/brand/logo-horizontal-en.png"}
      alt={alt}
      width={isZh ? 1311 : 1002}
      height={268}
      priority={priority}
      className={`w-auto ${className ?? "h-9"}`}
    />
  );
}
