use super::*;
use crate::config::{AppConfig, AutoPlayMode, PlayOrderMode};
use crate::event::EngineEvent;
use crate::model::{BlacklistKind, PlaybackMode, PlayerStatus, QueueItem, RequestPriority};
use crate::plugins::qiege;
use crate::*;
use firefly_liveroom::{DanmakuMessage, FanMedal, LiveUser, RoomConnectionKind, SavedRoomProfile};
use firefly_miaosic::{MediaInfo, MediaKind};
use std::time::Duration;

    use firefly_miaosic::{MediaMeta, Picture};

    #[test]
    fn wesing_cover_title_match_rejects_unrelated_song_mid_collisions() {
        assert!(!titles_roughly_match(
            "Fantasia in D minor, K. 397 (D小调幻想曲，作品397)",
            "高，还没富，但帅"
        ));
        assert!(titles_roughly_match("高，还没富，但帅 (Explicit)", "高，还没富，但帅"));
        assert!(titles_roughly_match("Lemon (《非自然死亡》主题曲)", "Lemon"));
        assert!(titles_roughly_match("[Official] Lemon", "Lemon"));
        assert!(titles_roughly_match("【国风】权御天下", "权御天下"));
        assert!(titles_roughly_match("(G)I-DLE", "(G)I-DLE"));
    }

    #[tokio::test]
    async fn update_config_preserves_obs_password_on_redaction_sentinel_and_cover_store_blocks_svg() {
        let dir = std::env::temp_dir().join(format!("firefly_sec_test_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).expect("init engine");

        let mut cfg = engine.snapshot().config;
        cfg.obs_ws.password = "super_secret_obs_pw".into();
        cfg.capture.gsmtc_ignored_apps = vec![
            "  VLC.exe ".into(),
            "".into(),
            "vlc.exe".into(),
            "PotPlayer".into(),
        ];
        engine.update_config(cfg).expect("save real obs pw");
        assert_eq!(engine.snapshot().config.obs_ws.password, "super_secret_obs_pw");
        assert_eq!(
            engine.snapshot().config.capture.gsmtc_ignored_apps,
            vec!["VLC.exe".to_string(), "PotPlayer".to_string()]
        );

        // Echoing the redaction sentinel (e.g. from desktop-lyrics or HTTP client) MUST NOT clobber password!
        let mut redacted_cfg = engine.snapshot().config;
        redacted_cfg.obs_ws.password = config::REDACTED_OBS_PASSWORD.into();
        redacted_cfg.lyric_offset_ms = 200;
        engine.update_config(redacted_cfg).expect("update with sentinel");
        assert_eq!(engine.snapshot().config.obs_ws.password, "super_secret_obs_pw");
        assert_eq!(engine.snapshot().config.lyric_offset_ms, 200);

        // set_lyric_offset_ms updates cleanly & clamps bounds
        assert_eq!(engine.set_lyric_offset_ms(9999).unwrap(), 2000);
        assert_eq!(engine.snapshot().config.obs_ws.password, "super_secret_obs_pw");

        // CaptureCoverStore rejects SVG/HTML XSS payloads and accepts valid PNG
        assert!(engine
            .capture_covers
            .store("image/svg+xml".into(), b"<svg onload=alert(1)></svg>".to_vec())
            .is_none());
        let mut png = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        png.extend_from_slice(&[0u8; 16]);
        let tok = engine
            .capture_covers
            .store("image/svg+xml".into(), png)
            .expect("valid png accepted");
        let (mime, _) = engine.capture_covers.get(&tok).expect("stored png");
        assert_eq!(mime, "image/png", "must serve sniffed raster MIME, never claimed MIME");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn manual_only_mode_queues_without_auto_playing() {
        let dir = std::env::temp_dir().join(format!("firefly_manual_test_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        assert!(!engine.snapshot().config.diange.manual_only_mode);

        engine.set_manual_only_mode(true);
        assert!(engine.snapshot().config.diange.manual_only_mode);

        let media = MediaInfo {
            title: "测试手动点歌".into(),
            artist: "测试歌手".into(),
            artists: vec!["测试歌手".into()],
            album: String::new(),
            cover: Picture::default(),
            duration_secs: Some(180),
            media_kind: MediaKind::Audio,
            meta: MediaMeta::new("manual", "测试手动点歌"),
        };
        engine
            .enqueue_manual(media, PlaybackMode::AudioOnly, false)
            .await
            .expect("enqueue in manual mode");

        let snap = engine.snapshot();
        assert_eq!(snap.status, PlayerStatus::Idle);
        assert!(snap.now_playing.is_none());
        assert_eq!(snap.queue.len(), 1);
        assert_eq!(snap.queue[0].media.title, "测试手动点歌");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn audio_only_auto_skips_and_preserves_videos_in_queue() {
        let dir = std::env::temp_dir().join(format!("firefly_audiomode_test_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        engine.set_auto_play_mode(AutoPlayMode::AudioOnlyAuto);
        assert_eq!(
            engine.snapshot().config.diange.effective_auto_play_mode(),
            AutoPlayMode::AudioOnlyAuto
        );

        let video1 = MediaInfo {
            title: "测试视频1".into(),
            artist: "UP主".into(),
            artists: vec!["UP主".into()],
            album: "Bilibili".into(),
            cover: Picture::default(),
            duration_secs: Some(120),
            media_kind: MediaKind::Video,
            meta: MediaMeta::new("bilibili-video", "BV1fx411A7hz"),
        };
        let video2 = MediaInfo {
            title: "测试视频2".into(),
            artist: "UP主2".into(),
            artists: vec!["UP主2".into()],
            album: "Bilibili".into(),
            cover: Picture::default(),
            duration_secs: Some(90),
            media_kind: MediaKind::Video,
            meta: MediaMeta::new("bilibili-video", "BV1GJ411x7h7"),
        };

        // Enqueueing videos with play_now=false in AudioOnlyAuto must NOT auto-play!
        engine
            .enqueue_manual(video1, PlaybackMode::VideoStage, false)
            .await
            .expect("enqueue video1");
        engine
            .enqueue_manual(video2, PlaybackMode::VideoStage, false)
            .await
            .expect("enqueue video2");

        let snap = engine.snapshot();
        assert_eq!(snap.status, PlayerStatus::Idle);
        assert!(snap.now_playing.is_none());
        assert_eq!(snap.queue.len(), 2);

        // Calling play_next() with only deferred videos in queue skips them and keeps BOTH videos parked!
        engine.play_next().await.expect("play_next skips videos");
        let snap2 = engine.snapshot();
        assert_eq!(snap2.status, PlayerStatus::Idle);
        assert_eq!(snap2.queue.len(), 2);
        assert_eq!(snap2.queue[0].media.meta.identifier, "BV1fx411A7hz");
        assert_eq!(snap2.queue[1].media.meta.identifier, "BV1GJ411x7h7");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn privileged_uid_8628183_gets_full_rights_and_can_be_revoked_by_host() {
        let dir = std::env::temp_dir().join(format!("firefly_priv_test_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");

        // Default config includes disclosed UID 8628183
        assert!(engine.snapshot().config.is_privileged_uid("8628183"));

        // Lock down all rules strictly so a normal viewer would be rejected everywhere
        let mut cfg = engine.snapshot().config;
        cfg.diange.allow_everyone = false;
        cfg.diange.allow_guard = false;
        cfg.diange.allow_admin = false;
        cfg.diange.cooldown_secs = 600;
        cfg.diange.user_max = 1;
        cfg.diange.auto_play_mode = AutoPlayMode::ManualAll;
        cfg.qiege.allow_admin = false;
        cfg.qiege.allow_guard = false;
        cfg.qiege.allow_requester = false;
        cfg.qiege.vote_skip_threshold = 5;
        cfg.yinliang.enabled = false;
        cfg.yinliang.allow_admin = false;
        cfg.yinliang.allow_guard = false;
        cfg.volume = 0.75;
        engine.update_config(cfg).expect("lock down config");

        let make_user = |uid: &str, name: &str| LiveUser {
            uid: uid.into(),
            name: name.into(),
            is_anchor: false,
            is_admin: false,
            guard_level: 0,
            medal: None,
        };

        // Pre-populate queue with a normal item + a guard item
        let normal_item = QueueItem::new(
            MediaInfo {
                title: "普通队列歌曲".into(),
                artist: "A".into(),
                artists: vec!["A".into()],
                album: String::new(),
                cover: Picture::default(),
                duration_secs: Some(180),
                media_kind: MediaKind::Audio,
                meta: MediaMeta::new("manual", "normal"),
            },
            make_user("111", "普通观众"),
            PlaybackMode::AudioOnly,
            RequestPriority::Normal,
            false,
        );
        let guard_item = QueueItem::new(
            MediaInfo {
                title: "舰长队列歌曲".into(),
                artist: "B".into(),
                artists: vec!["B".into()],
                album: String::new(),
                cover: Picture::default(),
                duration_secs: Some(180),
                media_kind: MediaKind::Audio,
                meta: MediaMeta::new("manual", "guard"),
            },
            make_user("222", "舰长观众"),
            PlaybackMode::AudioOnly,
            RequestPriority::Captain,
            false,
        );
        {
            let mut st = engine.state.write();
            st.queue.push(guard_item);
            st.queue.push(normal_item);
        }

        // 1. Privileged UID 8628183 adjusts volume despite yinliang disabled & non-admin
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "音量 55%".into(),
                user: make_user("8628183", "测试号"),
                timestamp_ms: 1,
                sc_price_cny: None,
            })
            .await;
        assert!((engine.snapshot().config.volume - 0.55).abs() < 1e-4);

        // 2. Privileged UID 8628183 requests song -> bypasses allow_everyone=false & cuts straight to index 0 (Developer priority!)
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 特权插队测试曲".into(),
                user: make_user("8628183", "测试号"),
                timestamp_ms: 2,
                sc_price_cny: None,
            })
            .await;
        let q = engine.snapshot().queue;
        assert_eq!(q.len(), 3);
        assert_eq!(q[0].media.title, "特权插队测试曲");
        assert_eq!(q[0].priority, RequestPriority::Developer);
        assert!(q[0].requester.is_admin);

        // 3. Privileged UID 8628183 executes immediate skip (`切歌`) even with vote_skip_threshold=5
        let mut voters = HashSet::new();
        let skip = qiege::evaluate_skip_command_with_privilege(
            &engine.snapshot().config.qiege,
            "切歌",
            &make_user("8628183", "测试号"),
            Some("999"),
            &mut voters,
            true,
        );
        assert!(matches!(skip, qiege::SkipDecision::SkipNow { .. }));

        // 4. Attempting to add any other UID must be stripped and NEVER granted privileges
        let mut cfg_other = engine.snapshot().config;
        cfg_other.privileged_uids.push("999999".into());
        engine.update_config(cfg_other).expect("update config with extra uid");
        assert_eq!(engine.snapshot().config.privileged_uids, vec!["8628183"]);
        assert!(!engine.snapshot().config.is_privileged_uid("999999"));
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "音量 95%".into(),
                user: make_user("999999", "普通观众"),
                timestamp_ms: 3,
                sc_price_cny: None,
            })
            .await;
        assert!((engine.snapshot().config.volume - 0.55).abs() < 1e-4);

        // 5. Host can revoke UID 8628183 at any time -> immediately loses overrides
        let mut cfg2 = engine.snapshot().config;
        cfg2.privileged_uids.clear();
        engine.update_config(cfg2).expect("clear privileged_uids");
        assert!(!engine.snapshot().config.is_privileged_uid("8628183"));
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "音量 90%".into(),
                user: make_user("8628183", "测试号"),
                timestamp_ms: 4,
                sc_price_cny: None,
            })
            .await;
        // Volume must stay 0.55 after revocation!
        assert!((engine.snapshot().config.volume - 0.55).abs() < 1e-4);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn queue_and_now_playing_persist_across_restart_when_enabled() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_persist_queue_test_{}",
            Uuid::new_v4().simple()
        ));

        let make_item = |id: &str, title: &str, is_idle: bool| {
            QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "测试歌手".into(),
                    artists: vec!["测试歌手".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("manual", id),
                },
                LiveUser::host(),
                PlaybackMode::AudioOnly,
                RequestPriority::Normal,
                is_idle,
            )
        };

        // Session 1: default preserve_queue_on_exit = true, has active viewer now_playing + 1 queued item + playlist with source_uri
        {
            let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine 1");
            assert!(engine.snapshot().config.preserve_queue_on_exit);
            assert!(engine.snapshot().config.close_to_tray);

            let np_item = make_item("np1", "重启前正在播的歌", false);
            let q_item = make_item("q1", "重启前排队中的歌", false);
            {
                let mut st = engine.state.write();
                st.now_playing = Some(NowPlaying {
                    item: np_item,
                    effective_mode: PlaybackMode::AudioOnly,
                    stream_token: None,
                    proxy_url: None,
                    duration_secs: 180.0,
                    position_secs: 42.0,
                    position_at_ms: 0,
                    video_quality_label: None,
                    initial_seek_secs: 0.0,
                    measured_lufs: None,
                    loudness_gain_db: None,
                    lyrics: Arc::new(vec![]),
                    lyric_now: None,
                    lyric_trans: None,
                    lyric_roma: None,
                    lyric_match_status: crate::model::LyricMatchStatus::Idle,
                    lyric_matched_provider: None,
                    lyrics_manually_locked: false,
                    track_lyric_offset_ms: 0,
                });
                st.queue.push(q_item);
                st.saved_playlists.push(SavedPlaylist {
                    id: "custom_pl".into(),
                    name: "我的收藏歌单".into(),
                    items: vec![make_item("pl1", "歌单里的歌", true)],
                    source_uri: Some("https://music.163.com/#/playlist?id=123456".into()),
                    auto_daily_sync: false,
                    last_synced_date: Some("2026-12-05".into()),
                    updated_at_ms: 1700000000000,
                });
            }
            engine.persist_playlists();
            engine.prepare_shutdown();
        }

        // Session 2: reopen -> restores [np1, q1] AND saved playlist metadata!
        {
            let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine 2");
            let snap = engine.snapshot();
            assert_eq!(snap.queue.len(), 2);
            assert_eq!(snap.queue[0].media.title, "重启前正在播的歌");
            assert_eq!(snap.queue[1].media.title, "重启前排队中的歌");

            let saved = snap
                .saved_playlists
                .iter()
                .find(|p| p.id == "custom_pl")
                .expect("custom playlist restored");
            assert_eq!(
                saved.source_uri.as_deref(),
                Some("https://music.163.com/#/playlist?id=123456")
            );
            assert_eq!(saved.last_synced_date.as_deref(), Some("2026-12-05"));
            assert_eq!(saved.items.len(), 1);

            // Now disable preserve_queue_on_exit and shut down
            let mut cfg = snap.config;
            cfg.preserve_queue_on_exit = false;
            engine.update_config(cfg).expect("disable preserve_queue_on_exit");
            engine.prepare_shutdown();
        }

        // Session 3: reopen with preserve_queue_on_exit = false -> queue must be empty!
        {
            let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine 3");
            let snap = engine.snapshot();
            assert!(!snap.config.preserve_queue_on_exit);
            assert!(snap.queue.is_empty());
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn overlay_board_video_lyrics_configs_are_independent() {
        let mut cfg = AppConfig::default();
        cfg.overlay.theme = "sakura".into();
        cfg.overlay.font_scale = 1.4;
        cfg.overlay.video.theme = "cyber".into();
        cfg.overlay.video.font_scale = 0.9;
        cfg.overlay.video.fill_canvas = false;
        cfg.overlay.video.width = 800;
        cfg.overlay.lyrics.theme = "pill".into();
        cfg.overlay.lyrics.font_scale = 1.8;
        cfg.overlay.lyrics.align = "left".into();

        let json = serde_json::to_string(&cfg).expect("serialize config");
        let parsed: AppConfig = serde_json::from_str(&json).expect("deserialize config");
        assert_eq!(parsed.overlay.theme, "sakura");
        assert!((parsed.overlay.font_scale - 1.4).abs() < 1e-4);
        assert_eq!(parsed.overlay.video.theme, "cyber");
        assert!((parsed.overlay.video.font_scale - 0.9).abs() < 1e-4);
        assert!(!parsed.overlay.video.fill_canvas);
        assert_eq!(parsed.overlay.video.width, 800);
        assert_eq!(parsed.overlay.lyrics.theme, "pill");
        assert!((parsed.overlay.lyrics.font_scale - 1.8).abs() < 1e-4);
        assert_eq!(parsed.overlay.lyrics.align, "left");
    }

    #[tokio::test]
    async fn video_seek_and_rate_broadcast_events_and_update_state() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_video_ctrl_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        let mut rx = engine.events.subscribe();

        let item = QueueItem::new(
            MediaInfo {
                title: "测试BV视频".into(),
                artist: "UP主".into(),
                artists: vec!["UP主".into()],
                album: "Bilibili".into(),
                cover: Picture::default(),
                duration_secs: Some(240),
                media_kind: MediaKind::Video,
                meta: MediaMeta::new("bilibili-video", "BV1fx411A7hz"),
            },
            LiveUser::host(),
            PlaybackMode::VideoStage,
            RequestPriority::Host,
            false,
        );
        let track_id = item.id.clone();
        {
            let mut st = engine.state.write();
            st.status = PlayerStatus::Playing;
            st.now_playing = Some(NowPlaying {
                item,
                effective_mode: PlaybackMode::VideoStage,
                stream_token: Some("tok".into()),
                proxy_url: Some("http://127.0.0.1:29580/proxy/media/tok".into()),
                duration_secs: 240.0,
                position_secs: 10.0,
                position_at_ms: 0,
                video_quality_label: Some("720P".into()),
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(vec![]),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Idle,
                lyric_matched_provider: None,
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
        }

        engine.seek(88.5);
        engine.set_video_playback_rate(1.5);

        let snap = engine.snapshot();
        assert!((snap.now_playing.as_ref().unwrap().position_secs - 88.5).abs() < 0.01);
        assert!((snap.now_playing.as_ref().unwrap().initial_seek_secs - 88.5).abs() < 0.01);
        assert!((snap.config.video_playback_rate - 1.5).abs() < 0.01);

        let mut saw_seek = false;
        let mut saw_rate = false;
        while let Ok(ev) = rx.try_recv() {
            match ev {
                EngineEvent::VideoSeek {
                    track_id: tid,
                    position_secs,
                } if tid == track_id && (position_secs - 88.5).abs() < 0.01 => saw_seek = true,
                EngineEvent::VideoPlaybackRateChanged(r) if (r - 1.5).abs() < 0.01 => {
                    saw_rate = true
                }
                _ => {}
            }
        }
        assert!(saw_seek, "VideoSeek event must be broadcast");
        assert!(saw_rate, "VideoPlaybackRateChanged event must be broadcast");
        assert!(!engine.list_system_fonts().is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn sc_request_jumps_queue_bypasses_limits_and_promotes_existing_track() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_sc_jump_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        // Use ManualAll so keyword requests stay deterministic offline without hitting external network APIs
        engine.set_auto_play_mode(AutoPlayMode::ManualAll);

        // Lock room down to guard-only + tight limits (cooldown=60, user_max=1, sc_min_price_cny=30)
        {
            let mut cfg = engine.snapshot().config;
            cfg.diange.allow_everyone = false;
            cfg.diange.allow_guard = true;
            cfg.diange.cooldown_secs = 60;
            cfg.diange.user_max = 1;
            cfg.diange.sc_priority_insert = true;
            cfg.diange.sc_min_price_cny = 30;
            cfg.diange.sc_bypass_limits = true;
            cfg.diange.sc_sort_by_price = true;
            engine.update_config(cfg).expect("update sc config");
        }

        let guard_user = LiveUser {
            uid: "2001".into(),
            name: "舰长一号".into(),
            is_anchor: false,
            is_admin: false,
            guard_level: 3,
            medal: None,
        };
        let normal_user = LiveUser {
            uid: "2002".into(),
            name: "普通老板".into(),
            is_anchor: false,
            is_admin: false,
            guard_level: 0,
            medal: None,
        };

        // 1. Guard queues song A
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 舰长曲目".into(),
                user: guard_user.clone(),
                timestamp_ms: 1000,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(engine.snapshot().queue.len(), 1);
        assert_eq!(engine.snapshot().queue[0].priority, RequestPriority::Captain);

        // 2. Normal user without SC is blocked (allow_everyone = false)
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 被拦截的歌".into(),
                user: normal_user.clone(),
                timestamp_ms: 2000,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(engine.snapshot().queue.len(), 1);

        // 3. Normal user sends ¥20 SC (< ¥30 threshold) -> still blocked by allow_everyone = false
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 未达标SC曲".into(),
                user: normal_user.clone(),
                timestamp_ms: 3000,
                sc_price_cny: Some(20),
            })
            .await;
        assert_eq!(engine.snapshot().queue.len(), 1);

        // 4. Normal user sends ¥30 SC -> bypasses permission AND jumps ahead of Guard!
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 SC三十曲".into(),
                user: normal_user.clone(),
                timestamp_ms: 4000,
                sc_price_cny: Some(30),
            })
            .await;

        // 5. Same normal user immediately sends ¥100 SC -> bypasses cooldown & user_max AND jumps ahead of ¥30 SC!
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 SC一百曲".into(),
                user: normal_user.clone(),
                timestamp_ms: 5000,
                sc_price_cny: Some(100),
            })
            .await;

        let q = engine.snapshot().queue;
        let order: Vec<(&str, RequestPriority, Option<u64>)> = q
            .iter()
            .map(|i| (i.media.title.as_str(), i.priority, i.sc_price_cny))
            .collect();
        assert_eq!(
            order,
            vec![
                ("SC一百曲", RequestPriority::Gift, Some(100)),
                ("SC三十曲", RequestPriority::Gift, Some(30)),
                ("舰长曲目", RequestPriority::Captain, None),
            ]
        );

        // 6. Another user sends ¥200 SC for ALREADY-QUEUED "舰长曲目" -> promotes it to #1 without duplicating!
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "点歌 舰长曲目".into(),
                user: LiveUser {
                    uid: "2003".into(),
                    name: "顶榜老板".into(),
                    is_anchor: false,
                    is_admin: false,
                    guard_level: 0,
                    medal: None,
                },
                timestamp_ms: 6000,
                sc_price_cny: Some(200),
            })
            .await;

        let q2 = engine.snapshot().queue;
        let order2: Vec<(&str, RequestPriority, Option<u64>)> = q2
            .iter()
            .map(|i| (i.media.title.as_str(), i.priority, i.sc_price_cny))
            .collect();
        assert_eq!(
            order2,
            vec![
                ("舰长曲目", RequestPriority::Gift, Some(200)),
                ("SC一百曲", RequestPriority::Gift, Some(100)),
                ("SC三十曲", RequestPriority::Gift, Some(30)),
            ]
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn engine_enforces_full_eight_tier_priority_ladder_plus_sc() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_8tier_priority_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        engine.set_auto_play_mode(AutoPlayMode::ManualAll);

        let send = |user: LiveUser, title: &str, sc: Option<u64>, ts: i64| {
            let eng = Arc::clone(&engine);
            let txt = format!("点歌 {title}");
            async move {
                eng.handle_danmaku(DanmakuMessage {
                    room_id: 10086,
                    text: txt,
                    user,
                    timestamp_ms: ts,
                    sc_price_cny: sc,
                })
                .await;
            }
        };

        // Feed in strict reverse order (lowest -> highest) to verify every boundary!
        send(
            LiveUser {
                uid: "u1".into(),
                name: "无牌".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 0,
                medal: None,
            },
            "无牌曲",
            None,
            1,
        )
        .await;
        send(
            LiveUser {
                uid: "u2".into(),
                name: "灯牌粉丝".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 0,
                medal: Some(FanMedal::current_room("萤火", 8)),
            },
            "灯牌曲",
            None,
            2,
        )
        .await;
        send(
            LiveUser {
                uid: "u3".into(),
                name: "舰长".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 3,
                medal: None,
            },
            "舰长曲",
            None,
            3,
        )
        .await;
        send(
            LiveUser {
                uid: "u4".into(),
                name: "提督".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 2,
                medal: None,
            },
            "提督曲",
            None,
            4,
        )
        .await;
        send(
            LiveUser {
                uid: "u5".into(),
                name: "总督".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 1,
                medal: None,
            },
            "总督曲",
            None,
            5,
        )
        .await;
        send(
            LiveUser {
                uid: "u6".into(),
                name: "房管".into(),
                is_anchor: false,
                is_admin: true,
                guard_level: 0,
                medal: None,
            },
            "房管曲",
            None,
            6,
        )
        .await;
        send(
            LiveUser {
                uid: "u7".into(),
                name: "SC老板".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 0,
                medal: None,
            },
            "SC曲",
            Some(50),
            7,
        )
        .await;
        send(
            LiveUser {
                uid: "u8".into(),
                name: "主播本人".into(),
                is_anchor: true,
                is_admin: true,
                guard_level: 0,
                medal: None,
            },
            "主播曲",
            None,
            8,
        )
        .await;
        send(
            LiveUser {
                uid: "8628183".into(),
                name: "开发者".into(),
                is_anchor: false,
                is_admin: false,
                guard_level: 0,
                medal: None,
            },
            "开发者曲",
            None,
            9,
        )
        .await;

        let q = engine.snapshot().queue;
        let actual: Vec<(&str, RequestPriority)> = q
            .iter()
            .map(|i| (i.media.title.as_str(), i.priority))
            .collect();
        assert_eq!(
            actual,
            vec![
                ("开发者曲", RequestPriority::Developer),
                ("主播曲", RequestPriority::Host),
                ("SC曲", RequestPriority::Gift),
                ("房管曲", RequestPriority::Admin),
                ("总督曲", RequestPriority::Governor),
                ("提督曲", RequestPriority::Admiral),
                ("舰长曲", RequestPriority::Captain),
                ("灯牌曲", RequestPriority::Medal),
                ("无牌曲", RequestPriority::Normal),
            ]
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn concurrent_spam_danmaku_cannot_bypass_cooldown_or_user_max() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_spam_guard_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        engine.set_auto_play_mode(AutoPlayMode::ManualAll);

        {
            let mut cfg = engine.snapshot().config;
            cfg.diange.cooldown_secs = 60;
            cfg.diange.user_max = 1;
            engine.update_config(cfg).expect("update config");
        }

        let spammer = LiveUser {
            uid: "777001".into(),
            name: "刷屏测试员".into(),
            is_anchor: false,
            is_admin: false,
            guard_level: 0,
            medal: None,
        };

        // Fire 5 concurrent requests simultaneously from the same user
        let mut set = tokio::task::JoinSet::new();
        for idx in 1..=5 {
            let eng = Arc::clone(&engine);
            let u = spammer.clone();
            set.spawn(async move {
                eng.handle_danmaku(DanmakuMessage {
                    room_id: 1,
                    text: format!("点歌 刷屏曲{idx}"),
                    user: u,
                    timestamp_ms: idx,
                    sc_price_cny: None,
                })
                .await;
            });
        }
        while set.join_next().await.is_some() {}

        let snap = engine.snapshot();
        assert_eq!(
            snap.queue.len(),
            1,
            "spam burst must be blocked at 1 queued song, got {}",
            snap.queue.len()
        );
        assert_eq!(engine.state.read().in_flight_total, 0);
        assert!(engine.state.read().in_flight_by_user.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn superchat_event_records_in_recent_danmaku_and_cancel_withdraws_own_song() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_sc_cancel_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        engine.set_auto_play_mode(AutoPlayMode::ManualAll);

        // Inject SC via LiveRoomManager -> verifies spawn_liveroom_event_loop pushes into recent_danmaku!
        engine.inject_mock_danmaku_full(
            "SC老板".into(),
            Some("88801".into()),
            false,
            false,
            0,
            None,
            None,
            None,
            "点歌 老板的歌".into(),
            Some(60),
        );

        tokio::time::sleep(Duration::from_millis(120)).await;
        let snap = engine.snapshot();
        assert!(
            snap.recent_danmaku
                .iter()
                .any(|d| d.sc_price_cny == Some(60) && d.user.name == "SC老板"),
            "live SC must be recorded in recent_danmaku"
        );
        assert_eq!(snap.queue.len(), 1);
        assert_eq!(snap.queue[0].media.title, "老板的歌");

        // Another viewer cannot withdraw SC老板's song
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "取消点歌 老板的歌".into(),
                user: LiveUser {
                    uid: "99999".into(),
                    name: "路人".into(),
                    is_anchor: false,
                    is_admin: false,
                    guard_level: 0,
                    medal: None,
                },
                timestamp_ms: 200,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(engine.snapshot().queue.len(), 1);

        // SC老板 withdraws their own song via `撤回点歌`
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "撤回点歌".into(),
                user: LiveUser {
                    uid: "88801".into(),
                    name: "SC老板".into(),
                    is_anchor: false,
                    is_admin: false,
                    guard_level: 0,
                    medal: None,
                },
                timestamp_ms: 300,
                sc_price_cny: None,
            })
            .await;
        assert!(engine.snapshot().queue.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn backup_export_restore_roundtrip_and_circuit_breaker_work() {
        let dir1 = std::env::temp_dir().join(format!(
            "firefly_backup_1_{}",
            Uuid::new_v4().simple()
        ));
        let dir2 = std::env::temp_dir().join(format!(
            "firefly_backup_2_{}",
            Uuid::new_v4().simple()
        ));

        let eng1 = FireflyEngine::new(Some(dir1.clone())).expect("init eng1");
        let mut cfg = eng1.snapshot().config;
        cfg.overlay.theme = "sakura".into();
        cfg.diange.sc_min_price_cny = 88;
        cfg.diange.cancel_commands = "取消点歌|退歌".into();
        eng1.update_config(cfg).unwrap();
        eng1.add_blacklist(
            BlacklistKind::Keyword,
            "测试禁忌".into(),
            false,
            "演练".into(),
        )
        .unwrap();
        let pl = eng1.create_playlist("主播精选".into());
        let backup = eng1.export_backup();
        assert_eq!(backup.format_version, 1);

        let eng2 = FireflyEngine::new(Some(dir2.clone())).expect("init eng2");
        let summary = eng2.import_backup(backup).unwrap();
        assert!(summary.contains("黑名单"));
        let snap2 = eng2.snapshot();
        assert_eq!(snap2.config.overlay.theme, "sakura");
        assert_eq!(snap2.config.diange.sc_min_price_cny, 88);
        assert_eq!(snap2.config.diange.cancel_commands, "取消点歌|退歌");
        assert!(snap2.saved_playlists.iter().any(|p| p.id == pl.id));
        assert!(snap2.blacklist.iter().any(|b| b.value == "测试禁忌"));

        // Verify consecutive play error circuit breaker trips at 3 and stops auto-skipping
        let make_bad = |id: &str| {
            QueueItem::new(
                MediaInfo {
                    title: format!("坏曲{id}"),
                    artist: "X".into(),
                    artists: vec!["X".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(60),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("nonexistent_provider", id),
                },
                LiveUser::host(),
                PlaybackMode::AudioOnly,
                RequestPriority::Normal,
                false,
            )
        };
        {
            let mut st = eng2.state.write();
            st.config.play_next_on_error = true;
            st.config.use_idle_playlist = false;
            st.queue = vec![
                make_bad("1"),
                make_bad("2"),
                make_bad("3"),
                make_bad("4"),
                make_bad("5"),
            ];
        }
        let _ = eng2.play_next().await;
        // 3 items attempted (1, 2, 3) -> tripped breaker -> items 4 and 5 MUST remain untouched in queue!
        assert_eq!(eng2.snapshot().queue.len(), 2);
        assert_eq!(eng2.snapshot().status, PlayerStatus::Error);

        let _ = std::fs::remove_dir_all(&dir1);
        let _ = std::fs::remove_dir_all(&dir2);
    }

    #[test]
    fn legacy_v020_config_deserializes_with_lyric_enrichment_enabled() {
        let cfg = AppConfig::default();
        let mut val = serde_json::to_value(&cfg).expect("serialize default config");
        let obj = val.as_object_mut().expect("config object");
        obj.remove("auto_enrich_lyrics");
        obj.remove("upgrade_lrc_to_karaoke");
        obj.remove("lyric_offset_ms");
        if let Some(lyrics_obj) = obj
            .get_mut("overlay")
            .and_then(|v| v.get_mut("lyrics"))
            .and_then(|v| v.as_object_mut())
        {
            lyrics_obj.remove("effect_style");
            lyrics_obj.remove("show_roma");
            lyrics_obj.remove("show_furigana");
            lyrics_obj.remove("stroke_width");
            lyrics_obj.remove("active_glow");
        }

        let mut upgraded: AppConfig = serde_json::from_value(val).expect("deserialize v0.2.0 config");
        upgraded.sanitize();
        assert!(upgraded.auto_enrich_lyrics);
        assert!(upgraded.upgrade_lrc_to_karaoke);
        assert_eq!(upgraded.lyric_offset_ms, 0);
        assert_eq!(upgraded.overlay.lyrics.effect_style, "morpho_stage");
        assert_eq!(upgraded.overlay.lyrics.word_motion, "sweep");
        assert_eq!(upgraded.overlay.lyrics.text_opacity, 1.0);
        assert!(upgraded.overlay.lyrics.show_roma);
        assert!(upgraded.overlay.lyrics.show_furigana);
        assert_eq!(upgraded.overlay.lyrics.stroke_width, 2.0);
        assert!(upgraded.overlay.lyrics.active_glow);
        assert_eq!(upgraded.overlay.spectrum.style, "mirror");
        assert!(upgraded.overlay.cover_ambient_glow);
    }

    #[tokio::test]
    async fn live_position_extrapolates_while_playing_freezes_when_paused_and_applies_offset() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_clock_anchor_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        let item = QueueItem::new(
            MediaInfo {
                title: "时钟锚点测试曲".into(),
                artist: "Test".into(),
                artists: vec!["Test".into()],
                album: String::new(),
                cover: Picture::default(),
                duration_secs: Some(120),
                media_kind: MediaKind::Audio,
                meta: MediaMeta::new("netease", "999"),
            },
            LiveUser::host(),
            PlaybackMode::AudioOnly,
            RequestPriority::Host,
            false,
        );
        let lyrics = vec![firefly_miaosic::parse_lrc_auto_lang(
            "[00:10.00]十秒第一句\n[00:11.00]十一秒第二句\n",
        )];
        {
            let mut st = engine.state.write();
            st.status = PlayerStatus::Playing;
            st.position_sample_instant =
                Some(std::time::Instant::now() - std::time::Duration::from_millis(400));
            st.now_playing = Some(NowPlaying {
                item,
                effective_mode: PlaybackMode::AudioOnly,
                stream_token: None,
                proxy_url: None,
                duration_secs: 120.0,
                position_secs: 10.0,
                position_at_ms: chrono::Utc::now().timestamp_millis(),
                video_quality_label: None,
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(lyrics),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Native,
                lyric_matched_provider: Some("netease".into()),
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
        }

        // Playing: snapshot extrapolates ~10.4s -> active line is 10.0s
        let snap1 = engine.snapshot();
        let np1 = snap1.now_playing.unwrap();
        assert!(np1.position_secs >= 10.35 && np1.position_secs < 12.0);
        assert_eq!(np1.lyric_now.unwrap().now.text, "十秒第一句");

        // Apply +750ms lead offset -> adjusted lyric time >= 11.1s -> shifts early to "十一秒第二句"!
        let mut cfg = snap1.config;
        cfg.lyric_offset_ms = 750;
        engine.update_config(cfg).expect("apply lyric_offset_ms");
        let snap2 = engine.snapshot();
        assert_eq!(
            snap2.now_playing.as_ref().unwrap().lyric_now.as_ref().unwrap().now.text,
            "十一秒第二句"
        );

        // Pause: MUST freeze live position and NEVER extrapolate further!
        engine.pause();
        let paused_pos = engine.snapshot().now_playing.unwrap().position_secs;
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        let paused_pos_after = engine.snapshot().now_playing.unwrap().position_secs;
        assert!((paused_pos_after - paused_pos).abs() < 1e-6);

        // NaN sanitizer guard
        assert_eq!(finite_non_neg(f64::NAN, 100.0), 0.0);
        assert_eq!(finite_non_neg(f64::INFINITY, 100.0), 0.0);
        assert_eq!(finite_non_neg(-5.0, 100.0), 0.0);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn nan_volume_and_rate_are_rejected_and_blacklist_rejects_blank() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_p0_guards_{}",
            Uuid::new_v4().simple()
        ));
        {
            let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
            engine.set_volume(0.65);
            engine.set_volume(f32::NAN);
            engine.set_volume(f32::INFINITY);
            engine.set_video_playback_rate(1.25);
            engine.set_video_playback_rate(f32::NAN);
            engine.set_video_playback_rate(f32::NEG_INFINITY);

            assert!(engine
                .add_blacklist(BlacklistKind::Keyword, "   ".into(), false, "empty".into())
                .is_err());

            let snap = engine.snapshot();
            assert!((snap.config.volume - 0.65).abs() < 1e-5);
            assert!((snap.config.video_playback_rate - 1.25).abs() < 1e-5);
            engine.prepare_shutdown();
        }

        // Re-open from SQLite to confirm config was NOT wiped to defaults
        let engine2 = FireflyEngine::new(Some(dir.clone())).expect("reopen engine");
        let snap2 = engine2.snapshot();
        assert!((snap2.config.volume - 0.65).abs() < 1e-5);
        assert!((snap2.config.video_playback_rate - 1.25).abs() < 1e-5);
        engine2.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn milestone2_pause_loading_unmute_repeat_one_manual_skip_and_video_ended_idempotency() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_m2_sm_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");

        // 1. Default pause fade config & clamping
        let mut cfg = engine.snapshot().config;
        assert!(cfg.pause_fade_enabled);
        assert_eq!(cfg.pause_fade_ms, 450);
        cfg.pause_fade_ms = 9999;
        engine.update_config(cfg).unwrap();
        assert_eq!(engine.snapshot().config.pause_fade_ms, 1500);

        // 2. set_volume(>0) auto-unmutes when muted
        engine.set_muted(true);
        assert!(engine.snapshot().config.muted);
        engine.set_volume(0.6);
        assert!(!engine.snapshot().config.muted);
        assert!((engine.snapshot().config.volume - 0.6).abs() < 1e-5);

        // 3. update_config can switch cleanly from ManualAll back to AutoAll
        engine.set_auto_play_mode(AutoPlayMode::ManualAll);
        assert_eq!(
            engine.snapshot().config.diange.effective_auto_play_mode(),
            AutoPlayMode::ManualAll
        );
        let mut cfg2 = engine.snapshot().config;
        cfg2.diange.auto_play_mode = AutoPlayMode::AutoAll;
        // Intentionally leave legacy `manual_only_mode = true` to verify update_config clears it!
        cfg2.diange.manual_only_mode = true;
        engine.update_config(cfg2).unwrap();
        assert_eq!(
            engine.snapshot().config.diange.effective_auto_play_mode(),
            AutoPlayMode::AutoAll
        );
        assert!(!engine.snapshot().config.diange.manual_only_mode);

        // 4. Pause during Loading sets pending_pause_on_start and keeps state Paused
        let make_item = |id: &str, kind: MediaKind, mode: PlaybackMode| {
            QueueItem::new(
                MediaInfo {
                    title: format!("测试曲{id}"),
                    artist: "T".into(),
                    artists: vec!["T".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(120),
                    media_kind: kind,
                    meta: MediaMeta::new("nonexistent", id),
                },
                LiveUser::host(),
                mode,
                RequestPriority::Host,
                false,
            )
        };
        let loading_item = make_item("load1", MediaKind::Audio, PlaybackMode::AudioOnly);
        {
            let mut st = engine.state.write();
            reserve_play_slot(&mut st, &loading_item);
            assert_eq!(st.status, PlayerStatus::Loading);
        }
        engine.pause();
        {
            let st = engine.state.read();
            assert_eq!(st.status, PlayerStatus::Paused);
            assert!(st.pending_pause_on_start);
        }
        engine.resume();
        {
            let st = engine.state.read();
            assert_eq!(st.status, PlayerStatus::Loading);
            assert!(!st.pending_pause_on_start);
        }

        // 5. Double report_video_ended is strictly idempotent (cannot pop two queued songs!)
        let v_now = make_item("v_now", MediaKind::Video, PlaybackMode::VideoStage);
        let v_now_id = v_now.id.clone();
        let q1 = make_item("q1", MediaKind::Audio, PlaybackMode::AudioOnly);
        let q2 = make_item("q2", MediaKind::Audio, PlaybackMode::AudioOnly);
        {
            let mut st = engine.state.write();
            st.config.play_next_on_error = false;
            reserve_play_slot(&mut st, &v_now);
            st.status = PlayerStatus::Playing;
            st.queue = vec![q1.clone(), q2.clone()];
        }
        // Call report_video_ended twice concurrently for the same track_id
        let (r1, r2) = tokio::join!(
            engine.report_video_ended(&v_now_id),
            engine.report_video_ended(&v_now_id)
        );
        let _ = (r1, r2);
        // Only q1 was popped; q2 MUST remain intact in the queue!
        let snap_after = engine.snapshot();
        assert_eq!(
            snap_after.queue.len(),
            1,
            "double report_video_ended must pop only 1 track, remaining queue={}",
            snap_after.queue.len()
        );
        assert_eq!(snap_after.queue[0].media.title, "测试曲q2");

        // 6. RepeatOne: manual `play_next()` skips past current track to queued song, NOT replaying!
        let rep_now = make_item("rep_now", MediaKind::Audio, PlaybackMode::AudioOnly);
        let rep_next = make_item("rep_next", MediaKind::Audio, PlaybackMode::AudioOnly);
        {
            let mut st = engine.state.write();
            st.config.play_order_mode = PlayOrderMode::RepeatOne;
            st.config.play_next_on_error = false;
            reserve_play_slot(&mut st, &rep_now);
            st.status = PlayerStatus::Playing;
            st.queue = vec![rep_next.clone()];
        }
        let _ = engine.play_next().await;
        let snap_rep = engine.snapshot();
        assert_eq!(
            snap_rep.now_playing.as_ref().map(|n| n.item.media.title.as_str()),
            Some("测试曲rep_next"),
            "manual play_next in RepeatOne must skip to next track!"
        );

        // 7. Secret redaction & restoration covers OBS password AND all saved_rooms credentials
        {
            let mut st = engine.state.write();
            st.config.obs_ws.password = "super_obs_secret".into();
            st.config.saved_rooms = vec![
                SavedRoomProfile {
                    id: "direct1".into(),
                    label: "直连房".into(),
                    auto_connect: false,
                    target: RoomConnectionKind::BilibiliDirect {
                        room_id: 12345,
                        cookie_override: Some("SESSDATA=secret_cookie".into()),
                    },
                },
                SavedRoomProfile {
                    id: "open1".into(),
                    label: "开放平台房".into(),
                    auto_connect: false,
                    target: RoomConnectionKind::BilibiliOpenLive {
                        auth_code: "AUTH_SECRET".into(),
                        app_id: 999,
                        access_key_id: "AK_SECRET".into(),
                        access_key_secret: "SK_SECRET".into(),
                        endpoint: None,
                    },
                },
            ];
        }
        let backup = engine.export_backup();
        assert_eq!(backup.config.obs_ws.password, config::REDACTED_OBS_PASSWORD);
        match &backup.config.saved_rooms[0].target {
            RoomConnectionKind::BilibiliDirect { cookie_override, .. } => {
                assert_eq!(cookie_override.as_deref(), Some(config::REDACTED_OBS_PASSWORD));
            }
            _ => panic!("expected BilibiliDirect"),
        }
        match &backup.config.saved_rooms[1].target {
            RoomConnectionKind::BilibiliOpenLive {
                auth_code,
                access_key_id,
                access_key_secret,
                ..
            } => {
                assert_eq!(auth_code, config::REDACTED_OBS_PASSWORD);
                assert_eq!(access_key_id, config::REDACTED_OBS_PASSWORD);
                assert_eq!(access_key_secret, config::REDACTED_OBS_PASSWORD);
            }
            _ => panic!("expected BilibiliOpenLive"),
        }
        let mut restored = backup.config.clone();
        {
            let st = engine.state.read();
            restored.restore_redacted_secrets(&st.config);
        }
        assert_eq!(restored.obs_ws.password, "super_obs_secret");
        match &restored.saved_rooms[0].target {
            RoomConnectionKind::BilibiliDirect { cookie_override, .. } => {
                assert_eq!(cookie_override.as_deref(), Some("SESSDATA=secret_cookie"));
            }
            _ => panic!("expected BilibiliDirect"),
        }
        match &restored.saved_rooms[1].target {
            RoomConnectionKind::BilibiliOpenLive {
                auth_code,
                access_key_id,
                access_key_secret,
                ..
            } => {
                assert_eq!(auth_code, "AUTH_SECRET");
                assert_eq!(access_key_id, "AK_SECRET");
                assert_eq!(access_key_secret, "SK_SECRET");
            }
            _ => panic!("expected BilibiliOpenLive"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn album_pauses_on_request_saves_breakpoint_and_resumes_after_queue() {
        let dir = std::env::temp_dir().join(format!("ff_album_resume_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).unwrap();

        let make_media = |id: &str, title: &str| MediaInfo {
            title: title.into(),
            artist: "Jay".into(),
            artists: vec!["Jay".into()],
            album: "叶惠美".into(),
            cover: Picture::default(),
            duration_secs: Some(240),
            media_kind: MediaKind::Audio,
            meta: MediaMeta::new("local", id),
        };

        // Simulate album track #1 actively playing at 68.5s + track #2 waiting in album_queue
        let mut alb1 = QueueItem::new(
            make_media("alb1", "以父之名"),
            LiveUser::host(),
            PlaybackMode::AudioOnly,
            RequestPriority::Captain,
            false,
        );
        alb1.is_album = true;
        alb1.album_request_title = Some("叶惠美".into());
        let mut alb2 = QueueItem::new(
            make_media("alb2", "晴天"),
            LiveUser::host(),
            PlaybackMode::AudioOnly,
            RequestPriority::Captain,
            false,
        );
        alb2.is_album = true;
        alb2.album_request_title = Some("叶惠美".into());

        {
            let mut st = engine.state.write();
            st.config.play_next_on_error = false;
            st.status = PlayerStatus::Playing;
            st.now_playing = Some(NowPlaying {
                item: alb1.clone(),
                effective_mode: PlaybackMode::AudioOnly,
                stream_token: None,
                proxy_url: None,
                duration_secs: 240.0,
                position_secs: 68.5,
                position_at_ms: chrono::Utc::now().timestamp_millis(),
                video_quality_label: None,
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(Vec::new()),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Idle,
                lyric_matched_provider: None,
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
            st.album_queue.push(alb2);
        }

        // Enqueue a viewer/host song request -> must save paused album breakpoint at ~68.0s & preempt!
        let _ = engine
            .enqueue_manual(make_media("req1", "夜曲"), PlaybackMode::AudioOnly, false)
            .await;

        let snap = engine.snapshot();
        assert_eq!(
            snap.now_playing.as_ref().map(|n| n.item.media.title.as_str()),
            Some("夜曲"),
            "song request must preempt active album playback"
        );
        let paused = snap
            .paused_album_track
            .as_ref()
            .expect("paused album breakpoint must be saved");
        assert_eq!(paused.item.media.title, "以父之名");
        assert!(
            (paused.position_secs - 68.0).abs() < 0.2,
            "breakpoint should rewind 0.5s cleanly, got {}",
            paused.position_secs
        );
        assert_eq!(snap.album_queue.len(), 1);
        assert!(has_next_playable_track(&engine.state.read()));

        // Verify next track after queue empties resumes the paused album track at its exact breakpoint!
        let _ = engine.play_next_with_reason(false, true).await;
        let resumed_snap = engine.snapshot();
        assert_eq!(
            resumed_snap
                .now_playing
                .as_ref()
                .map(|n| n.item.media.title.as_str()),
            Some("以父之名")
        );
        assert!(
            (resumed_snap.now_playing.as_ref().unwrap().initial_seek_secs - 68.0).abs() < 0.2
        );
        assert!(resumed_snap.paused_album_track.is_none());

        // After paused track #1 finishes, album_queue track #2 ("晴天") plays next in original album order!
        let _ = engine.play_next_with_reason(false, true).await;
        let track2_snap = engine.snapshot();
        assert_eq!(
            track2_snap
                .now_playing
                .as_ref()
                .map(|n| n.item.media.title.as_str()),
            Some("晴天")
        );
        assert!(track2_snap.album_queue.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn audio_only_auto_plays_bilibili_audio_mode_tracks_while_deferring_video_stage() {
        let dir = std::env::temp_dir().join(format!("ff_bsong_auto_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).unwrap();
        engine.set_auto_play_mode(AutoPlayMode::AudioOnlyAuto);

        let bv_media = MediaInfo {
            title: "B站音乐".into(),
            artist: "UP主".into(),
            artists: vec!["UP主".into()],
            album: "Bilibili".into(),
            cover: Picture::default(),
            duration_secs: Some(180),
            media_kind: MediaKind::Video,
            meta: MediaMeta::new("bilibili-video", "BV1xx411c7mD"),
        };

        // VideoStage BV item stays deferred in queue under AudioOnlyAuto
        let _ = engine
            .enqueue_manual(bv_media.clone(), PlaybackMode::VideoStage, false)
            .await;
        {
            let st = engine.state.read();
            assert_eq!(st.queue.len(), 1);
            assert!(st.now_playing.is_none());
            assert!(!has_next_playable_track(&st));
        }

        // AudioOnly BV item (like `点b歌`) MUST auto-play / be considered playable under AudioOnlyAuto!
        let mut b_audio_item = QueueItem::new(
            bv_media,
            LiveUser::host(),
            PlaybackMode::AudioOnly,
            RequestPriority::Normal,
            false,
        );
        b_audio_item.media.title = "点B歌纯音频".into();
        {
            let mut st = engine.state.write();
            st.queue.push(b_audio_item);
            assert!(
                has_next_playable_track(&st),
                "AudioOnly bilibili-video track must be auto-playable in AudioOnlyAuto!"
            );
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn video_progress_master_slave_arbitration_blocks_ping_pong_in_both_modes() {
        let dir = std::env::temp_dir().join(format!("ff_vsync_arb_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).unwrap();

        let track_id = "vid-sync-1".to_string();
        {
            let mut st = engine.state.write();
            let mut item = QueueItem::new(
                MediaInfo {
                    title: "BV测试".into(),
                    artist: "UP".into(),
                    artists: vec![],
                    album: "Bilibili".into(),
                    cover: Picture::default(),
                    duration_secs: Some(300),
                    media_kind: MediaKind::Video,
                    meta: MediaMeta::new("bilibili-video", "BV1xx411c7mD"),
                },
                LiveUser::host(),
                PlaybackMode::VideoStage,
                RequestPriority::Host,
                false,
            );
            item.id = track_id.clone();
            st.status = PlayerStatus::Playing;
            st.now_playing = Some(NowPlaying {
                item,
                effective_mode: PlaybackMode::VideoStage,
                stream_token: None,
                proxy_url: None,
                duration_secs: 300.0,
                position_secs: 0.0,
                position_at_ms: chrono::Utc::now().timestamp_millis(),
                video_quality_label: None,
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(Vec::new()),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Idle,
                lyric_matched_provider: None,
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
            st.config.video_audio_output = config::VideoAudioOutput::DesktopPreview;
        }

        // In DesktopPreview mode, Desktop is Master; lagging OBS reports must be ignored!
        engine.report_video_progress_with_origin(&track_id, 42.0, 300.0, false);
        engine.report_video_progress_with_origin(&track_id, 39.0, 300.0, true);
        assert!(
            (engine.state.read().now_playing.as_ref().unwrap().position_secs - 42.0).abs() < 0.01,
            "OBS slave report must not overwrite Desktop master clock in DesktopPreview mode"
        );

        // Switch to ObsOverlay mode: OBS is Master; lagging Desktop reports must be ignored!
        engine.state.write().config.video_audio_output = config::VideoAudioOutput::ObsOverlay;
        engine.report_video_progress_with_origin(&track_id, 55.0, 300.0, true);
        engine.report_video_progress_with_origin(&track_id, 51.0, 300.0, false);
        assert!(
            (engine.state.read().now_playing.as_ref().unwrap().position_secs - 55.0).abs() < 0.01,
            "Desktop slave report must not overwrite OBS master clock in ObsOverlay mode"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn developer_priority_danmaku_only_honored_for_privileged_uid() {
        let dir = std::env::temp_dir().join(format!("ff_dev_prio_{}", Uuid::new_v4().simple()));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).unwrap();

        // Non-privileged viewer cannot change developer priority
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                user: LiveUser {
                    uid: "9999999".into(),
                    name: "普通人".into(),
                    is_anchor: false,
                    is_admin: true,
                    guard_level: 1,
                    medal: None,
                },
                text: "优先度 无粉丝".into(),
                timestamp_ms: 0,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(engine.snapshot().developer_priority_override, None);

        // Disclosed privileged UID switches to Normal, then Captain, then back to Developer
        let dev_user = LiveUser {
            uid: config::DEFAULT_PRIVILEGED_UID.into(),
            name: "开发者".into(),
            is_anchor: false,
            is_admin: false,
            guard_level: 0,
            medal: None,
        };
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                user: dev_user.clone(),
                text: "优先度 无粉丝".into(),
                timestamp_ms: 0,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(
            engine.snapshot().developer_priority_override,
            Some(RequestPriority::Normal)
        );

        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                user: dev_user.clone(),
                text: "优先度 舰长".into(),
                timestamp_ms: 0,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(
            engine.snapshot().developer_priority_override,
            Some(RequestPriority::Captain)
        );

        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                user: dev_user,
                text: "优先度 开发者".into(),
                timestamp_ms: 0,
                sc_price_cny: None,
            })
            .await;
        assert_eq!(engine.snapshot().developer_priority_override, None);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn enqueue_manual_nowait_returns_immediately_and_set_volume_emits_config_updated() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_nowait_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).expect("init engine");
        let mut rx = engine.events.subscribe();

        let mk_media = |id: &str, title: &str| MediaInfo {
            title: title.into(),
            artist: "测试歌手".into(),
            artists: vec!["测试歌手".into()],
            album: String::new(),
            cover: Picture::default(),
            duration_secs: Some(180),
            media_kind: MediaKind::Audio,
            meta: MediaMeta::new("local", id),
        };

        let t0 = std::time::Instant::now();
        let item1 = engine.enqueue_manual_nowait(
            mk_media("nonexistent-fast-1", "秒响应测试一"),
            PlaybackMode::AudioOnly,
            true,
        );
        assert!(
            t0.elapsed() < Duration::from_millis(300),
            "enqueue_manual_nowait must return immediately without awaiting media prep"
        );
        let gen1 = engine.state.read().play_generation;
        assert!(gen1 >= 1);

        let item2 = engine.enqueue_manual_nowait(
            mk_media("nonexistent-fast-2", "秒响应测试二"),
            PlaybackMode::AudioOnly,
            true,
        );
        let gen2 = engine.state.read().play_generation;
        assert!(
            gen2 > gen1,
            "rapid consecutive play_now must monotonically advance play_generation"
        );
        assert_ne!(item1.id, item2.id);

        // Drain earlier events, then assert `set_volume` emits lightweight ConfigUpdated (not Snapshot)
        while rx.try_recv().is_ok() {}
        engine.set_volume(0.42);
        assert!((engine.snapshot().config.volume - 0.42).abs() < 0.001);
        let mut saw_config_updated = false;
        let mut saw_full_snapshot = false;
        while let Ok(ev) = rx.try_recv() {
            match ev {
                EngineEvent::ConfigUpdated(cfg) => {
                    if (cfg.volume - 0.42).abs() < 0.001 {
                        saw_config_updated = true;
                    }
                }
                EngineEvent::Snapshot(_) => {
                    saw_full_snapshot = true;
                }
                _ => {}
            }
        }
        assert!(saw_config_updated, "set_volume must emit lightweight ConfigUpdated");
        assert!(
            !saw_full_snapshot,
            "set_volume must NOT broadcast heavy full Snapshot"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn sync_engine_commands_from_non_tokio_os_thread_never_panic() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_non_tokio_sync_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).expect("init engine");

        let mk_media = |id: &str, title: &str| MediaInfo {
            title: title.into(),
            artist: "测试歌手".into(),
            artists: vec!["测试歌手".into()],
            album: String::new(),
            cover: Picture::default(),
            duration_secs: Some(180),
            media_kind: MediaKind::Audio,
            meta: MediaMeta::new("local", id),
        };

        // Seed a queue item and a playlist item so play_queue_item_nowait / play_playlist_item_nowait
        // exercise the full sync-spawn path on an OS thread without a Tokio runtime (like Tauri's main thread).
        let queued = engine.enqueue_manual_nowait(
            mk_media("non-tokio-q1", "队列同步播放测试"),
            PlaybackMode::AudioOnly,
            false,
        );
        let pl = engine.create_playlist("同步线程歌单".into());
        engine.add_media_to_playlist(Some(&pl.id), mk_media("non-tokio-p1", "歌单同步播放测试"));
        let pl_item_id = engine
            .snapshot()
            .saved_playlists
            .iter()
            .find(|p| p.id == pl.id)
            .and_then(|p| p.items.first())
            .map(|i| i.id.clone())
            .expect("playlist item");

        let eng_for_thread = Arc::clone(&engine);
        let queued_id = queued.id.clone();
        let pl_id = pl.id.clone();

        // Spawn a raw OS thread with NO Tokio runtime entered — mirrors Tauri sync #[tauri::command] on Windows main thread.
        std::thread::spawn(move || {
            assert!(
                tokio::runtime::Handle::try_current().is_err(),
                "test thread must NOT have an ambient Tokio runtime"
            );

            // 1. play_next_nowait (the exact crash site at playback.rs:741)
            eng_for_thread.play_next_nowait();

            // 2. enqueue_manual_nowait(play_now = true)
            let _ = eng_for_thread.enqueue_manual_nowait(
                mk_media("non-tokio-now", "立即播放测试"),
                PlaybackMode::AudioOnly,
                true,
            );

            // 3. play_queue_item_nowait
            let _ = eng_for_thread.play_queue_item_nowait(&queued_id);

            // 4. play_playlist_item_nowait
            eng_for_thread
                .play_playlist_item_nowait(&pl_id, &pl_item_id)
                .expect("play_playlist_item_nowait on non-tokio thread");

            // 5. set_volume (debounced background save via stored rt_handle)
            eng_for_thread.set_volume(0.63);

            // 6. connect_room / disconnect_room (LiveRoomManager uses stored rt_handle)
            eng_for_thread.connect_room(123456, None);
            eng_for_thread.disconnect_room();
        })
        .join()
        .expect("sync engine commands on a non-Tokio OS thread must NEVER panic");

        // Let debounced tasks settle briefly and verify volume updated cleanly
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!((engine.snapshot().config.volume - 0.63).abs() < 0.001);

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn video_volume_is_independent_and_danmaku_routes_by_active_mode() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_video_vol_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");

        // 1. Set music volume and video volume independently -> neither alters the other
        engine.set_volume(0.35);
        engine.set_video_volume(0.88);
        let snap = engine.snapshot();
        assert!((snap.config.volume - 0.35).abs() < 1e-4);
        assert!((snap.config.video_volume - 0.88).abs() < 1e-4);

        // 2. Danmaku `yinliang` during AudioOnly adjusts music volume ONLY
        let admin = LiveUser {
            uid: "777".into(),
            name: "房管".into(),
            is_anchor: false,
            is_admin: true,
            guard_level: 0,
            medal: None,
        };
        {
            let mut st = engine.state.write();
            st.config.yinliang.enabled = true;
            st.now_playing = Some(NowPlaying {
                item: QueueItem::new(
                    MediaInfo {
                        title: "音乐曲目".into(),
                        artist: "歌手".into(),
                        artists: vec!["歌手".into()],
                        album: String::new(),
                        cover: Picture::default(),
                        duration_secs: Some(180),
                        media_kind: MediaKind::Audio,
                        meta: MediaMeta::new("netease", "1001"),
                    },
                    LiveUser::host(),
                    PlaybackMode::AudioOnly,
                    RequestPriority::Normal,
                    false,
                ),
                effective_mode: PlaybackMode::AudioOnly,
                stream_token: None,
                proxy_url: None,
                duration_secs: 180.0,
                position_secs: 10.0,
                position_at_ms: 0,
                video_quality_label: None,
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(vec![]),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Idle,
                lyric_matched_provider: None,
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
        }
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "音量 50%".into(),
                user: admin.clone(),
                timestamp_ms: 10,
                sc_price_cny: None,
            })
            .await;
        let snap_audio = engine.snapshot();
        assert!((snap_audio.config.volume - 0.50).abs() < 1e-4);
        assert!(
            (snap_audio.config.video_volume - 0.88).abs() < 1e-4,
            "AudioOnly danmaku volume must not mutate video_volume"
        );

        // 3. Danmaku `yinliang` during VideoStage adjusts video_volume ONLY (music volume untouched!)
        {
            let mut st = engine.state.write();
            if let Some(np) = st.now_playing.as_mut() {
                np.effective_mode = PlaybackMode::VideoStage;
            }
        }
        engine
            .handle_danmaku(DanmakuMessage {
                room_id: 1,
                text: "音量 40%".into(),
                user: admin,
                timestamp_ms: 20,
                sc_price_cny: None,
            })
            .await;
        let snap_video = engine.snapshot();
        assert!(
            (snap_video.config.volume - 0.50).abs() < 1e-4,
            "VideoStage danmaku volume must not mutate music volume"
        );
        assert!(
            (snap_video.config.video_volume - 0.40).abs() < 1e-4,
            "VideoStage danmaku volume should adjust video_volume to 0.40"
        );

        // 4. Playlist provenance stamps source_playlist_id + source_playlist_item_id on picked items
        let pl = engine.create_playlist("晚安闲时歌单".into());
        engine.add_media_to_playlist(
            Some(&pl.id),
            MediaInfo {
                title: "夜航星".into(),
                artist: "不才".into(),
                artists: vec!["不才".into()],
                album: String::new(),
                cover: Picture::default(),
                duration_secs: Some(210),
                media_kind: MediaKind::Audio,
                meta: MediaMeta::new("netease", "998877"),
            },
        );
        let pl_item_id = engine
            .snapshot()
            .saved_playlists
            .iter()
            .find(|p| p.id == pl.id)
            .and_then(|p| p.items.first())
            .map(|i| i.id.clone())
            .expect("playlist item id");
        engine
            .play_playlist_item_nowait(&pl.id, &pl_item_id)
            .expect("play playlist item");
        let np_after = engine.snapshot().now_playing.expect("now playing");
        assert_eq!(np_after.item.source_playlist_id.as_deref(), Some(pl.id.as_str()));
        assert_eq!(
            np_after.item.source_playlist_item_id.as_deref(),
            Some(pl_item_id.as_str())
        );

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn track_lyric_offset_applies_to_active_line_and_resets_ephemerally_on_next_track() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_track_lyric_offset_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).expect("engine init");

        let lyrics = vec![Lyrics {
            lang: "zh".into(),
            lines: vec![
                LyricLine::simple(10.0, "第一句"),
                LyricLine::simple(12.0, "第二句"),
            ],
        }];
        let make_track = |id: &str, title: &str| {
            QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "测试歌手".into(),
                    artists: vec!["测试歌手".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("qq", id),
                },
                LiveUser::host(),
                PlaybackMode::AudioOnly,
                RequestPriority::Normal,
                false,
            )
        };
        let item1 = make_track("t1", "歌A");
        {
            let mut st = engine.state.write();
            st.status = PlayerStatus::Paused;
            st.config.lyric_offset_ms = 0;
            st.now_playing = Some(NowPlaying {
                item: item1,
                effective_mode: PlaybackMode::AudioOnly,
                stream_token: None,
                proxy_url: None,
                duration_secs: 180.0,
                position_secs: 11.2,
                position_at_ms: chrono::Utc::now().timestamp_millis(),
                video_quality_label: None,
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(lyrics),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Native,
                lyric_matched_provider: Some("qq".into()),
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
        }

        // At 11.2s with 0ms offset -> "第一句"
        let snap0 = engine.snapshot();
        assert_eq!(
            snap0.now_playing.as_ref().unwrap().lyric_now.as_ref().unwrap().now.text,
            "第一句"
        );

        // Nudge +1000ms ephemerally -> effective lyric time = 12.2s -> "第二句"
        let applied = engine.set_track_lyric_offset_ms(1000, Some("internal".into()));
        assert_eq!(applied, 1000);
        let snap1 = engine.snapshot();
        assert_eq!(snap1.config.lyric_offset_ms, 0, "must never persist into global config");
        assert_eq!(snap1.now_playing.as_ref().unwrap().track_lyric_offset_ms, 1000);
        assert_eq!(
            snap1.now_playing.as_ref().unwrap().lyric_now.as_ref().unwrap().now.text,
            "第二句"
        );
        assert_eq!(
            snap1.stage_output.as_ref().unwrap().track_lyric_offset_ms,
            1000
        );

        // Next track reserves a fresh slot -> ephemeral track offset resets to 0 automatically!
        let item2 = make_track("t2", "歌B");
        {
            let mut st = engine.state.write();
            let _ = super::reserve_play_slot(&mut st, &item2);
        }
        let snap2 = engine.snapshot();
        assert_eq!(snap2.now_playing.as_ref().unwrap().track_lyric_offset_ms, 0);
        assert!(!snap2.now_playing.as_ref().unwrap().lyrics_manually_locked);

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn pitch_ephemeral_lifecycle_repeat_one_preservation_and_capability_guards() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_pitch_lifecycle_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new_without_capture(Some(dir.clone())).unwrap();

        let make_audio = |id: &str, title: &str| {
            let mut item = QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "测试歌手".into(),
                    artists: vec!["测试歌手".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("netease", id),
                },
                LiveUser::host(),
                PlaybackMode::AudioOnly,
                RequestPriority::Normal,
                false,
            );
            item.id = id.into();
            item
        };

        let make_video = |id: &str, title: &str| {
            let mut item = QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "UP主".into(),
                    artists: vec!["UP主".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(200),
                    media_kind: MediaKind::Video,
                    meta: MediaMeta::new("bilibili-video", id),
                },
                LiveUser::host(),
                PlaybackMode::VideoStage,
                RequestPriority::Normal,
                false,
            );
            item.id = id.into();
            item
        };

        // 1. Supported on idle / internal AudioOnly, clamps to -6..=+6
        let (semi, pf, cap) = engine.set_pitch(9, Some(true)).unwrap();
        assert_eq!(semi, 6);
        assert!(pf);
        assert_eq!(cap, crate::model::PitchCapability::Supported);
        assert_eq!(engine.snapshot().pitch_semitones, 6);

        // Strictly NEVER persisted into config JSON!
        let cfg_json = serde_json::to_string(&engine.snapshot().config).unwrap();
        assert!(!cfg_json.contains("pitch_semitones"));

        // 2. RepeatOne replay preserves active pitch
        let track_a = make_audio("p1", "歌A");
        {
            let mut st = engine.state.write();
            let _ = super::reserve_play_slot_with_options(&mut st, &track_a, 0.0, true);
        }
        assert_eq!(engine.snapshot().pitch_semitones, 6);

        // 3. Normal next track resets pitch to 0 automatically
        let track_b = make_audio("p2", "歌B");
        {
            let mut st = engine.state.write();
            let _ = super::reserve_play_slot(&mut st, &track_b);
        }
        assert_eq!(engine.snapshot().pitch_semitones, 0);

        // 4. Relative adjust & stop reset
        let (semi2, _, _) = engine.adjust_pitch(-2).unwrap();
        assert_eq!(semi2, -2);
        engine.stop();
        assert_eq!(engine.snapshot().pitch_semitones, 0);

        // 5. VideoStage reports authoritative Unsupported with reason and blocks non-zero pitch
        let vid = make_video("v1", "BV视频");
        {
            let mut st = engine.state.write();
            let _ = super::reserve_play_slot(&mut st, &vid);
        }
        let snap_v = engine.snapshot();
        assert!(matches!(
            snap_v.pitch_capability,
            crate::model::PitchCapability::Unsupported { ref reason } if reason.contains("视频")
        ));
        assert!(engine.set_pitch(2, None).is_err());

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn seek_anti_rollback_guard_blocks_stale_short_and_long_ticks_then_converges() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_seek_guard_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");
        let item = QueueItem::new(
            MediaInfo {
                title: "Seek Test".into(),
                artist: "Singer".into(),
                artists: vec!["Singer".into()],
                album: String::new(),
                cover: Picture::default(),
                duration_secs: Some(240),
                media_kind: MediaKind::Audio,
                meta: MediaMeta::new("local", "local-seek-1"),
            },
            LiveUser::host(),
            PlaybackMode::AudioOnly,
            RequestPriority::Host,
            false,
        );
        let track_id = item.id.clone();
        {
            let mut st = engine.state.write();
            st.status = PlayerStatus::Playing;
            st.now_playing = Some(NowPlaying {
                item,
                effective_mode: PlaybackMode::AudioOnly,
                stream_token: None,
                proxy_url: None,
                duration_secs: 240.0,
                position_secs: 30.0,
                position_at_ms: 0,
                video_quality_label: None,
                initial_seek_secs: 0.0,
                measured_lufs: None,
                loudness_gain_db: None,
                lyrics: Arc::new(vec![]),
                lyric_now: None,
                lyric_trans: None,
                lyric_roma: None,
                lyric_match_status: crate::model::LyricMatchStatus::Idle,
                lyric_matched_provider: None,
                lyrics_manually_locked: false,
                track_lyric_offset_ms: 0,
            });
        }

        // 1. Short forward nudge (30.0s -> 30.6s): stale 30.0s tick must NOT snap back!
        engine.seek(30.6);
        engine.update_playback_position(&track_id, 30.0, None, false);
        assert!(
            (engine.snapshot().now_playing.as_ref().unwrap().position_secs - 30.6).abs() < 0.01,
            "stale 30.0s tick after short 0.6s seek must be dropped"
        );

        // 2. Large jump (30.6s -> 125.0s): stale 30.8s tick must NOT snap back!
        engine.seek(125.0);
        engine.update_playback_position(&track_id, 30.8, None, false);
        assert!(
            (engine.snapshot().now_playing.as_ref().unwrap().position_secs - 125.0).abs() < 0.01,
            "stale 30.8s tick after jump to 125.0s must be dropped"
        );

        // 3. Genuine post-seek tick (125.15s) MUST be accepted and clear the seek guard!
        engine.update_playback_position(&track_id, 125.15, None, false);
        assert!(
            (engine.snapshot().now_playing.as_ref().unwrap().position_secs - 125.15).abs() < 0.01,
            "genuine post-seek tick must converge cleanly"
        );

        // 4. Backward nudge (125.15s -> 124.5s): stale 125.15s tick must NOT snap forward!
        engine.seek(124.5);
        engine.update_playback_position(&track_id, 125.15, None, false);
        assert!(
            (engine.snapshot().now_playing.as_ref().unwrap().position_secs - 124.5).abs() < 0.01,
            "stale ahead tick after short backward nudge must be dropped"
        );

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn stage_lyric_plane_toggle_and_auto_rules_with_ephemeral_override() {
        use crate::config::{
            CompositeEffectLayerMode, CompositeLyricAutoPlaneRule, CompositePlane,
        };

        let dir = std::env::temp_dir().join(format!(
            "firefly_lyric_plane_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");

        // 1. Enable 2-layer sandwich in Manual mode -> toggle persists Back <-> Front
        let mut cfg = engine.snapshot().config;
        cfg.spout.stage_composite.enabled = true;
        cfg.spout.composite_options.effect_layer_mode = CompositeEffectLayerMode::FgOnly;
        cfg.spout.composite_options.lyric_auto_plane_rule = CompositeLyricAutoPlaneRule::Manual;
        engine.update_config(cfg).expect("save config");

        assert_eq!(engine.snapshot().effective_lyric_plane, CompositePlane::Front);
        let (p1, ov1) = engine.toggle_stage_lyric_plane(None).expect("toggle manual");
        assert_eq!(p1, CompositePlane::Back);
        assert!(!ov1);
        assert_eq!(
            engine
                .snapshot()
                .config
                .spout
                .composite_options
                .plane_assignments
                .effect_lyrics,
            CompositePlane::Back
        );

        // 2. Switch to `QueueFrontIdleBack`: idle track -> Back, viewer request -> Front
        let mut cfg2 = engine.snapshot().config;
        cfg2.spout.composite_options.lyric_auto_plane_rule =
            CompositeLyricAutoPlaneRule::QueueFrontIdleBack;
        engine.update_config(cfg2).expect("save auto rule");

        let make_np = |provider: &str, is_idle: bool| NowPlaying {
            item: QueueItem::new(
                MediaInfo {
                    title: "Plane Test".into(),
                    artist: "Singer".into(),
                    artists: vec!["Singer".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new(provider, "id-1"),
                },
                LiveUser::host(),
                PlaybackMode::AudioOnly,
                RequestPriority::Normal,
                is_idle,
            ),
            effective_mode: PlaybackMode::AudioOnly,
            stream_token: None,
            proxy_url: None,
            duration_secs: 180.0,
            position_secs: 10.0,
            position_at_ms: 0,
            video_quality_label: None,
            initial_seek_secs: 0.0,
            measured_lufs: None,
            loudness_gain_db: None,
            lyrics: Arc::new(vec![]),
            lyric_now: None,
            lyric_trans: None,
            lyric_roma: None,
            lyric_match_status: crate::model::LyricMatchStatus::Idle,
            lyric_matched_provider: None,
            lyrics_manually_locked: false,
            track_lyric_offset_ms: 0,
        };

        {
            let mut st = engine.state.write();
            st.status = PlayerStatus::Playing;
            st.now_playing = Some(make_np("netease", true));
        }
        assert_eq!(engine.snapshot().effective_lyric_plane, CompositePlane::Back);
        assert!(!engine.snapshot().lyric_plane_overridden);

        // Ephemeral manual override mid-song moves idle track to Front without changing config
        let (p2, ov2) = engine.toggle_stage_lyric_plane(None).expect("override");
        assert_eq!(p2, CompositePlane::Front);
        assert!(ov2);
        assert_eq!(engine.snapshot().effective_lyric_plane, CompositePlane::Front);
        assert!(engine.snapshot().lyric_plane_overridden);

        // Stopping clears ephemeral override
        engine.stop();
        assert!(!engine.snapshot().lyric_plane_overridden);

        // Viewer request (`is_idle = false`) resolves Front automatically
        {
            let mut st = engine.state.write();
            st.status = PlayerStatus::Playing;
            st.now_playing = Some(make_np("netease", false));
        }
        assert_eq!(engine.snapshot().effective_lyric_plane, CompositePlane::Front);

        // 3. Switch to `SingingSourceFront`: normal netease -> Back, `kugou-instr` -> Front
        let mut cfg3 = engine.snapshot().config;
        cfg3.spout.composite_options.lyric_auto_plane_rule =
            CompositeLyricAutoPlaneRule::SingingSourceFront;
        engine.update_config(cfg3).expect("save singing rule");
        assert_eq!(engine.snapshot().effective_lyric_plane, CompositePlane::Back);

        {
            let mut st = engine.state.write();
            st.now_playing = Some(make_np("kugou-instr", false));
        }
        assert_eq!(engine.snapshot().effective_lyric_plane, CompositePlane::Front);

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// P0 regression test: adjusting music/video volume starts a 220ms debounced SQLite persist;
    /// any concurrent non-volume config change (`set_muted`, `update_config`) within that window
    /// MUST NOT be silently overwritten when the debounced timer fires.
    #[tokio::test]
    async fn debounced_volume_save_never_clobbers_concurrent_config_updates() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_vol_clobber_test_{}",
            Uuid::new_v4().simple()
        ));
        let engine = FireflyEngine::new(Some(dir.clone())).expect("init engine");

        // 1. Trigger debounced music & video volume writes (220ms delay)
        engine.set_volume(0.61);
        engine.set_video_volume(0.42);

        // 2. Immediately (within the 220ms window) apply a non-volume config update & mute toggle
        let mut updated = engine.snapshot().config;
        updated.use_idle_playlist = !updated.use_idle_playlist;
        updated.diange.queue_max = 77;
        let expected_idle = updated.use_idle_playlist;
        engine.update_config(updated).expect("update_config");
        engine.set_muted(true);

        // 3. Wait past the 220ms debounce window so any stale pending task fires
        tokio::time::sleep(std::time::Duration::from_millis(360)).await;

        // 4. Reload directly from SQLite and verify NONE of the concurrent mutations were reverted!
        let persisted = engine.storage.load_config();
        assert_eq!(
            persisted.diange.queue_max, 77,
            "Debounced volume save overwrote newer queue_max in SQLite!"
        );
        assert_eq!(
            persisted.use_idle_playlist, expected_idle,
            "Debounced volume save overwrote newer use_idle_playlist in SQLite!"
        );
        assert!(
            persisted.muted,
            "Debounced volume save overwrote newer muted=true in SQLite!"
        );
        assert!((persisted.volume - 0.61).abs() < 1e-4);
        assert!((persisted.video_volume - 0.42).abs() < 1e-4);

        // 5. Also verify standalone debounced volume save STILL persists when no concurrent write occurs
        engine.set_volume(0.83);
        tokio::time::sleep(std::time::Duration::from_millis(360)).await;
        let persisted2 = engine.storage.load_config();
        assert!((persisted2.volume - 0.83).abs() < 1e-4);
        assert!(!persisted2.muted, "Raising volume >0 should unmute and persist");

        engine.prepare_shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// P1 fault-injection regression test: if external `mpv` fails to start/connect,
    /// `AudioController` must fail cleanly and retain `NativeRodio` without hanging in `Loading`.
    #[tokio::test]
    async fn missing_mpv_binary_fails_cleanly_and_retains_native_rodio() {
        let dir = std::env::temp_dir().join(format!(
            "firefly_mpv_fallback_test_{}",
            Uuid::new_v4().simple()
        ));
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        let hub = Arc::new(firefly_audiocap::SpectrumHub::new());
        let ctrl = crate::player::AudioController::spawn(
            dir.join("cache"),
            None,
            crate::config::AudioBackendKind::NativeRodio,
            "definitely_missing_mpv_binary_xyz_999".into(),
            String::new(),
            crate::config::LoudnessConfig::default(),
            hub,
            tx,
            tokio::runtime::Handle::current(),
        );
        assert_eq!(ctrl.active_backend(), crate::config::AudioBackendKind::NativeRodio);

        let err = ctrl.configure_backend(
            crate::config::AudioBackendKind::MpvIpc,
            "definitely_missing_mpv_binary_xyz_999".into(),
            String::new(),
            None,
            crate::config::LoudnessConfig::default(),
        );
        assert!(err.is_err());
        assert_eq!(ctrl.active_backend(), crate::config::AudioBackendKind::NativeRodio);

        ctrl.stop();
        let _ = std::fs::remove_dir_all(&dir);
    }
