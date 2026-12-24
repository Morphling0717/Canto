import React, { useState } from "react";

export interface AvatarProps {
  name: string;
  avatarUrl?: string;
  frameUrl?: string;
  sizePx?: number;
  ringColor?: string;
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = React.memo(
  ({ name, avatarUrl, frameUrl, sizePx = 22, ringColor, className }) => {
    const [imgFailed, setImgFailed] = useState(false);
    const initial = (name.trim()[0] || "观").toUpperCase();

    return (
      <span
        className={`canto-avatar-primitive ${className ?? ""}`.trim()}
        style={{
          position: "relative",
          display: "inline-grid",
          placeItems: "center",
          width: `${sizePx}px`,
          height: `${sizePx}px`,
          flexShrink: 0,
          borderRadius: "50%",
          boxSizing: "border-box",
          border: !frameUrl && ringColor ? `1.5px solid ${ringColor}` : undefined,
        }}
      >
        {avatarUrl && !imgFailed ? (
          <img
            src={avatarUrl}
            alt=""
            width={sizePx}
            height={sizePx}
            onError={() => setImgFailed(true)}
            style={{
              width: frameUrl ? "78%" : "100%",
              height: frameUrl ? "78%" : "100%",
              borderRadius: "50%",
              objectFit: "cover",
              display: "block",
            }}
          />
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: frameUrl ? "78%" : "100%",
              height: frameUrl ? "78%" : "100%",
              borderRadius: "50%",
              display: "grid",
              placeItems: "center",
              fontSize: `${Math.round(sizePx * 0.44)}px`,
              fontWeight: 700,
              color: "#f8fafc",
              background: "linear-gradient(135deg, rgba(124,58,237,0.84), rgba(56,189,248,0.78))",
            }}
          >
            {initial}
          </span>
        )}
        {frameUrl && (
          <img
            src={frameUrl}
            alt=""
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "contain",
              pointerEvents: "none",
            }}
          />
        )}
      </span>
    );
  },
);
Avatar.displayName = "Avatar";
