import type { RegisteredDanmakuTheme, ThemeManifest } from "./themeContract";
import { astralManifest } from "./themes/astral/manifest";
import { AstralRenderer } from "./themes/astral/AstralRenderer";
import { canvasManifest } from "./themes/canvas/manifest";
import { CanvasDanmakuRenderer } from "./themes/canvas/CanvasDanmakuRenderer";
import { cyberManifest } from "./themes/cyber/manifest";
import { CyberRenderer } from "./themes/cyber/CyberRenderer";
import { morphoManifest } from "./themes/morpho/manifest";
import { MorphoRenderer } from "./themes/morpho/MorphoRenderer";
import { nocturneManifest } from "./themes/nocturne/manifest";
import { NocturneRenderer } from "./themes/nocturne/NocturneRenderer";
import { pastelManifest } from "./themes/pastel/manifest";
import { PastelRenderer } from "./themes/pastel/PastelRenderer";
import { playbillManifest } from "./themes/playbill/manifest";
import { PlaybillRenderer } from "./themes/playbill/PlaybillRenderer";
import { sakuraManifest } from "./themes/sakura/manifest";
import { SakuraRenderer } from "./themes/sakura/SakuraRenderer";
import { simpleManifest } from "./themes/simple/manifest";
import { SimpleDanmakuRenderer } from "./themes/simple/SimpleDanmakuRenderer";
import { velvetLaceManifest } from "./themes/velvet_lace/manifest";
import { VelvetLaceRenderer } from "./themes/velvet_lace/VelvetLaceRenderer";

class DanmakuThemeRegistry {
  private readonly themes = new Map<string, RegisteredDanmakuTheme>();

  register(entry: RegisteredDanmakuTheme): void {
    this.themes.set(entry.manifest.id, entry);
  }

  get(id: string | undefined | null): RegisteredDanmakuTheme | undefined {
    if (!id) return undefined;
    return this.themes.get(id.trim().toLowerCase());
  }

  has(id: string | undefined | null): boolean {
    return this.get(id) !== undefined;
  }

  list(): RegisteredDanmakuTheme[] {
    return Array.from(this.themes.values());
  }

  getManifest(id: string | undefined | null): ThemeManifest | undefined {
    return this.get(id)?.manifest;
  }
}

export const danmakuThemeRegistry = new DanmakuThemeRegistry();
danmakuThemeRegistry.register({ manifest: nocturneManifest, Renderer: NocturneRenderer });
danmakuThemeRegistry.register({ manifest: morphoManifest, Renderer: MorphoRenderer });
danmakuThemeRegistry.register({ manifest: velvetLaceManifest, Renderer: VelvetLaceRenderer });
danmakuThemeRegistry.register({ manifest: astralManifest, Renderer: AstralRenderer });
danmakuThemeRegistry.register({ manifest: sakuraManifest, Renderer: SakuraRenderer });
danmakuThemeRegistry.register({ manifest: cyberManifest, Renderer: CyberRenderer });
danmakuThemeRegistry.register({ manifest: playbillManifest, Renderer: PlaybillRenderer });
danmakuThemeRegistry.register({ manifest: pastelManifest, Renderer: PastelRenderer });
danmakuThemeRegistry.register({ manifest: simpleManifest, Renderer: SimpleDanmakuRenderer });
danmakuThemeRegistry.register({ manifest: canvasManifest, Renderer: CanvasDanmakuRenderer });

export {
  nocturneManifest,
  morphoManifest,
  velvetLaceManifest,
  astralManifest,
  sakuraManifest,
  cyberManifest,
  playbillManifest,
  pastelManifest,
  simpleManifest,
  canvasManifest,
};
