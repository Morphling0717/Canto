export default {
  id: "01",
  slug: "01-connect-room",
  title: "连上直播间 & 按需登录曲库",
  demoScene: "fresh",
  async run(director, page) {
    // 0. Fresh standby overview
    director.setCaption("1", "打开歌匣，点左侧「05 连接」进入直播间连接中心");
    await director.captureNow(0);
    director.hold(420);

    // 1. Open 05 连接 and cleanly retract the spine
    await director.clickSpineNav("连接", {
      step: "1",
      caption: "打开「05 连接」页面，准备连上你的 B 站直播间",
      holdMs: 360,
    });

    // 2. Type room number visibly into the room input
    const roomInput = 'input[placeholder*="输入 B站直播间号"]';
    await director.assertVisible(roomInput, "直播间房间号输入框");
    await director.typeInto(roomInput, "123456", {
      zoom: 1.56,
      step: "2",
      caption: "填入你的 B 站房间号（直接粘贴直播间完整网址也可以）",
      holdMs: 360,
    });

    // 3. Click + 添加并接入 and assert live ON AIR status
    const addBtn = 'button:has-text("添加并接入")';
    await director.assertVisible(addBtn, "添加并接入按钮");
    await director.clickTarget(addBtn, {
      zoom: 1.58,
      step: "3",
      caption: "点一下「添加并接入」，立刻开始实时接收观众点歌弹幕",
      settleMs: 360,
      holdMs: 720,
    });
    await director.assertText(/ON AIR|弹幕实时接收中|123456/, "接入直播间后应显示在线状态");

    // 4. Zoom out to confirm green ON AIR pill at top-right
    director.zoomOut(420);
    await director.captureNow(director.timeMs);
    director.hold(420);

    // 5. Scroll right down to 音源账号授权 cards so QQ / 网易云 / B站 are completely centered in view
    await page.evaluate(() => {
      const scroller = document.querySelector("main") || document.scrollingElement;
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    await director.settleDom(280);
    await director.captureNow(director.timeMs);

    const neteaseQrBtn = page.locator('button:has-text("扫码登录")').first();
    await director.assertVisible(neteaseQrBtn, "音源扫码登录按钮");
    const box = await neteaseQrBtn.boundingBox();
    if (!box) throw new Error("[01] 扫码登录按钮无包围盒");

    director.setCaption("4", "下方按需扫码登录 B 站 / QQ / 网易云（不登录也能先播本地歌）");
    director.setCamera(1.42, box.x + box.width / 2, box.y - 10);
    director.moveCursorTo(box.x + box.width / 2, box.y + box.height / 2, 460);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await director.settleDom(120);
    director.highlightBox(box, 920);
    await director.captureNow(director.timeMs);
    director.hold(950);

    director.zoomOut(480);
    await director.captureNow(director.timeMs);
  },
};
