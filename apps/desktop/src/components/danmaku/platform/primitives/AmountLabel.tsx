import React from "react";
import type { MonetaryInfo } from "../eventContract";

export interface AmountLabelProps {
  money: MonetaryInfo;
  className?: string;
  style?: React.CSSProperties;
  prefix?: string;
  showTrustSuffix?: boolean;
}

export const AmountLabel: React.FC<AmountLabelProps> = React.memo(
  ({ money, className, style, prefix = "", showTrustSuffix = false }) => {
    const label =
      money.status === "estimated" && !money.displayText.includes("约")
        ? `约 ${money.displayText}`
        : money.displayText;

    const suffix =
      showTrustSuffix && money.status === "estimated" && !money.displayText.includes("钻")
        ? " (估算)"
        : showTrustSuffix && money.status === "unsupported"
          ? " (未支持币种)"
          : "";

    return (
      <span
        data-money-status={money.status}
        data-price-level={money.priceLevel ?? 0}
        className={className}
        style={style}
      >
        {prefix}
        {label}
        {suffix}
      </span>
    );
  },
);
AmountLabel.displayName = "AmountLabel";
