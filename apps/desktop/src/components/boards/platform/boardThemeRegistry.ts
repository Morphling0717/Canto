import type { CoutureBoardManifest, RegisteredCoutureBoard } from "./boardThemeContract";
import { AstralBoardRenderer } from "./themes/AstralBoardRenderer";
import { CanvasBoardRenderer } from "./themes/CanvasBoardRenderer";
import { CyberBoardRenderer } from "./themes/CyberBoardRenderer";
import { MorphoBoardRenderer } from "./themes/MorphoBoardRenderer";
import { NocturneBoardRenderer } from "./themes/NocturneBoardRenderer";
import { PastelBoardRenderer } from "./themes/PastelBoardRenderer";
import { PlaybillBoardRenderer } from "./themes/PlaybillBoardRenderer";
import { SakuraBoardRenderer } from "./themes/SakuraBoardRenderer";
import { SimpleBoardRenderer } from "./themes/SimpleBoardRenderer";
import { VelvetLaceBoardRenderer } from "./themes/VelvetLaceBoardRenderer";

class BoardThemeRegistry {
  private readonly themes = new Map<string, RegisteredCoutureBoard>();

  register(entry: RegisteredCoutureBoard): void {
    this.themes.set(entry.manifest.id, entry);
  }

  get(id: string | undefined | null): RegisteredCoutureBoard | undefined {
    if (!id) return undefined;
    return this.themes.get(id.trim().toLowerCase());
  }

  list(): RegisteredCoutureBoard[] {
    return Array.from(this.themes.values());
  }

  getManifest(id: string | undefined | null): CoutureBoardManifest | undefined {
    return this.get(id)?.manifest;
  }
}

export const boardThemeRegistry = new BoardThemeRegistry();

boardThemeRegistry.register({
  manifest: {
    id: "nocturne",
    name: "夜曲乐章",
    subtitle: "暗紫雕花外框、顶冠与五线谱装饰",
    assets: [
      "./danmaku-assets/nocturne/opera-crown.png",
      "./danmaku-assets/nocturne/corner-filigree.png",
      "./danmaku-assets/nocturne/satin-bow.png",
      "./danmaku-assets/nocturne/wax-seal.png",
      "./danmaku-assets/nocturne/treble-clef-staff.svg",
    ],
  },
  Renderer: NocturneBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "morpho",
    name: "星蝶浮光",
    subtitle: "尖拱细线外框、蓝闪蝶与星月珠链装饰",
    assets: [
      "./danmaku-assets/morpho/morpho-butterfly-hero.png",
      "./danmaku-assets/morpho/morpho-butterfly-mini.png",
      "./danmaku-assets/morpho/moon-pearl-garland.svg",
      "./danmaku-assets/morpho/starlight-crescent.svg",
    ],
  },
  Renderer: MorphoBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "velvet_lace",
    name: "绒缎蕾丝",
    subtitle: "奶油蕾丝缝线外框、玫瑰胸针与蝴蝶结装饰",
    assets: [
      "./danmaku-assets/velvet_lace/velvet-bow-hero.png",
      "./danmaku-assets/velvet_lace/velvet-rose-brooch.png",
      "./danmaku-assets/velvet_lace/lace-scallop-trim.svg",
    ],
  },
  Renderer: VelvetLaceBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "astral",
    name: "月蚀星图",
    subtitle: "切角银紫边框、日蚀徽章与月相装饰",
    assets: [
      "./danmaku-assets/astral/astral-eclipse-emblem.png",
      "./danmaku-assets/astral/astral-constellation-grid.svg",
      "./danmaku-assets/astral/astral-moon-phases.svg",
      "./danmaku-assets/astral/astral-comet-gem.png",
    ],
  },
  Renderer: AstralBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "sakura",
    name: "宣纸花笺",
    subtitle: "朱漆卷轴外框、垂樱花枝与宣纸卡片",
    assets: [
      "./danmaku-assets/sakura/sakura-branch-hero.png",
      "./danmaku-assets/sakura/sakura-fan-crest.png",
      "./danmaku-assets/sakura/sakura-gold-dust.svg",
    ],
  },
  Renderer: SakuraBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "cyber",
    name: "赛博战术仪",
    subtitle: "切角机甲边框、目镜顶饰与网格背景",
    assets: [
      "./danmaku-assets/cyber/cyber-visor-crest.png",
      "./danmaku-assets/cyber/cyber-grid-overlay.svg",
      "./danmaku-assets/cyber/cyber-energy-cell.png",
    ],
  },
  Renderer: CyberBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "playbill",
    name: "鎏金暖笺",
    subtitle: "象牙暖色外框、羽毛笔火漆徽章与金角花装饰",
    assets: [
      "./danmaku-assets/playbill/playbill-quill-crest.png",
      "./danmaku-assets/playbill/playbill-gold-corner.png",
      "./danmaku-assets/playbill/playbill-tassel-bookmark.png",
    ],
  },
  Renderer: PlaybillBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "pastel",
    name: "云朵茶会",
    subtitle: "浅粉糖珠外框、铃铛蝴蝶结与蕾丝花边",
    assets: [
      "./danmaku-assets/pastel/pastel-sugar-bell.png",
      "./danmaku-assets/pastel/pastel-ribbon-bow.png",
      "./danmaku-assets/pastel/pastel-teapot-seal.png",
      "./danmaku-assets/pastel/pastel-lace-scallop.svg",
    ],
  },
  Renderer: PastelBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "simple",
    name: "极简自定义",
    subtitle: "无额外装饰，支持各模块自由配色与圆角调节",
    assets: [],
  },
  Renderer: SimpleBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "canvas",
    name: "外部主题底盘",
    subtitle: "供外部主题包使用的无预设点歌板底盘",
    assets: [],
  },
  Renderer: CanvasBoardRenderer,
});
