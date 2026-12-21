export default {
  id: "05",
  slug: "05-playlists-and-locate",
  title: "整理闲时暖场歌单 & 一键定位当前曲目",
  demoScene: "default",
  async run(director, page) {
    // 0. Open 03 曲目册 with automatic spine retraction
    director.setCaption("1", "进入「03 曲目册」，整理没人点歌时自动循环播放的暖场歌单");
    await director.captureNow(0);
    director.hold(320);

    await director.clickSpineNav("曲目册", {
      step: "1",
      caption: "在「03 曲目册」里可以建多套歌单，或直接导入网易云 / QQ / B 站歌单",
      holdMs: 360,
    });

    // 1. Open 新建 / 灌录盒匣 modal
    const intakeBtn = 'button:has-text("新建 / 灌录盒匣")';
    await director.assertVisible(intakeBtn, "新建 / 灌录盒匣按钮");
    await director.clickTarget(intakeBtn, {
      zoom: 1.62,
      step: "2",
      caption: "点「新建 / 灌录盒匣」，支持粘贴歌单链接或本地音乐目录",
      settleMs: 360,
      holdMs: 240,
    });

    const modalSel = 'div[role="dialog"][aria-label="装入新黑胶盒匣"]';
    await director.assertVisible(modalSel, "新建 / 灌录盒匣弹窗");

    // 2. Actually PASTE / TYPE the playlist link & click 灌录并归档!
    const linkInput = `${modalSel} input[placeholder*="网易云"]`;
    await director.assertVisible(linkInput, "歌单链接输入框");
    director.zoomOut(140);
    await director.captureNow(director.timeMs);

    await director.typeInto(linkInput, "https://music.163.com/playlist?id=2829816518", {
      zoom: 1.54,
      step: "3",
      caption: "把网易云 / QQ / B 站歌单链接粘贴进来，再点「灌录并归档」",
      holdMs: 280,
    });

    const importBtn = `${modalSel} button:has-text("灌录并归档")`;
    await director.assertVisible(importBtn, "灌录并归档确认按钮");
    await director.clickTarget(importBtn, {
      zoom: 1.56,
      step: "3",
      caption: "一键批量导入完成，曲目立刻灌进当前暖场歌单！",
      settleMs: 420,
      holdMs: 680,
    });
    await director.assertText("歌单导入完成", "歌单导入完成 Toast");

    // Close the intake modal cleanly after import succeeds
    await page.keyboard.press("Escape");
    await director.settleDom(320);
    director.zoomOut(220);
    await director.captureNow(director.timeMs);

    // 3. Hover spine row cleanly to show vinyl jacket slide-out feel
    const trackRow = 'div.cursor-grab:has-text("打上花火")';
    await director.assertVisible(trackRow, "曲目册内「打上花火」行");
    const rowBox = await page.locator(trackRow).first().boundingBox();
    if (!rowBox) throw new Error("[05] 打上花火行无包围盒");
    director.setCaption("4", "鼠标划过丝滑「侧脊」视图展开黑胶封套，长按即可流畅拖拽排序");
    director.setCamera(1.42, rowBox.x + 120, rowBox.y + 10);
    director.moveCursorTo(rowBox.x + 120, rowBox.y + 10, 440);
    await page.mouse.move(rowBox.x + 120, rowBox.y + 10);
    await director.settleDom(260);
    await director.captureNow(director.timeMs);
    director.hold(620);

    // 4. Explicitly return to 01 台前 and HOLD so viewers see the jump FROM Stage!
    director.zoomOut(160);
    await director.clickSpineNav("台前", {
      step: "5",
      caption: "平时在台前听到一首想删改的闲时歌？随时按 Alt + G 一键定位！",
      holdMs: 650,
    });
    await director.assertText("ON STAGE", "已回到 01 台前主页面");

    // 5. Press Alt+G with Keycap HUD and assert instant jump into 03 曲目册 with golden highlight!
    await director.pressShortcut("Alt+g", {
      keys: ["Alt", "G"],
      label: "一键定位当前闲时歌",
      step: "6",
      caption: "按下 Alt + G → 一秒跳进它所在的歌单并金色高亮框出《晴天》！",
      settleMs: 460,
      holdMs: 1180,
    });
    await director.assertText("新建 / 灌录盒匣", "Alt+G 已成功跳回 03 曲目册");

    director.zoomOut(420);
    await director.captureNow(director.timeMs);
  },
};
