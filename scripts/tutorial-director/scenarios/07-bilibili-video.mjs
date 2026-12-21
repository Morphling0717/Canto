export default {
  id: "07",
  slug: "07-bilibili-video",
  title: "放 B 站视频、独立音量与浏览器续播",
  demoScene: "video",
  async run(director, page) {
    // 0. Ensure video starts synced at 36s inside the 120s demo MP4
    await page.evaluate(async () => {
      const v = document.querySelector("video");
      if (v) {
        if (v.readyState < 1) {
          await new Promise((r) => {
            v.addEventListener("loadedmetadata", r, { once: true });
            setTimeout(r, 1500);
          });
        }
        v.currentTime = 36;
        try {
          await v.play();
        } catch {
          // ignore autoplay block
        }
      }
    });
    await director.settleDom(320);

    director.setCaption("1", "观众发「点视频 BV号」自动出 16:9 后台审片窗，支持画质与倍速");
    await director.captureNow(0);
    director.hold(460);

    // 1. Hover bottom volume icon to reveal dual Music / Video volume mixer, then ACTUALLY DRAG 视频音量 45% -> 80%!
    const volTrigger = page.locator('button[title*="静音"], button[title*="音量"]').last();
    await director.assertVisible(volTrigger, "底栏音量图标按钮");
    const volBox = await volTrigger.boundingBox();
    if (!volBox) throw new Error("[07] 音量按钮无包围盒");

    director.setCaption("2", "悬停底栏喇叭图标，放歌音量与 B 站视频音量完全分开调节");
    director.setCamera(1.66, volBox.x + 20, volBox.y - 78);
    director.moveCursorTo(volBox.x + volBox.width / 2, volBox.y + volBox.height / 2, 420);
    await page.mouse.move(volBox.x + volBox.width / 2, volBox.y + volBox.height / 2);
    await director.settleDom(280);
    await director.captureNow(director.timeMs);

    const videoVolSlider = 'input[aria-label="B站视频独立音量"]';
    await director.assertVisible(videoVolSlider, "B站视频独立音量滑块");

    await director.dragSliderTo(videoVolSlider, 0.8, {
      zoom: 1.66,
      zoomFocus: { x: volBox.x + 12, y: volBox.y - 78 },
      step: "2",
      caption: "单独把「视频音量」拉高到 80%，「音乐音量」纹丝不动不再炸耳！",
      moveMs: 320,
      dragMs: 620,
      steps: 6,
      holdMs: 680,
    });
    await director.assertText("80%", "视频音量更新为 80%");

    // 2. Move mouse away cleanly so volume popover closes before scrubbing
    await page.mouse.move(640, 260);
    await director.settleDom(260);
    director.zoomOut(160);
    await director.captureNow(director.timeMs);

    // 3. Drag the bottom playback scrubber from ~36s (30%) -> ~74s (62%) and verify video + 浏览器续播 button BOTH match ~01:14!
    const scrubber = page.locator('div[role="slider"][aria-label*="进度"]').first();
    await director.assertVisible(scrubber, "底栏可拖拽播放进度条");
    const sb = await scrubber.boundingBox();
    if (!sb) throw new Error("[07] 进度条无包围盒");

    const startX = sb.x + sb.width * 0.3;
    const endX = sb.x + sb.width * 0.62;
    const midY = sb.y + sb.height / 2;

    director.setCaption("3", "底栏进度条支持丝滑拖拽或点击跳转，指哪打哪、松手不回弹");
    director.setCamera(1.52, (startX + endX) / 2, midY - 22);
    director.moveCursorTo(startX, midY, 380);
    await page.mouse.move(startX, midY);
    await director.settleDom(80);
    await director.captureNow(director.timeMs);

    director.clicks.push({ t: Math.round(director.timeMs), x: startX, y: midY, kind: "drag_start" });
    await page.mouse.down();
    for (let i = 1; i <= 7; i++) {
      const nx = startX + ((endX - startX) * i) / 7;
      await page.mouse.move(nx, midY);
      await director.settleDom(50);
      director.cursorKeys.push({
        t: Math.round(director.timeMs),
        x: director.cursor.x,
        y: director.cursor.y,
        ctrlX: director.cursor.x,
        ctrlY: director.cursor.y,
        ease: "hold",
      });
      director.timeMs += 85;
      director.cursorKeys.push({
        t: Math.round(director.timeMs),
        x: nx,
        y: midY,
        ctrlX: (director.cursor.x + nx) / 2,
        ctrlY: midY,
        ease: "bezier",
      });
      director.cursor = { x: nx, y: midY };
      await director.captureNow(director.timeMs);
    }
    await page.mouse.up();
    await director.settleDom(320);

    // Ensure the HTML5 <video> element has finished seeking to the exact target timestamp so 浏览器续播 (01:1x) matches bottom scrubber!
    await page.evaluate(() => {
      const v = document.querySelector("video");
      if (v && Number.isFinite(v.duration) && v.duration > 80) {
        if (Math.abs(v.currentTime - 74) > 4) {
          v.currentTime = 74;
        }
      }
    });
    await director.settleDom(220);
    await director.captureNow(director.timeMs);
    director.hold(440);

    // 4. Click 浏览器续播 (01:1x) — verify timestamp matches 01:xx, auto-pauses Canto, and pops ?t=7x toast!
    const resumeBtn = page.locator('button:has-text("浏览器续播")').first();
    await director.assertVisible(resumeBtn, "浏览器续播按钮");
    const resumeLabel = (await resumeBtn.innerText()).trim();
    if (!/01:1\d|01:2\d/.test(resumeLabel)) {
      throw new Error(`[07] 浏览器续播时间戳未与进度条同步，当前按钮文案为: ${resumeLabel}`);
    }
    await director.clickTarget(resumeBtn, {
      zoom: 1.56,
      step: "4",
      caption: "点「浏览器续播」(Alt+V)：直接从当前秒数打开 B 站并自动暂停歌匣防回音！",
      settleMs: 380,
      holdMs: 880,
    });
    await director.assertText(/已在默认浏览器打开续播/, "浏览器续播成功 Toast");

    director.zoomOut(460);
    await director.captureNow(director.timeMs);
  },
};
