import React, { useEffect, useMemo, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import type { EffectModInfo, EffectWidgetConfig } from "../../types";
import {
  CANVAS_ASPECT_PRESETS,
  EFFECT_BG_MODES,
  EFFECT_VISUALIZER_PRESETS,
} from "../darkroom/darkroomPresets";
import {
  MobileColorSwatches,
  MobileFontSelect,
  MobileSlider,
  MobileToggle,
} from "./RemoteDarkroomControls";
import { EffectArtSignature } from "./RemoteDarkroomPreview";
import { hapticTick } from "../../remote/remotePhysics";

interface RemoteDarkroomEffectChannelProps {
  effectCfg: EffectWidgetConfig;
  boardAccent: string;
  mods: EffectModInfo[];
  systemFonts: string[];
  loadingFonts: boolean;
  onRefreshFonts: () => void;
  onSwitchMode: (mode: string, label?: string) => void;
  onUpdateEffect: (patch: Partial<EffectWidgetConfig>) => void;
}

type EffectSubBank = "presets" | "canvas" | "color" | "type";
type EffectGroupFilter = "all" | "dom" | "canvas" | "pixi" | "webgl3d";

const EFFECT_GROUPS: { id: EffectGroupFilter; label: string }[] = [
  { id: "all", label: "全部 18" },
  { id: "dom", label: "DOM 极速" },
  { id: "canvas", label: "Canvas" },
  { id: "pixi", label: "PixiJS 8" },
  { id: "webgl3d", label: "WebGL 3D" },
];

export const RemoteDarkroomEffectChannel: React.FC<RemoteDarkroomEffectChannelProps> = React.memo(({
  effectCfg,
  boardAccent,
  mods,
  systemFonts,
  loadingFonts,
  onRefreshFonts,
  onSwitchMode,
  onUpdateEffect,
}) => {
  const [bank, setBank] = useState<EffectSubBank>("presets");
  const [groupFilter, setGroupFilter] = useState<EffectGroupFilter>("all");
  const [customW, setCustomW] = useState(String(effectCfg.width));
  const [customH, setCustomH] = useState(String(effectCfg.height));

  useEffect(() => {
    setCustomW(String(effectCfg.width));
    setCustomH(String(effectCfg.height));
  }, [effectCfg.width, effectCfg.height]);

  const isCustomModActive = !EFFECT_VISUALIZER_PRESETS.some((p) => p.id === effectCfg.mode);
  const enabledMods = useMemo(() => mods.filter((m) => m.enabled && !m.error), [mods]);

  const filteredPresets = useMemo(() => {
    if (groupFilter === "all") return EFFECT_VISUALIZER_PRESETS;
    return EFFECT_VISUALIZER_PRESETS.filter((p) => p.group === groupFilter);
  }, [groupFilter]);

  const applyCustomCanvas = () => {
    const w = Math.min(7680, Math.max(320, Math.round(Number(customW) || effectCfg.width)));
    const h = Math.min(4320, Math.max(240, Math.round(Number(customH) || effectCfg.height)));
    setCustomW(String(w));
    setCustomH(String(h));
    onUpdateEffect({ width: w, height: h });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Sub-bank switcher */}
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--canto-surface-2)] p-1">
        {(
          [
            { id: "presets", label: "18套预设" },
            { id: "canvas", label: "画布比例" },
            { id: "color", label: "色彩光影" },
            { id: "type", label: "字型律动" },
          ] as { id: EffectSubBank; label: string }[]
        ).map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => setBank(b.id)}
            className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
              bank === b.id
                ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                : "text-[var(--canto-ink-muted)]"
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>

      {/* Bank 1: 18 Built-in Presets + Read-only Enabled Mods */}
      {bank === "presets" && (
        <div className="flex flex-col gap-2.5">
          {isCustomModActive && (
            <div className="flex items-center justify-between rounded-xl border border-violet-400/40 bg-violet-500/12 px-3 py-2 text-[11px] text-violet-200">
              <span>当前运行第三方模组</span>
              <span className="canto-mono font-semibold">{effectCfg.mode}</span>
            </div>
          )}

          <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
            {EFFECT_GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroupFilter(g.id)}
                className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                  groupFilter === g.id
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {/* 35mm Filmstrip Contact-Sheet Reel for 18 Folia Presets */}
          <div className="grid grid-cols-2 gap-2.5">
            {filteredPresets.map((preset) => {
              const active = effectCfg.mode === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    hapticTick();
                    onSwitchMode(preset.id, preset.name);
                  }}
                  className={`group flex flex-col overflow-hidden rounded-2xl border text-left transition active:scale-[0.97] ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12 shadow-[0_6px_22px_rgba(0,0,0,0.22)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/80"
                  }`}
                >
                  {/* 35mm Cinema Filmstrip Art Vignette */}
                  <div
                    data-canto-keep-dark="true"
                    className="relative flex h-[54px] w-full flex-col justify-between overflow-hidden border-b border-white/10 bg-[#0c0f17] px-2 py-1"
                  >
                    {/* Top Sprocket Perforations */}
                    <div className="flex items-center justify-between gap-1 opacity-45">
                      <span className="canto-mono text-[8px] tracking-wider text-white/75">
                        {preset.code}
                      </span>
                      <div className="flex items-center gap-1">
                        {[0, 1, 2, 3].map((dot) => (
                          <span key={dot} className="h-1 w-1.5 rounded-[1px] bg-white/35" />
                        ))}
                      </div>
                      <span className="canto-mono text-[7.5px] text-white/60">{preset.tier}</span>
                    </div>

                    {/* Bespoke Preset Geometric Signature */}
                    <div className="h-[34px] w-full">
                      <EffectArtSignature mode={preset.id} accent={preset.accent} />
                    </div>
                  </div>

                  {/* Preset Label & Description */}
                  <div className="p-2">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: preset.accent }}
                        />
                        <span className="truncate text-[12px] font-semibold text-[var(--canto-ink-primary)]">
                          {preset.name}
                        </span>
                      </div>
                      {active && (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] shadow-sm">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[9.5px] leading-snug text-[var(--canto-ink-muted)]">
                      {preset.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {enabledMods.length > 0 && (
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/60 p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                <span>主机已启用第三方模组（{enabledMods.length} · 安全只读）</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {enabledMods.map((m) => (
                  <span
                    key={m.id}
                    className="rounded-lg border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-[10.5px] text-violet-200"
                  >
                    {m.name} v{m.version}
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-[var(--canto-ink-muted)]">
                为保障安全，模组导入、哈希授权与删除仅在桌面端「04 放映室」操作。
              </p>
            </div>
          )}
        </div>
      )}

      {/* Bank 2: Multi-Aspect Canvas & Layout */}
      {bank === "canvas" && (
        <div className="flex flex-col gap-2.5">
          <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--canto-ink-secondary)]">多比例画布预设</span>
              <span className="canto-mono text-[var(--canto-accent)]">
                {effectCfg.width} × {effectCfg.height}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {CANVAS_ASPECT_PRESETS.map((p) => {
                const active = effectCfg.width === p.w && effectCfg.height === p.h;
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setCustomW(String(p.w));
                      setCustomH(String(p.h));
                      onUpdateEffect({ width: p.w, height: p.h });
                    }}
                    className={`rounded-xl border px-2.5 py-2 text-left text-[11px] transition ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 font-semibold text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]"
                    }`}
                  >
                    <div>{p.label}</div>
                    <div className="canto-mono text-[9.5px] opacity-70">
                      {p.w} × {p.h}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex items-center gap-1.5">
              <input
                type="number"
                value={customW}
                onChange={(e) => setCustomW(e.target.value)}
                placeholder="宽"
                className="canto-mono h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2 text-[16px] text-[var(--canto-ink-primary)] outline-none"
              />
              <span className="text-[11px] text-[var(--canto-ink-muted)]">×</span>
              <input
                type="number"
                value={customH}
                onChange={(e) => setCustomH(e.target.value)}
                placeholder="高"
                className="canto-mono h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2 text-[16px] text-[var(--canto-ink-primary)] outline-none"
              />
              <button
                type="button"
                onClick={applyCustomCanvas}
                className="h-10 shrink-0 rounded-lg bg-[var(--canto-accent)] px-3 text-[12px] font-semibold text-[var(--canto-text-on-accent)]"
              >
                应用
              </button>
            </div>
          </div>

          <MobileToggle
            label="OBS 纯透明背景"
            desc="开启后不渲染背景底图，适合直接叠加在直播画面上"
            checked={effectCfg.transparent}
            onChange={(v) => onUpdateEffect({ transparent: v })}
          />
          <MobileToggle
            label="副字幕护眼底板"
            checked={effectCfg.subtitle_overlay_background}
            onChange={(v) => onUpdateEffect({ subtitle_overlay_background: v })}
          />
          <MobileToggle
            label="角落歌曲信息卡"
            checked={effectCfg.show_now_playing_card}
            onChange={(v) => onUpdateEffect({ show_now_playing_card: v })}
          />
          <MobileToggle
            label="极低负载静态降载"
            desc="低配/核显直播推荐，关闭粒子与高耗动画"
            checked={effectCfg.static_mode}
            onChange={(v) => onUpdateEffect({ static_mode: v })}
          />
        </div>
      )}

      {/* Bank 3: Color & Atmosphere */}
      {bank === "color" && (
        <div className="flex flex-col gap-2.5">
          {!effectCfg.transparent && (
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
              <div className="mb-2 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                非透明氛围背景模式
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {EFFECT_BG_MODES.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => onUpdateEffect({ background_mode: bg.id })}
                    className={`rounded-xl border px-2.5 py-2 text-left text-[11px] ${
                      effectCfg.background_mode === bg.id
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 font-semibold text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]"
                    }`}
                  >
                    <div>{bg.name}</div>
                    <div className="mt-0.5 line-clamp-1 text-[9.5px] opacity-70">{bg.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <MobileToggle
            label="日间亮色舞台模式"
            checked={effectCfg.is_daylight}
            onChange={(v) => onUpdateEffect({ is_daylight: v })}
          />

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--canto-surface-2)] p-1">
            <button
              type="button"
              onClick={() => onUpdateEffect({ color_mode: "cover_auto" })}
              className={`rounded-lg py-1.5 text-[11px] font-medium ${
                effectCfg.color_mode === "cover_auto"
                  ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                  : "text-[var(--canto-ink-muted)]"
              }`}
            >
              封面自动取色
            </button>
            <button
              type="button"
              onClick={() => onUpdateEffect({ color_mode: "custom" })}
              className={`rounded-lg py-1.5 text-[11px] font-medium ${
                effectCfg.color_mode === "custom"
                  ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                  : "text-[var(--canto-ink-muted)]"
              }`}
            >
              自定义四色
            </button>
          </div>

          {effectCfg.color_mode === "custom" && (
            <>
              <button
                type="button"
                onClick={() => onUpdateEffect({ color_mode: "custom", accent_color: boardAccent })}
                className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] py-2 text-[11px] font-medium text-[var(--canto-ink-secondary)]"
              >
                一键同步点歌板强调色 ({boardAccent})
              </button>
              <MobileColorSwatches
                label="强调色"
                value={effectCfg.accent_color}
                onChange={(c) => onUpdateEffect({ accent_color: c })}
              />
              <MobileColorSwatches
                label="主字色"
                value={effectCfg.primary_color}
                onChange={(c) => onUpdateEffect({ primary_color: c })}
                showPresets={false}
              />
              <MobileColorSwatches
                label="副字色"
                value={effectCfg.secondary_color}
                onChange={(c) => onUpdateEffect({ secondary_color: c })}
                showPresets={false}
              />
              <MobileColorSwatches
                label="底板色"
                value={effectCfg.background_color}
                onChange={(c) => onUpdateEffect({ background_color: c })}
                showPresets={false}
              />
            </>
          )}

          <MobileSlider
            label="整体不透明度"
            valueText={`${Math.round(effectCfg.opacity * 100)}%`}
            min={0.2}
            max={1}
            step={0.02}
            value={effectCfg.opacity}
            onChange={(v) => onUpdateEffect({ opacity: v })}
          />
        </div>
      )}

      {/* Bank 4: Typography & Beat Reactivity */}
      {bank === "type" && (
        <div className="flex flex-col gap-2.5">
          <MobileFontSelect
            label="特效字幕字体"
            value={effectCfg.font_family}
            fonts={systemFonts}
            loading={loadingFonts}
            onRefresh={onRefreshFonts}
            onChange={(f) => onUpdateEffect({ font_family: f })}
          />

          <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
              副字幕显示模式
            </div>
            <div className="grid grid-cols-4 gap-1">
              {[
                { id: "translation", label: "译文" },
                { id: "romanization", label: "音译" },
                { id: "both", label: "双语" },
                { id: "none", label: "关闭" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateEffect({ subtitle_content_mode: opt.id })}
                  className={`rounded-lg py-1.5 text-[11px] font-medium ${
                    effectCfg.subtitle_content_mode === opt.id
                      ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                      : "border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <MobileSlider
            label="主歌词字号倍率"
            valueText={`${effectCfg.lyrics_font_scale.toFixed(2)}x`}
            min={0.6}
            max={1.8}
            step={0.05}
            value={effectCfg.lyrics_font_scale}
            onChange={(v) => onUpdateEffect({ lyrics_font_scale: v })}
          />
          <MobileSlider
            label="副字幕字号倍率"
            valueText={`${effectCfg.subtitle_font_scale.toFixed(2)}x`}
            min={0.6}
            max={1.6}
            step={0.05}
            value={effectCfg.subtitle_font_scale}
            onChange={(v) => onUpdateEffect({ subtitle_font_scale: v })}
          />
          <MobileSlider
            label="字重 (Font Weight)"
            valueText={String(effectCfg.font_weight)}
            min={300}
            max={900}
            step={100}
            value={effectCfg.font_weight}
            onChange={(v) => onUpdateEffect({ font_weight: v })}
          />

          <MobileToggle
            label="Rust 实时音频鼓点律动"
            checked={effectCfg.audio_reactive}
            onChange={(v) => onUpdateEffect({ audio_reactive: v })}
          />
          {effectCfg.audio_reactive && (
            <MobileSlider
              label="鼓点响应强度"
              valueText={`${Math.round(effectCfg.beat_strength * 100)}%`}
              min={0.2}
              max={2.0}
              step={0.05}
              value={effectCfg.beat_strength}
              onChange={(v) => onUpdateEffect({ beat_strength: v })}
            />
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">渲染分辨率倍率</div>
              <select
                value={String(effectCfg.render_scale)}
                onChange={(e) => onUpdateEffect({ render_scale: Number(e.target.value) })}
                className="canto-mono h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2 text-[16px] text-[var(--canto-ink-primary)] outline-none"
              >
                <option value="0.5">0.5x 省 GPU</option>
                <option value="0.75">0.75x 均衡</option>
                <option value="1">1.0x 原生</option>
                <option value="1.5">1.5x 锐利</option>
                <option value="2">2.0x 超采</option>
              </select>
            </div>
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">字体抗锯齿</div>
              <select
                value={effectCfg.antialias}
                onChange={(e) => onUpdateEffect({ antialias: e.target.value })}
                className="h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2 text-[16px] text-[var(--canto-ink-primary)] outline-none"
              >
                <option value="auto">自动</option>
                <option value="on">强制开启</option>
                <option value="off">关闭</option>
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
RemoteDarkroomEffectChannel.displayName = "RemoteDarkroomEffectChannel";
