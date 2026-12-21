export default {
  id: "04",
  slug: "04-request-and-queue",
  title: "观众弹幕点歌、SC 插队与开播前演练",
  demoScene: "default",
  async run(director, page) {
    // 0. Open 02 点播 with clean spine retraction
    director.setCaption("1", "想自己搜歌？点左侧「02 点播」聚合搜索 9 大曲库");
    await director.captureNow(0);
    director.hold(320);

    await director.clickSpineNav("点播", {
      step: "1",
      caption: "进入「02 点播」，可搜歌名、歌手或直接粘贴 B 站 BV 号",
      holdMs: 280,
    });

    // 1. Actually TYPE "晴天" into the search box and click 调谐检索!
    const searchInput = 'input[placeholder*="搜歌名"]';
    await director.assertVisible(searchInput, "点播搜索输入框");
    await director.typeInto(searchInput, "晴天", {
      zoom: 1.56,
      step: "2",
      caption: "输入想点的歌名（例如「晴天」），点右侧「调谐检索」",
      holdMs: 220,
    });

    const searchBtn = 'button:has-text("调谐检索")';
    await director.assertVisible(searchBtn, "调谐检索按钮");
    await director.clickTarget(searchBtn, {
      zoom: 1.54,
      step: "2",
      caption: "QQ / 网易云 / 酷狗伴奏 / B 站视频等多平台结果一屏列出",
      settleMs: 420,
      holdMs: 560,
    });
    await director.assertText("晴天 (Live 演唱会版)", "多平台搜索结果列表");

    // 2. Zoom out briefly to show full 5-result list + spinning vinyl platter, then select 2nd song and click 滑入待播匣!
    director.zoomOut(260);
    await director.captureNow(director.timeMs);

    const secondTrack = page.getByText("晴天 (Live 演唱会版)").first();
    await director.assertVisible(secondTrack, "搜索结果第二首（网易云 Live 版）");
    await director.clickTarget(secondTrack, {
      zoom: 1.44,
      step: "3",
      caption: "点选满意的版本在右侧黑胶唱盘预览，再点「滑入待播匣」排进队列",
      settleMs: 260,
      holdMs: 260,
    });

    const enqueueBtn = '[data-platter-drop-zone="queue"]';
    await director.assertVisible(enqueueBtn, "滑入待播匣（加入队列）按钮");
    await director.clickTarget(enqueueBtn, {
      zoom: 1.62,
      step: "3",
      caption: "点「滑入待播匣」（快捷键 Q），立刻加入待播队列！",
      settleMs: 320,
      holdMs: 680,
    });
    await director.assertText("已加入待播队列", "入队成功 Toast 提示");

    // 3. Return to 01 台前 & demonstrate 开播前弹幕演练 + SC ¥50 自动插队
    await director.clickSpineNav("台前", {
      step: "4",
      caption: "回到「01 台前」，点右下角「导播舱」提前演练观众点歌与 SC 插队",
      holdMs: 240,
    });

    const rackBtn = 'button[title*="导播舱"], button:has-text("导播舱")';
    await director.assertVisible(rackBtn, "右下角导播舱按钮");
    await director.clickTarget(rackBtn, {
      zoom: 1.68,
      step: "4",
      caption: "打开「导播舱」（Ctrl+D），不用真开播也能测试整套点歌流程",
      settleMs: 360,
      holdMs: 260,
    });

    const injectTab = 'button:has-text("注入")';
    await director.assertVisible(injectTab, "导播舱 02 注入标签");
    await director.clickTarget(injectTab, {
      zoom: 1.56,
      step: "5",
      caption: "切到「02 注入」，一键模拟普通点歌、舰长优先与 SC ¥50 插队",
      settleMs: 260,
      holdMs: 240,
    });

    const reqBtn = 'button:has-text("点歌 夜曲")';
    await director.assertVisible(reqBtn, "模拟点歌 夜曲按钮");
    await director.clickTarget(reqBtn, {
      zoom: 1.58,
      step: "5",
      caption: "普通观众发「点歌 夜曲」→ 自动排入待播队列末尾",
      settleMs: 280,
      holdMs: 360,
    });

    const scBtn = 'button:has-text("SC ¥50")';
    await director.assertVisible(scBtn, "模拟 SC ¥50 插队按钮");
    await director.clickTarget(scBtn, {
      zoom: 1.58,
      step: "6",
      caption: "观众发送 SC ¥50 醒目留言 → 按金额自动插队置顶到第 1 位！",
      settleMs: 360,
      holdMs: 620,
    });
    await director.assertText(/SC ¥50 已自动插队置顶/, "SC 插队成功 Toast");

    // 4. Close drawer & spotlight the live queue showing SC ¥50 pinned at #1
    await page.keyboard.press("Escape");
    await director.settleDom(320);
    await director.captureNow(director.timeMs);

    director.setCaption("6", "右侧待播队列已实时更新：SC ¥50 金标稳稳置顶在最前方！");
    director.setCamera(1.48, 1020, 340);
    director.moveCursorTo(1010, 260, 420);
    await director.captureNow(director.timeMs);
    director.hold(860);

    director.zoomOut(460);
    await director.captureNow(director.timeMs);
  },
};
