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
    name: "Nocturne · 夜曲乐章",
    subtitle: "暗黑歌剧雕框、破框暗金翼冠、缎带封面与五线谱舞台",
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
    name: "Morpho · 星蝶浮光",
    subtitle: "尖拱圣殿彩窗、停栖蓝闪蝶、星月珠链与清辉待播单",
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
    name: "Velvet Lace · 绒缎蕾丝",
    subtitle: "奶油蕾丝缝线画框、瓷白真丝扇贝主卡、玫瑰胸针与缎带底栏",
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
    name: "Astral · 月蚀星图",
    subtitle: "曜石切角星仪框、机械日蚀顶徽、平齐编辑风主卡与五相月轨",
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
    name: "Sakura · 宣纸花笺",
    subtitle: "朱漆鎏金画卷、工笔垂樱花枝、洒金御笺主卡与朱印曲目单",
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
    name: "Cyber · 赛博战术仪",
    subtitle: "45°切角机甲视窗、光学目镜顶徽、过载警戒主卡与战术队列包",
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
    name: "Playbill · 鎏金暖笺",
    subtitle: "象牙棉浆歌剧节目单、羽毛笔火漆顶徽、巴洛克金角花与剧场流苏",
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
    name: "Pastel · 云朵茶会",
    subtitle: "珍珠樱奶糖珠画框、羽翼糖霜铃铛、蕾丝蝴蝶结与釉瓷茶壶歌单",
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
    subtitle: "零花哨装饰的极简点歌板，支持全模块自由配色与圆角调节",
    assets: [],
  },
  Renderer: SimpleBoardRenderer,
});

boardThemeRegistry.register({
  manifest: {
    id: "canvas",
    name: "纯净画布底盘",
    subtitle: "零内置纹理残留的 declarative:v2 语义化点歌板底盘",
    assets: [],
  },
  Renderer: CanvasBoardRenderer,
});
