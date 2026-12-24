import type { StageMediaFxItem, VapInfo, VapSrcDescriptor } from "./vapTypes";

const CJK_FONT_STACK = '"PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", sans-serif';

interface GuardTierPalette {
  bgStart: string;
  bgMid: string;
  bgEnd: string;
  borderOuter: string;
  borderInner: string;
  badgeText: string;
  nameGlow: string;
  roleLabel: string;
  accentStar: string;
}

function paletteForGuardLevel(level: 0 | 1 | 2 | 3): GuardTierPalette {
  if (level === 1) {
    return {
      bgStart: "rgba(92, 18, 38, 0.92)",
      bgMid: "rgba(148, 32, 54, 0.90)",
      bgEnd: "rgba(98, 22, 42, 0.92)",
      borderOuter: "#fde68a",
      borderInner: "rgba(251, 191, 36, 0.55)",
      badgeText: "#fef08a",
      nameGlow: "rgba(251, 191, 36, 0.65)",
      roleLabel: "总督",
      accentStar: "#fde68a",
    };
  }
  if (level === 2) {
    return {
      bgStart: "rgba(56, 24, 96, 0.92)",
      bgMid: "rgba(92, 42, 148, 0.90)",
      bgEnd: "rgba(58, 26, 102, 0.92)",
      borderOuter: "#e9d5ff",
      borderInner: "rgba(216, 180, 254, 0.55)",
      badgeText: "#f5d0fe",
      nameGlow: "rgba(192, 132, 252, 0.65)",
      roleLabel: "提督",
      accentStar: "#f0abfc",
    };
  }
  return {
    bgStart: "rgba(14, 42, 92, 0.92)",
    bgMid: "rgba(26, 72, 142, 0.90)",
    bgEnd: "rgba(16, 48, 102, 0.92)",
    borderOuter: "#bae6fd",
    borderInner: "rgba(125, 211, 252, 0.55)",
    badgeText: "#e0f2fe",
    nameGlow: "rgba(56, 189, 248, 0.65)",
    roleLabel: "舰长",
    accentStar: "#7dd3fc",
  };
}

function loadSafeCorsImage(url: string, timeoutMs = 1800): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const finish = (res: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawSparkleStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  color: string,
) {
  const innerR = outerR * 0.34;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Split text into 2 balanced lines (respecting spaces when available, otherwise balanced CJK split)
 * so ultra-long usernames or gift names NEVER clip off the canvas edge and NEVER use ellipsis (`...`).
 */
function splitIntoTwoBalancedLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): [string, string] {
  const chars = Array.from(text);
  if (chars.length <= 2) return [text, ""];
  let bestSplit = Math.ceil(chars.length / 2);
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 1; i < chars.length; i++) {
    const left = chars.slice(0, i).join("").trimEnd();
    const right = chars.slice(i).join("").trimStart();
    if (!left || !right) continue;
    const lw = ctx.measureText(left).width;
    const rw = ctx.measureText(right).width;
    const maxLine = Math.max(lw, rw);
    const imbalance = Math.abs(lw - rw) * 0.25;
    const boundaryBonus = chars[i - 1] === " " || chars[i - 1] === "·" ? -12 : 0;
    const overflowPenalty = maxLine > maxWidth ? (maxLine - maxWidth) * 6 : 0;
    const score = maxLine + imbalance + overflowPenalty + boundaryBonus;
    if (score < bestScore) {
      bestScore = score;
      bestSplit = i;
    }
  }
  return [
    chars.slice(0, bestSplit).join("").trimEnd(),
    chars.slice(bestSplit).join("").trimStart(),
  ];
}

interface FittedTextOpts {
  ctx: CanvasRenderingContext2D;
  text: string;
  x: number;
  cy: number;
  maxWidth: number;
  maxHeight: number;
  basePx: number;
  minSingleLinePx: number;
  minWrapPx?: number;
  weight?: number;
  color: string;
  strokeColor?: string;
  strokeWidth?: number;
  glowColor?: string;
  glowBlur?: number;
  align?: CanvasTextAlign;
  allowTwoLines?: boolean;
}

/**
 * Zero-truncation text fitter for Canvas 2D:
 * 1) Shrinks single-line font smoothly from `basePx` down to `minSingleLinePx`;
 * 2) If still wider than `maxWidth` and `allowTwoLines` is true, wraps into 2 balanced lines
 *    and shrinks until BOTH lines strictly fit inside `maxWidth × maxHeight`;
 * 3) Never clips characters and never inserts `...`.
 */
function drawFittedText(opts: FittedTextOpts): { lines: number; fontPx: number } {
  const {
    ctx,
    text,
    x,
    cy,
    maxWidth,
    maxHeight,
    basePx,
    minSingleLinePx,
    minWrapPx = 9,
    weight = 800,
    color,
    strokeColor,
    strokeWidth = 0,
    glowColor,
    glowBlur = 0,
    align = "left",
    allowTwoLines = true,
  } = opts;

  const clean = text.trim();
  if (!clean || maxWidth <= 8) return { lines: 0, fontPx: basePx };

  const setFont = (px: number) => {
    ctx.font = `${weight} ${px}px ${CJK_FONT_STACK}`;
  };

  // Phase 1: Single-line fit
  let fontPx = Math.max(minWrapPx, Math.round(basePx));
  setFont(fontPx);
  while (fontPx > minSingleLinePx && ctx.measureText(clean).width > maxWidth) {
    fontPx -= 1;
    setFont(fontPx);
  }

  let renderLines: string[] = [clean];

  // Phase 2: Balanced 2-line wrap if still overflowing
  if (ctx.measureText(clean).width > maxWidth) {
    if (allowTwoLines && maxHeight >= minWrapPx * 2.15) {
      let wrapPx = Math.min(fontPx, Math.floor(maxHeight / 2.2));
      wrapPx = Math.max(minWrapPx, wrapPx);
      let [l1, l2] = splitIntoTwoBalancedLines(ctx, clean, maxWidth);
      setFont(wrapPx);
      [l1, l2] = splitIntoTwoBalancedLines(ctx, clean, maxWidth);
      while (
        wrapPx > minWrapPx &&
        (Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) > maxWidth ||
          wrapPx * 2.18 > maxHeight)
      ) {
        wrapPx -= 1;
        setFont(wrapPx);
        [l1, l2] = splitIntoTwoBalancedLines(ctx, clean, maxWidth);
      }
      fontPx = wrapPx;
      renderLines = l2 ? [l1, l2] : [l1];
    } else {
      // Single-line hard fit all the way down to `minWrapPx`
      while (fontPx > minWrapPx && ctx.measureText(clean).width > maxWidth) {
        fontPx -= 1;
        setFont(fontPx);
      }
    }
  }

  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  setFont(fontPx);

  const lineH = fontPx * 1.15;
  const startY = renderLines.length === 2 ? cy - lineH * 0.5 : cy;

  for (let i = 0; i < renderLines.length; i++) {
    const ly = startY + i * lineH;
    const line = renderLines[i];
    const measuredW = ctx.measureText(line).width;
    const drawMaxW = measuredW > maxWidth ? maxWidth : undefined;

    if (strokeColor && strokeWidth > 0) {
      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.strokeText(line, x, ly, drawMaxW);
      ctx.restore();
    }
    if (glowColor && glowBlur > 0) {
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = glowBlur;
    }
    ctx.fillStyle = color;
    ctx.fillText(line, x, ly, drawMaxW);
  }
  ctx.restore();

  return { lines: renderLines.length, fontPx };
}

/** Draw circular clipped avatar with subtle luminous ring (zero square box) */
function drawCircularAvatar(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  cx: number,
  cy: number,
  radius: number,
  borderColor: string,
  fallbackChar: string,
  fallbackBgStart: string,
  fallbackBgEnd: string,
  borderWidth = 2.4,
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    // Cover-crop cleanly inside circle
    const scale = Math.max((radius * 2) / img.naturalWidth, (radius * 2) / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    const ag = ctx.createRadialGradient(cx - radius * 0.3, cy - radius * 0.3, 2, cx, cy, radius);
    ag.addColorStop(0, fallbackBgStart);
    ag.addColorStop(1, fallbackBgEnd);
    ctx.fillStyle = ag;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${Math.round(radius * 0.88)}px ${CJK_FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(fallbackChar.slice(0, 1), cx, cy + 1);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = borderWidth;
  ctx.beginPath();
  ctx.arc(cx, cy, radius + borderWidth * 0.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Fallback diamond gem emblem when blind-box prize icon fails to load offline */
function drawFallbackPrizeGem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  isPositive: boolean,
) {
  ctx.save();
  const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  if (isPositive) {
    grad.addColorStop(0, "#fef08a");
    grad.addColorStop(0.5, "#f472b6");
    grad.addColorStop(1, "#38bdf8");
  } else {
    grad.addColorStop(0, "#e9d5ff");
    grad.addColorStop(1, "#818cf8");
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.85, cy - r * 0.15);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.85, cy - r * 0.15);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

/**
 * Channel 1: Blind-box unboxed prize reveal (`live.gift.blindboxresult.img`).
 *
 * - 100% transparent outer canvas (NEVER covers the opening blind box with a giant opaque bubble!).
 * - Strict bottom clearance (`32%` on legacy 720x720 `#715`, `20%` on 720x1280 `#6624/#1841/#2347`)
 *   so zero pixels overlap the box lid.
 * - Cross-resolution visual scale normalization: computes exact on-screen pixel ratio in a canonical
 *   460x720 stage so legacy 720x720 (`715x322`) and modern 720x1280 (`504x229`) blind boxes render
 *   at IDENTICAL on-screen prize badge dimensions (~270x102 px), icon size (~64px), and typography!
 */
async function renderBlindBoxResultSlot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  item: StageMediaFxItem,
  vapInfo?: VapInfo,
  typicalFrameW?: number,
) {
  const videoW = vapInfo?.w || 720;
  const videoH = vapInfo?.h || 1280;
  const isSquareLegacyBox = videoW / Math.max(1, videoH) > 0.75;

  // Canonical 460x720 display scale normalization -> identical on-screen badge size across ALL blind boxes!
  const canonicalDisplayScale = Math.min(460 / videoW, 720 / videoH);
  const frameRatioX =
    typicalFrameW && typicalFrameW > 0 ? Math.min(1.25, Math.max(0.5, typicalFrameW / w)) : 1;
  const screenPxPerSlotPx = canonicalDisplayScale * frameRatioX;

  // Target identical on-screen reveal banner size (~272 x 102 px on 460x720 stage)
  const targetScreenW = 272;
  const targetScreenH = 102;
  const bottomClearancePx = Math.round(h * (isSquareLegacyBox ? 0.30 : 0.18));
  const maxSafeH = Math.max(48, h - bottomClearancePx - 8);

  const cardW = Math.min(w * 0.94, Math.max(w * 0.56, targetScreenW / screenPxPerSlotPx));
  const cardH = Math.min(maxSafeH, Math.max(maxSafeH * 0.62, targetScreenH / screenPxPerSlotPx));
  const cardX = (w - cardW) / 2;
  // Float in the upper starburst zone directly above the open box lid
  const cardY = isSquareLegacyBox
    ? Math.max(4, (h - bottomClearancePx - cardH) * 0.42)
    : Math.max(4, (h - bottomClearancePx - cardH) * 0.52);

  const isPositive = item.blindProfitPositive !== false;
  const prizeImg = item.prizeIconUrl ? await loadSafeCorsImage(item.prizeIconUrl) : null;

  // Subtle luminous translucent glass ribbon (NEVER a giant opaque blue pill!)
  const rad = Math.min(cardH * 0.28, cardH / 2);
  ctx.save();
  const bg = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  if (isPositive) {
    bg.addColorStop(0, "rgba(26, 14, 48, 0.78)");
    bg.addColorStop(0.55, "rgba(56, 22, 74, 0.76)");
    bg.addColorStop(1, "rgba(32, 16, 52, 0.78)");
  } else {
    bg.addColorStop(0, "rgba(22, 18, 44, 0.76)");
    bg.addColorStop(1, "rgba(38, 26, 62, 0.76)");
  }
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, rad);
  ctx.fillStyle = bg;
  ctx.fill();

  // Crisp gold/rose luminous rim
  const rimGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  if (isPositive) {
    rimGrad.addColorStop(0, "rgba(253, 224, 71, 0.92)");
    rimGrad.addColorStop(0.5, "rgba(244, 114, 182, 0.88)");
    rimGrad.addColorStop(1, "rgba(125, 211, 252, 0.90)");
  } else {
    rimGrad.addColorStop(0, "rgba(196, 181, 253, 0.82)");
    rimGrad.addColorStop(1, "rgba(148, 163, 184, 0.72)");
  }
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = Math.max(2, cardH * 0.018);
  ctx.stroke();
  ctx.restore();

  // Left: Real unboxed prize artwork with soft radial spotlight bloom (never cropped!)
  const iconBox = Math.round(cardH * 0.72);
  const iconCx = cardX + cardH * 0.54;
  const iconCy = cardY + cardH * 0.5;

  ctx.save();
  const aura = ctx.createRadialGradient(iconCx, iconCy, iconBox * 0.1, iconCx, iconCy, iconBox * 0.68);
  aura.addColorStop(0, isPositive ? "rgba(253, 224, 71, 0.48)" : "rgba(192, 132, 252, 0.36)");
  aura.addColorStop(0.6, isPositive ? "rgba(244, 114, 182, 0.18)" : "rgba(129, 140, 248, 0.14)");
  aura.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, iconBox * 0.68, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (prizeImg) {
    const scale = Math.min(iconBox / prizeImg.naturalWidth, iconBox / prizeImg.naturalHeight);
    const dw = prizeImg.naturalWidth * scale;
    const dh = prizeImg.naturalHeight * scale;
    ctx.drawImage(prizeImg, iconCx - dw / 2, iconCy - dh / 2, dw, dh);
  } else {
    drawFallbackPrizeGem(ctx, iconCx, iconCy, iconBox * 0.38, isPositive);
  }

  // Right typography: Line 1 = "爆出 {prize} ×N", Line 2 = "花 ¥15 · 价值 ¥28 · 赚 ¥13"
  const textLeft = iconCx + iconBox * 0.54 + cardW * 0.025;
  const textRight = cardX + cardW - cardW * 0.045;
  const maxTextW = Math.max(80, textRight - textLeft);

  const actionWord =
    item.actionLabel && item.actionLabel !== "投喂" ? item.actionLabel : "爆出";
  const countSuffix = item.num > 1 ? ` ×${item.num}` : " ×1";
  const prizeTitle = `${actionWord} ${item.giftName || "神秘盲盒奖品"}${countSuffix}`;

  const moneyParts: string[] = [];
  if (item.blindCostLabel) moneyParts.push(item.blindCostLabel);
  if (item.blindValueLabel) moneyParts.push(item.blindValueLabel);
  if (item.blindProfitLabel) moneyParts.push(item.blindProfitLabel);
  if (moneyParts.length === 0 && item.amountLabel) {
    moneyParts.push(`价值 ${item.amountLabel}`);
  }
  const subLine = moneyParts.join(" · ");

  // Line 1: Bold glowing prize reveal (auto-fit / 2-line wrap, ZERO truncation)
  drawFittedText({
    ctx,
    text: prizeTitle,
    x: textLeft,
    cy: subLine ? cardY + cardH * 0.35 : cardY + cardH * 0.5,
    maxWidth: maxTextW,
    maxHeight: subLine ? cardH * 0.48 : cardH * 0.72,
    basePx: Math.round(cardH * 0.215),
    minSingleLinePx: Math.max(14, Math.round(cardH * 0.15)),
    minWrapPx: Math.max(11, Math.round(cardH * 0.11)),
    weight: 900,
    color: "#ffffff",
    strokeColor: "rgba(18, 8, 36, 0.90)",
    strokeWidth: Math.max(2.5, cardH * 0.024),
    glowColor: isPositive ? "rgba(253, 224, 71, 0.55)" : "rgba(192, 132, 252, 0.45)",
    glowBlur: 8,
    align: "left",
    allowTwoLines: true,
  });

  // Line 2: Monetary breakdown (cost / listed value / profit or loss from Rust ledger)
  if (subLine) {
    const pillH = Math.round(cardH * 0.26);
    const pillY = cardY + cardH * 0.62;
    const pillBg = isPositive ? "rgba(251, 191, 36, 0.20)" : "rgba(244, 114, 182, 0.18)";
    const pillBorder = isPositive ? "rgba(253, 224, 71, 0.55)" : "rgba(251, 113, 133, 0.45)";
    const textColor = isPositive ? "#fde68a" : "#fbcfe8";

    ctx.save();
    drawRoundedRectPath(ctx, textLeft - 4, pillY, maxTextW + 4, pillH, pillH / 2);
    ctx.fillStyle = pillBg;
    ctx.fill();
    ctx.strokeStyle = pillBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    drawFittedText({
      ctx,
      text: subLine,
      x: textLeft + 6,
      cy: pillY + pillH * 0.52,
      maxWidth: maxTextW - 14,
      maxHeight: pillH * 0.9,
      basePx: Math.round(cardH * 0.145),
      minSingleLinePx: Math.max(11, Math.round(cardH * 0.105)),
      minWrapPx: 10,
      weight: 700,
      color: textColor,
      align: "left",
      allowTwoLines: false,
    });
  }

  // Subtle corner sparkle accent
  drawSparkleStar(ctx, cardX + cardW - cardH * 0.14, cardY + cardH * 0.18, Math.max(4, cardH * 0.045), isPositive ? "#fef08a" : "#e9d5ff");
}

/**
 * Channel 2: Official Guard Purchase / Glory / Commander Nameplate (`live.guard.purchase.animation.own`, etc.).
 */
async function renderGuardBannerSlot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  item: StageMediaFxItem,
) {
  const pal = paletteForGuardLevel(item.guardLevel);
  const avatarImg = item.avatarUrl ? await loadSafeCorsImage(item.avatarUrl) : null;

  const padX = Math.max(4, Math.round(w * 0.016));
  const padY = Math.max(3, Math.round(h * 0.06));
  const pillW = w - padX * 2;
  const pillH = h - padY * 2;
  const pillR = pillH / 2;

  const grad = ctx.createLinearGradient(padX, padY, padX + pillW, padY + pillH);
  grad.addColorStop(0, pal.bgStart);
  grad.addColorStop(0.5, pal.bgMid);
  grad.addColorStop(1, pal.bgEnd);

  ctx.save();
  drawRoundedRectPath(ctx, padX, padY, pillW, pillH, pillR);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.save();
  ctx.clip();
  const sheen = ctx.createLinearGradient(0, padY, 0, padY + pillH * 0.55);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.24)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0.0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(padX, padY, pillW, pillH * 0.55);
  ctx.restore();

  drawRoundedRectPath(ctx, padX, padY, pillW, pillH, pillR);
  ctx.strokeStyle = pal.borderOuter;
  ctx.lineWidth = Math.max(1.8, pillH * 0.028);
  ctx.stroke();

  drawRoundedRectPath(ctx, padX + 3.5, padY + 3.5, pillW - 7, pillH - 7, Math.max(4, pillR - 3.5));
  ctx.strokeStyle = pal.borderInner;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Compact single-line mode for very flat commander banners (`646x50`)
  const isFlatStrip = pillH < 52;
  const avatarDia = Math.max(28, Math.min(pillH - 12, Math.round(pillH * 0.78)));
  const avatarX = padX + Math.max(8, Math.round(pillH * 0.14));
  const avatarCx = avatarX + avatarDia / 2;
  const avatarCy = padY + pillH / 2;

  drawCircularAvatar(
    ctx,
    avatarImg,
    avatarCx,
    avatarCy,
    avatarDia / 2,
    pal.borderOuter,
    item.userName || pal.roleLabel,
    pal.borderOuter,
    pal.bgStart,
    Math.max(1.8, pillH * 0.028),
  );

  const textLeft = avatarX + avatarDia + Math.max(10, Math.round(pillH * 0.18));
  const textRight = padX + pillW - Math.max(20, Math.round(pillH * 0.30));
  const maxTextW = Math.max(96, textRight - textLeft);
  const userName = (item.userName || "新晋航海家").trim();
  const unit = item.unit || "月";
  const subText = `荣登 ${pal.roleLabel} ×${Math.max(1, item.num)}${unit}`;

  if (isFlatStrip) {
    drawFittedText({
      ctx,
      text: `${userName} · ${subText}`,
      x: textLeft,
      cy: padY + pillH * 0.52,
      maxWidth: maxTextW,
      maxHeight: pillH * 0.82,
      basePx: Math.round(pillH * 0.46),
      minSingleLinePx: 11,
      minWrapPx: 9,
      weight: 800,
      color: "#ffffff",
      glowColor: pal.nameGlow,
      glowBlur: 8,
      align: "left",
      allowTwoLines: false,
    });
  } else {
    // Auto-scales AND cleanly wraps 20~32 character ultra-long nicknames into 2 lines (ZERO clipping!)
    const nameFit = drawFittedText({
      ctx,
      text: userName,
      x: textLeft,
      cy: padY + pillH * 0.35,
      maxWidth: maxTextW,
      maxHeight: pillH * 0.52,
      basePx: Math.round(pillH * 0.33),
      minSingleLinePx: Math.max(13, Math.round(pillH * 0.21)),
      minWrapPx: Math.max(10, Math.round(pillH * 0.145)),
      weight: 800,
      color: "#ffffff",
      glowColor: pal.nameGlow,
      glowBlur: 10,
      align: "left",
      allowTwoLines: true,
    });

    drawFittedText({
      ctx,
      text: subText,
      x: textLeft,
      cy: padY + pillH * (nameFit.lines === 2 ? 0.79 : 0.74),
      maxWidth: maxTextW,
      maxHeight: pillH * 0.30,
      basePx: Math.round(pillH * (nameFit.lines === 2 ? 0.19 : 0.22)),
      minSingleLinePx: 11,
      minWrapPx: 10,
      weight: 700,
      color: pal.badgeText,
      align: "left",
      allowTwoLines: false,
    });
  }

  drawSparkleStar(ctx, padX + pillW - 15, padY + pillH * 0.32, Math.min(6.5, pillH * 0.08), pal.accentStar);
  drawSparkleStar(ctx, padX + pillW - 24, padY + pillH * 0.68, Math.min(4.0, pillH * 0.05), "#ffffff");
}

/**
 * Channel 3: Pure circular avatar slot (`*.avatar*`, e.g. `live.sendgift.sender.avatar`, `live.entry.effect.avatar.img`).
 */
async function renderAvatarOnlySlot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  desc: VapSrcDescriptor,
  item: StageMediaFxItem,
) {
  const isReceiver = desc.srcTag.includes("receiver");
  const url = isReceiver ? (item.receiverAvatarUrl || item.avatarUrl) : item.avatarUrl;
  const img = url ? await loadSafeCorsImage(url) : null;
  const pal = paletteForGuardLevel(item.guardLevel);
  const rad = Math.min(w, h) / 2 - 2.5;
  drawCircularAvatar(
    ctx,
    img,
    w / 2,
    h / 2,
    Math.max(8, rad),
    isReceiver ? "#fde68a" : pal.borderOuter,
    isReceiver ? (item.receiverName || "主") : (item.userName || "观"),
    pal.borderOuter,
    pal.bgStart,
    Math.max(1.8, Math.min(3, rad * 0.08)),
  );
}

/**
 * Channel 4: Official entry banner text strip (`live.entry.effect.text.img`, `793x60`).
 * Strictly transparent background so the official VAP ribbon art shines through cleanly.
 */
function renderEntryBannerTextSlot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  item: StageMediaFxItem,
) {
  const pal = paletteForGuardLevel(item.guardLevel);
  const rolePrefix = item.guardLevel > 0 ? `${pal.roleLabel} ` : "";
  const welcomeText = `欢迎 ${rolePrefix}${item.userName || "尊贵观众"} 进入直播间`;
  drawFittedText({
    ctx,
    text: welcomeText,
    x: 10,
    cy: h * 0.52,
    maxWidth: Math.max(60, w - 96),
    maxHeight: h * 0.88,
    basePx: Math.round(h * 0.56),
    minSingleLinePx: Math.max(14, Math.round(h * 0.34)),
    minWrapPx: 11,
    weight: 800,
    color: "#ffffff",
    strokeColor: "rgba(12, 10, 28, 0.88)",
    strokeWidth: Math.max(2.5, h * 0.065),
    glowColor: pal.nameGlow,
    glowBlur: 8,
    align: "left",
    allowTwoLines: false,
  });
}

/**
 * Channel 5: Pure transparent text slot (`srcType === "txt"`).
 * Respects Bilibili JSON `color` and `style: "b"` without EVER painting an opaque capsule!
 */
function renderPureTextSlot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  desc: VapSrcDescriptor,
  item: StageMediaFxItem,
) {
  const tag = desc.srcTag.toLowerCase();
  const pal = paletteForGuardLevel(item.guardLevel);

  let text = item.userName || "打赏老板";
  if (tag.includes("receiver.name")) {
    text = item.receiverName || "主播";
  } else if (tag.includes("group.name")) {
    text = item.giftName || `${pal.roleLabel}大航海`;
  } else if (tag.includes("wealth") && tag.includes("level")) {
    text = `Lv.${item.wealthLevel || 30}`;
  } else if (tag.includes("pk.relay")) {
    text = "NO.1";
  }

  // Respect VAP JSON text color (guard against `#000000` default placeholder becoming invisible on dark stages)
  const rawColor = (desc.color || "").trim();
  const isUnsetBlack = rawColor === "" || rawColor.toLowerCase() === "#000000";
  const color = isUnsetBlack ? "#ffffff" : rawColor;
  const isLightText =
    color.toLowerCase() === "#ffffff" ||
    color.toLowerCase().startsWith("#f") ||
    color.toLowerCase().startsWith("#e");

  drawFittedText({
    ctx,
    text,
    x: w / 2,
    cy: h * 0.52,
    maxWidth: Math.max(24, w - 8),
    maxHeight: Math.max(16, h * 0.92),
    basePx: Math.round(h * 0.62),
    minSingleLinePx: Math.max(12, Math.round(h * 0.36)),
    minWrapPx: 10,
    weight: desc.style?.includes("b") ? 900 : 700,
    color,
    strokeColor: isLightText ? "rgba(10, 8, 24, 0.78)" : "rgba(255, 255, 255, 0.65)",
    strokeWidth: Math.max(1.5, h * 0.045),
    align: "center",
    allowTwoLines: h >= 44,
  });
}

/**
 * Multi-channel Bilibili VAP `srcTag` dynamic slot renderer.
 * Routes every official `srcTag` / `srcType` to its exact visual layout:
 * 1) `live.gift.blindboxresult.img` -> transparent normalized unboxed-prize reveal above the box;
 * 2) `live.guard.purchase.animation.own` / `glory` / `commander` -> 3-tier Guard metallic nameplate;
 * 3) `*.avatar*` -> clean circular avatar;
 * 4) `live.entry.effect.text.img` -> transparent welcome ribbon text;
 * 5) `srcType === "txt"` -> pure transparent styled text;
 * 6) Unknown future `img` tags -> safe transparent empty canvas (never blocks artwork!).
 */
export async function renderVapDynamicSlotCanvas(
  desc: VapSrcDescriptor,
  item: StageMediaFxItem,
  vapInfo?: VapInfo,
  typicalFrameW?: number,
): Promise<HTMLCanvasElement> {
  const dpr = 2;
  const w = Math.max(32, Math.round(desc.w));
  const h = Math.max(20, Math.round(desc.h));
  const canvas = document.createElement("canvas");
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const tag = (desc.srcTag || "").toLowerCase();

  if (tag.includes("blindbox")) {
    await renderBlindBoxResultSlot(ctx, w, h, item, vapInfo, typicalFrameW);
    return canvas;
  }

  if (
    tag.includes("guard.purchase") ||
    tag.includes("guard.glory") ||
    tag.includes("guard.commander")
  ) {
    await renderGuardBannerSlot(ctx, w, h, item);
    return canvas;
  }

  if (tag.includes("avatar")) {
    await renderAvatarOnlySlot(ctx, w, h, desc, item);
    return canvas;
  }

  if (tag.includes("entry.effect.text")) {
    renderEntryBannerTextSlot(ctx, w, h, item);
    return canvas;
  }

  if (desc.srcType === "txt") {
    renderPureTextSlot(ctx, w, h, desc, item);
    return canvas;
  }

  // Safe fallback for any unknown future Bilibili activity `img` slot: stay cleanly transparent
  // rather than covering the official animation with a mismatched opaque pill.
  return canvas;
}
