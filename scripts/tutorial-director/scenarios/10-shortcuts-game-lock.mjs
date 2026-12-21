export default {
  id: "10",
  slug: "10-shortcuts-game-lock",
  title: "自定义快捷键、全局热键与打游戏防误触锁",
  demoScene: "default",
  async run(director, page) {
    // 0. Enter 06 规则 with clean spine retraction
    director.setCaption("1", "进入「06 规则 → 快捷键」，46 项动作全部可自定义改键与设游戏防误触锁");
    await director.captureNow(0);
    director.hold(320);

    await director.clickSpineNav("规则", {
      step: "1",
      caption: "打开「06 规则」，点开「快捷键」进入自定义与全局热键设置",
      holdMs: 260,
    });

    // 1. Switch to 快捷键 tab
    const scTab = 'button:has-text("快捷键")';
    await director.assertVisible(scTab, "规则页「快捷键」标签");
    await director.clickTarget(scTab, {
      zoom: 1.48,
      step: "1",
      caption: "默认零占用其他软件键位，按需一键开启主播全局热键包",
      settleMs: 360,
      holdMs: 320,
    });
    await director.assertText("快捷键自定义与系统全局热键", "快捷键设置面板标题");

    // 2. Click 一键启用主播全局热键包
    const packBtn = 'button:has-text("一键启用主播全局热键包")';
    await director.assertVisible(packBtn, "一键启用主播全局热键包按钮");
    await director.clickTarget(packBtn, {
      zoom: 1.54,
      step: "2",
      caption: "点「一键启用主播全局热键包」，切歌、音量、升降调后台最小化也能盲操！",
      settleMs: 380,
      holdMs: 560,
    });
    await director.assertText(/全局热键运行中 · 已注册/, "全局热键运行中绿标");

    // 3. ACTUALLY demonstrate rebinding a shortcut keycap live!
    const recorderBtn = page
      .locator('section button[title="点击重新录制按键"], section button[title="点击录制应用内快捷键"]')
      .first();
    await director.assertVisible(recorderBtn, "任意动作的按键录制键帽");
    await director.clickTarget(recorderBtn, {
      zoom: 1.62,
      step: "3",
      caption: "想改任意键位？点一下键帽进入录制状态，按下想要的新组合键即可！",
      settleMs: 260,
      holdMs: 380,
    });
    await director.assertText("按下组合键… Esc 取消", "按键录制等待脉冲提示");

    await director.pressShortcut("Alt+x", {
      keys: ["Alt", "X"],
      label: "自定义新快捷键",
      step: "3",
      caption: "按下 Alt + X → 立刻保存为新快捷键，撞键还会自动提示避免误覆盖！",
      settleMs: 320,
      holdMs: 680,
    });

    // 4. Click the EXACT panel manual lock button 「锁定快捷键（防误触）」（NOT the tiny top chrome 热键 pill!）
    const lockBtn = 'section button:has-text("锁定快捷键（防误触）")';
    await director.assertVisible(lockBtn, "面板内「锁定快捷键（防误触）」按钮");
    await director.clickTarget(lockBtn, {
      zoom: 1.56,
      step: "4",
      caption: "打游戏怕误触？点「锁定快捷键」（或按 Ctrl+Alt+F10），真正向系统注销热键不吞键！",
      settleMs: 360,
      holdMs: 660,
    });
    await director.assertText(/手动锁定中 · 普通全局热键已向系统注销/, "手动锁定琥珀色横幅");

    // 5. Expand 窗口化游戏避让名单, open + 从运行窗口选, and ACTUALLY click YuanShen.exe (原神)!
    const guardBtn = 'button:has-text("窗口化游戏避让名单")';
    await director.assertVisible(guardBtn, "窗口化游戏 / 排除名单展开按钮");
    await director.clickTarget(guardBtn, {
      zoom: 1.48,
      step: "5",
      caption: "全屏游戏毫秒级自动避让；窗口化打游戏可一键勾选加入自动避让名单",
      settleMs: 340,
      holdMs: 300,
    });

    const pickRunningBtn = 'button:has-text("从运行窗口选")';
    await director.assertVisible(pickRunningBtn, "+ 从运行窗口选按钮");
    await director.clickTarget(pickRunningBtn, {
      zoom: 1.54,
      step: "5",
      caption: "点「+ 从运行窗口选」，列出当前正在运行的游戏进程直接勾选",
      settleMs: 360,
      holdMs: 340,
    });

    const genshinRow = 'button:has-text("YuanShen.exe")';
    await director.assertVisible(genshinRow, "运行窗口列表中的 YuanShen.exe（原神）");
    await director.clickTarget(genshinRow, {
      zoom: 1.56,
      step: "6",
      caption: "点一下加入 YuanShen.exe（原神）→ 切进游戏自动让键、切回自动恢复！",
      settleMs: 340,
      holdMs: 760,
    });

    director.zoomOut(520);
    await director.captureNow(director.timeMs);
  },
};
