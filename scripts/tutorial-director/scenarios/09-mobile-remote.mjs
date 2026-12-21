export default {
  id: "09",
  slug: "09-mobile-remote",
  title: "手机 / iPad 扫码无线遥控 & 横屏提词器",
  demoScene: "default",
  async run(director, page) {
    // 0. Start on main stage
    director.setCaption("1", "唱歌不想伸手碰电脑？点右上角「遥控」，手机或 iPad 扫码即可控场");
    await director.captureNow(0);
    director.hold(360);

    // 1. Click top-right 遥控 button and zoom out immediately so modal opens centered with zero clipping!
    const remoteBtn = 'button[title*="遥控"], button:has-text("遥控")';
    await director.assertVisible(remoteBtn, "顶栏右上角「遥控」按钮");
    await director.clickTarget(remoteBtn, {
      zoom: 1.66,
      step: "1",
      caption: "点右上角「遥控」，打开手机扫码配对与设备管理中心",
      settleMs: 380,
      holdMs: 140,
    });
    await director.assertText("CANTO-8492", "扫码配对弹窗与动态配对码");

    // 2. Smoothly frame full pairing modal cleanly
    director.zoomOut(420);
    await director.captureNow(director.timeMs);
    director.setCaption("2", "自动挑出真实 Wi-Fi 局域网 IP（避开代理虚拟网卡），手机扫码免装 App 即用");
    director.hold(720);

    // 3. Zoom into the QR + dynamic pairing code and click 刷新配对码
    const refreshCode = 'button:has-text("刷新")';
    await director.assertVisible(refreshCode, "刷新动态配对码按钮");
    await director.clickTarget(refreshCode, {
      zoom: 1.56,
      step: "3",
      caption: "二维码每 5 分钟自动失效刷新，也可随时点刷新换新安全配对码",
      settleMs: 320,
      holdMs: 560,
    });

    // 4. Spotlight the paired iPad teleprompter device card directly (not footer text!)
    const ipadCard = page.locator('text="谱架 iPad Air（提词专用）"').first();
    await director.assertVisible(ipadCard, "谱架 iPad Air 设备卡片");
    const cardBox = await ipadCard.boundingBox();
    if (!cardBox) throw new Error("[09] iPad 设备卡片无包围盒");

    director.setCaption("4", "已配对手机 / iPad 实时在线，横屏秒变无线提词器，右侧随时管理或踢除");
    director.setCamera(1.52, cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    director.moveCursorTo(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2, 460);
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await director.settleDom(140);
    director.highlightBox(cardBox, 920);
    await director.captureNow(director.timeMs);
    director.hold(920);

    director.zoomOut(480);
    await director.captureNow(director.timeMs);
  },
};
