export default {
  id: "08",
  slug: "08-stage-skins-effects",
  title: "调出好看的逐字歌词 & 18 套电影级文字 PV",
  demoScene: "default",
  async run(director, page) {
    // 0. Enter 04 放映室 with clean spine retraction
    director.setCaption("1", "进入「04 放映室」，自由调教逐字歌词皮肤与 18 套电影级文字 PV");
    await director.captureNow(0);
    director.hold(320);

    await director.clickSpineNav("放映室", {
      step: "1",
      caption: "打开「04 放映室」，上方实时预览透明效果、下方胶片卷随时切换样式",
      holdMs: 280,
    });

    // 1. Switch to 03 逐字歌词
    const lyricsCh = 'button:has-text("逐字歌词")';
    await director.assertVisible(lyricsCh, "03 逐字歌词频道按钮");
    await director.clickTarget(lyricsCh, {
      zoom: 1.48,
      step: "1",
      caption: "切到「03 逐字歌词」，10 套排版 × 8 种逐字动效 × 10 套底板自由混搭",
      settleMs: 420,
      holdMs: 340,
    });

    // 2. Pick a striking layout in the 35mm bottom filmstrip (斜切律动)
    const slantPreset = 'button:has-text("斜切律动")';
    await director.assertVisible(slantPreset, "胶片卷「斜切律动」排版预设");
    await director.clickTarget(slantPreset, {
      zoom: 1.44,
      step: "2",
      caption: "在底部胶片卷一键切换「斜切律动 / 竖排诗笺 / 黑胶唱针」等 10 套排版",
      settleMs: 380,
      holdMs: 420,
    });

    // 3. Open 色彩光影 tab, ACTUALLY click a plaque skin (银幕流光带) + color palette (樱桃汽水) so the preview visibly transforms!
    const colorTab = 'button:has-text("色彩光影")';
    await director.assertVisible(colorTab, "右侧「色彩光影」调色标签");
    await director.clickTarget(colorTab, {
      zoom: 1.48,
      step: "3",
      caption: "点右侧「色彩光影」，底板皮肤、配色方案、字体与底板透明度全都能单独调",
      settleMs: 320,
      holdMs: 240,
    });

    const plaqueSkin = 'button:has-text("银幕流光带")';
    await director.assertVisible(plaqueSkin, "字幕底板皮肤「银幕流光带」");
    await director.clickTarget(plaqueSkin, {
      zoom: 1.48,
      step: "3",
      caption: "换一套「银幕流光带」底板，再选一套「樱桃汽水」直播间配色！",
      settleMs: 320,
      holdMs: 280,
    });

    const cherryPalette = 'button:has-text("樱桃汽水")';
    await director.assertVisible(cherryPalette, "直播间配色「樱桃汽水」");
    await director.clickTarget(cherryPalette, {
      zoom: 1.48,
      step: "3",
      caption: "换皮肤绝不覆盖你的自定义配色，预览画面秒换风格！",
      settleMs: 360,
      holdMs: 480,
    });

    // Zoom out briefly so viewer clearly sees the transformed lyrics stage preview!
    director.zoomOut(420);
    await director.captureNow(director.timeMs);

    // 4. Switch to 05 特效 PV and ACTUALLY switch to a second dramatic mode (时计 Pendolo)
    const effectCh = 'button:has-text("特效 PV")';
    await director.assertVisible(effectCh, "05 特效 PV 频道按钮");
    await director.clickTarget(effectCh, {
      zoom: 1.46,
      step: "4",
      caption: "切到「05 特效 PV」，内置 18 套电影级音乐节拍文字 PV 特效",
      settleMs: 460,
      holdMs: 360,
    });

    const pendoloPreset = 'button:has-text("时计 Pendolo")';
    await director.assertVisible(pendoloPreset, "特效 PV 预设「时计 Pendolo」");
    await director.clickTarget(pendoloPreset, {
      zoom: 1.44,
      step: "4",
      caption: "底部胶片卷一键切换「浮名 / 时计 / 花火 / 商籁 / 雾笺」等 18 套特效！",
      settleMs: 420,
      holdMs: 360,
      captureBurstAfterMs: 260,
    });

    // 5. Switch monitor backdrop to 亮场游戏 + toggle 亮色 / 日间极性 so light-background contrast is crystal clear!
    const lightBg = 'button:has-text("亮场游戏")';
    await director.assertVisible(lightBg, "监视器右上角「亮场游戏」背景预览按钮");
    await director.clickTarget(lightBg, {
      zoom: 1.44,
      step: "5",
      caption: "开播前切「亮场游戏」模拟明亮画面，配合日间极性检查歌词清晰度",
      settleMs: 320,
      holdMs: 360,
    });

    const daylightToggle = page.locator('button:has-text("亮色 / 日间极性"), label:has-text("亮色 / 日间极性")').first();
    if (await daylightToggle.isVisible().catch(() => false)) {
      await director.clickTarget(daylightToggle, {
        zoom: 1.42,
        step: "5",
        caption: "一键开启「亮色 / 日间极性」，浅色游戏背景上字幕依然清晰锐利！",
        settleMs: 340,
        holdMs: 520,
      });
    } else {
      // Fallback: check dark nightroom backdrop to clearly compare both backgrounds
      const darkBg = 'button:has-text("暗场夜播")';
      await director.assertVisible(darkBg, "暗场夜播背景按钮");
      await director.clickTarget(darkBg, {
        zoom: 1.42,
        step: "5",
        caption: "透明棋盘 / 暗场夜播 / 亮场游戏随时对照，开播零翻车！",
        settleMs: 340,
        holdMs: 520,
      });
    }

    director.zoomOut(320);
    await director.captureNow(director.timeMs);
  },
};
