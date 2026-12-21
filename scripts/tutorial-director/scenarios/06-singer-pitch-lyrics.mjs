export default {
  id: "06",
  slug: "06-singer-pitch-lyrics",
  title: "唱见神器：实时升降调、换词与桌面提词器",
  demoScene: "default",
  async run(director, page) {
    // 0. Stage view with 晴天 playing
    director.setCaption("1", "唱见不用到处找伴奏：底部播控条支持播着歌实时升降 ±6 Key");
    await director.captureNow(0);
    director.hold(420);

    // 1. Click +1K twice while revealing formant-preservation hover popover
    const pitchUp = 'button[aria-label="升半音"]';
    await director.assertVisible(pitchUp, "升半音 +1K 按钮");
    await director.clickTarget(pitchUp, {
      zoom: 1.88,
      step: "1",
      caption: "点「+」实时升调（快捷键 Alt+]），人声共振峰保护防变花栗鼠",
      settleMs: 260,
      holdMs: 360,
    });
    await director.clickTarget(pitchUp, {
      zoom: 1.88,
      moveMs: 140,
      step: "1",
      caption: "已升至 +2K！升降调只对当前这首歌生效，切下一首自动回原调",
      settleMs: 260,
      holdMs: 620,
    });
    await director.assertText("+2K", "底栏显示 +2K 升调状态");

    // 2. Open 换词 popover
    const lyricBtn = 'button[title*="切换歌词源"], button:has-text("换词")';
    await director.assertVisible(lyricBtn, "底栏换词按钮");
    await director.clickTarget(lyricBtn, {
      zoom: 1.54,
      step: "2",
      caption: "歌词少逐字或慢半拍？点底栏「换词」，跨平台选逐字版并微调偏移",
      settleMs: 420,
      holdMs: 360,
    });
    await director.assertText("当前歌词管理", "当前歌词管理浮层标题");

    // 3. ACTUALLY click +0.5s first so viewer sees beat-offset nudge working!
    const nudgePlus = 'button:has-text("+0.5s")';
    await director.assertVisible(nudgePlus, "歌词提前/延后 +0.5s 按钮");
    await director.clickTarget(nudgePlus, {
      zoom: 1.58,
      step: "2",
      caption: "点「+0.5s / -0.5s」随时把歌词微调对齐节拍",
      settleMs: 260,
      holdMs: 420,
    });

    // 4. Select YRC candidate and assert toast
    const candBtn = 'button:has-text("YRC 逐字版")';
    await director.assertVisible(candBtn, "晴天 YRC 逐字版候选按钮");
    await director.clickTarget(candBtn, {
      zoom: 1.56,
      step: "3",
      caption: "一键切换网易云 YRC 逐字歌词并锁定本首，舞台透明歌词同步更新",
      settleMs: 380,
      holdMs: 680,
    });
    await director.assertText(/已切换歌词源并锁定/, "换词成功 Toast");

    // 5. Open transparent floating desktop teleprompter (词)
    const teleBtn = 'button[title*="桌面歌词"], button[title*="提词"]';
    await director.assertVisible(teleBtn, "桌面提词窗「词」按钮");
    await director.clickTarget(teleBtn, {
      zoom: 1.62,
      step: "4",
      caption: "点底栏「词」（Alt+L）呼出置顶透明桌面提词窗，压在游戏上方看词",
      settleMs: 360,
      holdMs: 620,
    });
    await director.assertText(/已呼出透明桌面提词窗/, "提词窗打开 Toast");

    // 6. Click click-through lock icon beside 词 at a comfortable zoom so both lock & toast are clearly framed
    const lockBtn = 'button[title*="锁定提词器"]';
    await director.assertVisible(lockBtn, "提词窗鼠标穿透锁按钮");
    await director.clickTarget(lockBtn, {
      zoom: 1.62,
      step: "5",
      caption: "点旁边小锁开启鼠标穿透（Alt+Shift+L），绝不误拖歌词窗！",
      settleMs: 340,
      holdMs: 820,
    });
    await director.assertText(/已锁定桌面提词窗/, "提词窗穿透锁定 Toast");

    director.zoomOut(460);
    await director.captureNow(director.timeMs);
  },
};
