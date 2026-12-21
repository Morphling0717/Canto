export default {
  id: "02",
  slug: "02-obs-connect",
  title: "把透明画面接到 OBS / B 站直播姬",
  demoScene: "obs_fresh",
  async run(director, page) {
    // 0. Start on stage, then open 04 放映室 with automatic spine retraction
    director.setCaption("1", "进入「04 放映室」，准备一键把透明画面送进 OBS");
    await director.captureNow(0);
    director.hold(320);

    await director.clickSpineNav("放映室", {
      step: "1",
      caption: "打开「04 放映室」，右上角可一键连 OBS 或直连 Spout2",
      holdMs: 360,
    });

    // 1. Click the EXACT 「接到 OBS」 button (never match 复制本源!)
    const obsTopBtn = 'button[title*="一键把画面加进 OBS"]';
    await director.assertVisible(obsTopBtn, "顶栏「接到 OBS」按钮");
    await director.clickTarget(obsTopBtn, {
      zoom: 1.78,
      step: "2",
      caption: "点顶栏「接到 OBS」，打开自动接线与链接复制弹窗",
      settleMs: 420,
      holdMs: 280,
    });

    // Assert OBS modal really opened & stopped at password/connect step
    await director.assertText("自动加进 OBS（最省事）", "OBS 接线弹窗标题");
    const pwdInput = 'input[placeholder*="OBS 密码"]';
    await director.assertVisible(pwdInput, "OBS WebSocket 密码输入框");

    // 2. Smoothly frame modal, visibly type OBS password and click 连接 OBS
    director.zoomOut(160);
    await director.captureNow(director.timeMs);
    await director.typeInto(pwdInput, "canto123", {
      zoom: 1.56,
      step: "3",
      caption: "有设 OBS 密码就填进来（没设密码留空即可），然后点「连接 OBS」",
      holdMs: 260,
    });

    const connectBtn = 'button:has-text("连接 OBS")';
    await director.assertVisible(connectBtn, "连接 OBS 按钮");
    await director.clickTarget(connectBtn, {
      zoom: 1.62,
      step: "3",
      caption: "一键自动检测，立刻连上本机 OBS 32.0.1 并识别你的场景",
      settleMs: 380,
      holdMs: 560,
    });
    await director.assertText(/已连上 OBS/, "成功连上 OBS 状态提示");

    // 3. Toggle an extra transparent widget (特效字幕) and click 一键加进 OBS
    const effectChip = 'button:has-text("特效字幕")';
    await director.assertVisible(effectChip, "特效字幕勾选胶囊");
    await director.clickTarget(effectChip, {
      zoom: 1.58,
      step: "4",
      caption: "勾上想加的透明部件（点歌板、歌词、特效字幕、频谱、视频）",
      settleMs: 220,
      holdMs: 340,
    });

    const injectBtn = 'button:has-text("一键加进 OBS")';
    await director.assertVisible(injectBtn, "一键加进 OBS 按钮");
    await director.clickTarget(injectBtn, {
      zoom: 1.62,
      step: "5",
      caption: "点「一键加进 OBS」，透明浏览器源与推荐宽高自动建好！",
      settleMs: 420,
      holdMs: 780,
    });
    await director.assertText(/已自动在「歌回主场景」创建/, "OBS 一键建源成功回执");

    // 4. Pan smoothly to the right column for B站直播姬 / PRISM manual copy
    const copyBtn = page.locator('div[role="dialog"] button:has-text("复制")').first();
    await director.assertVisible(copyBtn, "右侧直播姬手动复制按钮");
    await director.clickTarget(copyBtn, {
      zoom: 1.64,
      step: "6",
      caption: "用 B 站直播姬或抖音伴侣？点右侧「复制」，粘贴进网页源即可",
      settleMs: 260,
      holdMs: 720,
    });
    await director.assertText("已复制", "手动链接已复制反馈");

    director.zoomOut(520);
    await director.captureNow(director.timeMs);
  },
};
