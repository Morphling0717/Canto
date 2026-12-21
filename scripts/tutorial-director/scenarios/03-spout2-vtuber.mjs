export default {
  id: "03",
  slug: "03-spout2-vtuber",
  title: "虚拟主播 Spout2 直连 & 皮套双层夹心",
  demoScene: "default",
  async run(director, page) {
    // 0. Enter 04 放映室 with clean spine retraction
    director.setCaption("1", "虚拟主播推荐用 Spout2 直连：免绿幕、延迟更低，皮套稳居 C 位");
    await director.captureNow(0);
    director.hold(320);

    await director.clickSpineNav("放映室", {
      step: "1",
      caption: "进入「04 放映室」，准备开启 Spout2 双层皮套夹心",
      holdMs: 320,
    });

    // 1. Open 画面直连 (Spout2) modal
    const spoutBtn = 'button:has-text("画面直连")';
    await director.assertVisible(spoutBtn, "顶栏「画面直连」按钮");
    await director.clickTarget(spoutBtn, {
      zoom: 1.72,
      step: "2",
      caption: "点顶栏「画面直连」，打开 Spout2 显存直连设置台",
      settleMs: 420,
      holdMs: 260,
    });
    await director.assertText("VTuber 两源夹心", "Spout2 预设卡片");

    // 2. Click VTuber 两源夹心 preset and assert 2-channel active state
    director.zoomOut(160);
    await director.captureNow(director.timeMs);
    const sandwichBtn = 'button:has-text("VTuber 两源夹心")';
    await director.clickTarget(sandwichBtn, {
      zoom: 1.56,
      step: "3",
      caption: "一键启用「VTuber 两源夹心」：只开前景+后景两路，显卡更轻松",
      settleMs: 400,
      holdMs: 740,
    });
    await director.assertText(/直连运行中|前景 \+ 后景|Canto - Stage BG/, "双层夹心生效状态");

    // 3. Close modal cleanly (golden box won't linger after close!)
    const closeBtn = 'button[aria-label="关闭画面输出台"]';
    await director.assertVisible(closeBtn, "关闭输出弹窗按钮");
    await director.clickTarget(closeBtn, {
      zoom: 1.0,
      moveMs: 360,
      settleMs: 320,
      holdMs: 240,
      highlight: false,
    });

    // 4. Switch to 06 全包舞台
    const compositeTab = 'button:has-text("全包舞台")';
    await director.assertVisible(compositeTab, "06 全包舞台标签");
    await director.clickTarget(compositeTab, {
      zoom: 1.48,
      step: "4",
      caption: "切到「06 全包舞台」，在画布上直接拖拽每个组件的位置与大小",
      settleMs: 420,
      holdMs: 260,
    });
    await director.assertText("全包舞台排版台", "右侧全包舞台排版台");

    // 5. Physically drag the 点歌板 widget on the stage canvas!
    director.zoomOut(180);
    await director.captureNow(director.timeMs);
    const boardHitbox = '[aria-label="选择并拖拽 点歌板"]';
    await director.assertVisible(boardHitbox, "画布上的点歌板可拖拽框");
    await director.dragTarget(boardHitbox, 96, -26, {
      zoom: 1.46,
      step: "4",
      caption: "按住点歌板在 16:9 画布上自由拖拽摆放，带磁吸对齐参考线",
      dragMs: 760,
      steps: 8,
      holdMs: 460,
    });

    // 6. Scroll right inspector to 舞台组件与前后景分层 and ACTUALLY flip 特效 PV 歌词 to 后景 then back to 前景!
    const backPlaneBtn = page.locator('button[title*="把「特效 PV 歌词」放到皮套后面"]').first();
    await director.assertVisible(backPlaneBtn, "特效 PV 歌词「后景」按钮");
    await director.clickTarget(backPlaneBtn, {
      zoom: 1.68,
      step: "5",
      caption: "平时放歌不想挡脸？点「后景」，把特效歌词放到皮套背后",
      settleMs: 320,
      holdMs: 680,
    });

    const frontPlaneBtn = page.locator('button[title*="把「特效 PV 歌词」放到皮套前面"]').first();
    await director.assertVisible(frontPlaneBtn, "特效 PV 歌词「前景」按钮");
    await director.clickTarget(frontPlaneBtn, {
      zoom: 1.68,
      step: "6",
      caption: "开唱时点「前景」（或按 Alt+P），歌词立刻瞬移回皮套胸前！",
      settleMs: 320,
      holdMs: 720,
    });

    director.zoomOut(520);
    await director.captureNow(director.timeMs);
  },
};
