import React, { useState } from "react";

export interface AssetSlotProps {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
  className?: string;
  style?: React.CSSProperties;
  fallback?: React.ReactNode;
}

export const AssetSlot: React.FC<AssetSlotProps> = React.memo(
  ({ src, alt = "", width, height, className, style, fallback = null }) => {
    const [failed, setFailed] = useState(false);

    if (!src || failed) {
      return <>{fallback}</>;
    }

    return (
      <img
        src={src}
        alt={alt}
        width={width}
        height={height}
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
        className={className}
        style={style}
      />
    );
  },
);
AssetSlot.displayName = "AssetSlot";
