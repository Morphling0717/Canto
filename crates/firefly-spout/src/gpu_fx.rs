//! D3D11 GPU context, multi-GPU DXGI Adapter LUID enumeration/probing,
//! and HLSL shaders for calibration test frames and GPU-resident Post-FX.

use std::ffi::c_void;
use std::mem::size_of;
use std::ptr;

use anyhow::{bail, Context, Result};
use windows::core::{Interface, PCSTR};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Graphics::Direct3D::Fxc::D3DCompile;
use windows::Win32::Graphics::Direct3D::{
    ID3DBlob, D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL, D3D_FEATURE_LEVEL_10_0,
    D3D_FEATURE_LEVEL_10_1, D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_11_1,
    D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST,
};
use windows::Win32::Graphics::Direct3D10::ID3D10Multithread;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Buffer, ID3D11Device, ID3D11DeviceContext, ID3D11PixelShader,
    ID3D11RenderTargetView, ID3D11SamplerState, ID3D11ShaderResourceView, ID3D11Texture2D,
    ID3D11VertexShader, D3D11_BIND_CONSTANT_BUFFER, D3D11_BIND_RENDER_TARGET,
    D3D11_BIND_SHADER_RESOURCE, D3D11_BUFFER_DESC, D3D11_COMPARISON_NEVER,
    D3D11_CPU_ACCESS_WRITE, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_FILTER_MIN_MAG_MIP_LINEAR,
    D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_WRITE_DISCARD, D3D11_SAMPLER_DESC, D3D11_SDK_VERSION,
    D3D11_TEXTURE2D_DESC, D3D11_TEXTURE_ADDRESS_CLAMP, D3D11_USAGE_DEFAULT, D3D11_USAGE_DYNAMIC,
    D3D11_VIEWPORT,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC;
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter, IDXGIAdapter1, IDXGIFactory1, IDXGIFactory6,
    DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,
};

use crate::protocol::{
    get_shared_info, SpoutOpenError, SpoutSenderNamesRegistry, SPOUT_DEFAULT_DXGI_FORMAT,
};
use crate::types::{
    sanitize_dimensions, CalibrationParams, ExternalSpoutSenderInfo, GpuAdapterInfo, PostFxParams,
    SpoutStageLightStyle,
};

const FULLSCREEN_VS_HLSL: &str = r#"
struct VSOut {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

VSOut main(uint vid : SV_VertexID) {
    VSOut o;
    // Clockwise fullscreen triangle in D3D11 NDC:
    // vid 0 = (-1,  1) top-left
    // vid 1 = ( 3,  1) top-right
    // vid 2 = (-1, -3) bottom-left
    float2 pos = float2((vid == 1) ? 3.0 : -1.0, (vid == 2) ? -3.0 : 1.0);
    o.pos = float4(pos, 0.0, 1.0);
    o.uv = float2((pos.x + 1.0) * 0.5, (1.0 - pos.y) * 0.5);
    return o;
}
"#;

/// Shared HLSL helper prepended to all 4 Spout2 output pixel shaders (`CALIBRATION_PS_HLSL`,
/// `POST_FX_PS_HLSL`, `STAGE_LIGHT_PS_HLSL`, `MULTI_COMPOSITE_POST_FX_PS_HLSL`).
///
/// Input: unpremultiplied Straight sRGB color `rgb` in `[0, 1]^3` and sRGB alpha `a` in `[0, 1]`
/// (after Post-FX grading, right before final texture write).
/// Output: compensated Straight sRGB `(rgb_out, a_out)` in `[0, 1]^4` written into the
/// `DXGI_FORMAT_B8G8R8A8_UNORM` shared texture so that a Unity Linear `SrcAlpha / InvSrcAlpha`
/// receiver (`E(a_out * D(rgb_out) + (1 - a_out) * D(B))`, verified on Shoost v0.17.2) closely
/// approximates Chromium/OBS sRGB blending (`a * rgb + (1 - a) * B`) across unknown backgrounds.
///
/// Mathematical notes:
/// - Uses exact IEC 61966-2-1 piecewise sRGB transfer functions `D(x)` (`srgb_to_lin_1`) and
///   `E(l)` (`lin_to_srgb_1`), not a coarse `pow(2.2)` approximation.
/// - Perceptually weighted 3-anchor linear regression over single-channel sRGB background anchors
///   `b in {0.0, 0.5, 1.0}` (linear `x in {0.0, 0.21404114, 1.0}`), weighted by `(y + 0.03)^(-0.80)`.
/// - Per-channel slope is clamped above by the exact endpoint secant `y2 - y0` so `a_out` never
///   collapses to 0 on subtle bright specular highlights (e.g. 10% white glass sheen).
/// - Moderate linear-space intercept blend (`k_rgb = 0.50`, ramped smoothly off below `a_out = 0.05`)
///   reduces colored-glow error without crushing weak channels or introducing bright-BG gray fringes.
/// - Exact identity for transparent (`a <= 1e-4`) and opaque (`a >= 0.9999`) pixels.
const UNITY_BLEND_COMPAT_HLSL: &str = r#"
float srgb_to_lin_1(float x) {
    x = saturate(x);
    return (x <= 0.04045) ? (x / 12.92) : pow((x + 0.055) / 1.055, 2.4);
}

float lin_to_srgb_1(float x) {
    x = saturate(x);
    return (x <= 0.0031308) ? (12.92 * x) : (1.055 * pow(max(x, 1e-6), 1.0 / 2.4) - 0.055);
}

float4 apply_unity_blend_compat(float3 rgb, float a) {
    if (a <= 1e-4) {
        return float4(0.0, 0.0, 0.0, 0.0);
    }
    if (a >= 0.9999) {
        return float4(rgb, 1.0);
    }

    const float x1 = 0.21404114; // srgb_to_lin_1(0.5)
    const float p_exp = 0.80;
    const float eps = 0.03;
    float inv_a = 1.0 - a;

    float3 ac = a * rgb;
    float3 y0 = float3(srgb_to_lin_1(ac.r), srgb_to_lin_1(ac.g), srgb_to_lin_1(ac.b));
    float3 y1 = float3(
        srgb_to_lin_1(ac.r + inv_a * 0.5),
        srgb_to_lin_1(ac.g + inv_a * 0.5),
        srgb_to_lin_1(ac.b + inv_a * 0.5)
    );
    float3 y2 = float3(
        srgb_to_lin_1(ac.r + inv_a),
        srgb_to_lin_1(ac.g + inv_a),
        srgb_to_lin_1(ac.b + inv_a)
    );

    float3 w0 = pow(y0 + eps, -p_exp);
    float3 w1 = pow(y1 + eps, -p_exp);
    float3 w2 = pow(y2 + eps, -p_exp);
    float3 W = w0 + w1 + w2;

    float3 mx = (w1 * x1 + w2) / W;
    float3 my = (w0 * y0 + w1 * y1 + w2 * y2) / W;

    float3 dx0 = -mx;
    float3 dx1 = x1 - mx;
    float3 dx2 = 1.0 - mx;

    float3 cov = w0 * dx0 * (y0 - my) + w1 * dx1 * (y1 - my) + w2 * dx2 * (y2 - my);
    float3 var = w0 * dx0 * dx0 + w1 * dx1 * dx1 + w2 * dx2 * dx2;

    float3 max_slope = saturate(y2 - y0);
    float3 slope_ch = clamp(cov / max(var, 1e-6), 0.0, max_slope);
    float a_out = saturate(dot(1.0 - slope_ch, float3(1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0)));
    if (a_out <= 1e-4) {
        return float4(0.0, 0.0, 0.0, 0.0);
    }

    float slope = 1.0 - a_out;
    float k_rgb = 0.50 * saturate((a_out - 0.01) / 0.04);
    float3 intercept = (w0 * y0 + w1 * (y1 - slope * x1) + w2 * (y2 - slope)) / W;
    float3 fl_opt = saturate(intercept / a_out);
    float3 fl_orig = float3(srgb_to_lin_1(rgb.r), srgb_to_lin_1(rgb.g), srgb_to_lin_1(rgb.b));
    float3 fl = lerp(fl_orig, fl_opt, k_rgb);
    float3 out_rgb = float3(lin_to_srgb_1(fl.r), lin_to_srgb_1(fl.g), lin_to_srgb_1(fl.b));
    return float4(out_rgb, a_out);
}
"#;

/// Animated transparent calibration frame shader:
/// - True alpha=0 background everywhere outside markers
/// - 2px outer cyan border + amber L-corner brackets (bounds/clip check)
/// - Upward amber triangle at top-center + cyan bar at bottom (orientation / Flip-Y check)
/// - Solid R/G/B/W swatches at top-left (BGRA channel order check)
/// - Smooth alpha gradient strip (0.0 -> 1.0) + orbiting soft-glow orb (Premultiplied vs Straight check)
const CALIBRATION_PS_HLSL: &str = r#"
cbuffer CalibrationCB : register(b0) {
    float width;
    float height;
    float time_secs;
    float gamma;
    uint  alpha_mode; // 0 = Straight, 1 = Premultiplied, 2 = UnityBlendCompat
    uint  flip_y;
    uint  _pad0;
    uint  _pad1;
};

struct PSIn {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

float4 over_premul(float4 dst, float3 src_rgb, float src_a) {
    src_a = saturate(src_a);
    float4 s = float4(src_rgb * src_a, src_a);
    return s + dst * (1.0 - s.a);
}

float4 main(PSIn input) : SV_Target {
    float2 uv = input.uv;
    if (flip_y != 0) {
        uv.y = 1.0 - uv.y;
    }

    float2 px = uv * float2(width, height);
    float min_edge = min(width, height);
    float4 acc = float4(0.0, 0.0, 0.0, 0.0); // Premultiplied accumulator

    // 1. Subtle 10% action-safe guide frame (thin translucent white)
    float safe_x = abs(uv.x - 0.5);
    float safe_y = abs(uv.y - 0.5);
    if ((abs(safe_x - 0.45) * width < 1.0 && safe_y <= 0.45) ||
        (abs(safe_y - 0.45) * height < 1.0 && safe_x <= 0.45)) {
        acc = over_premul(acc, float3(0.95, 0.97, 1.0), 0.28);
    }

    // 2. Crisp 2px outer cyan border + 40px amber corner L-brackets
    float edge_dist = min(min(px.x, width - 1.0 - px.x), min(px.y, height - 1.0 - px.y));
    if (edge_dist < 2.5) {
        acc = over_premul(acc, float3(0.22, 0.74, 0.97), 1.0);
    }
    float corner_len = clamp(min_edge * 0.06, 24.0, 72.0);
    float corner_thick = clamp(min_edge * 0.006, 4.0, 8.0);
    bool near_x = (px.x < corner_len) || (px.x > width - corner_len);
    bool near_y = (px.y < corner_len) || (px.y > height - corner_len);
    bool on_x_edge = (px.x < corner_thick) || (px.x > width - corner_thick);
    bool on_y_edge = (px.y < corner_thick) || (px.y > height - corner_thick);
    if ((near_x && on_y_edge) || (near_y && on_x_edge)) {
        acc = over_premul(acc, float3(0.96, 0.72, 0.37), 1.0);
    }

    // 3. Top-center UP orientation triangle (amber) + bottom-center cyan anchor bar
    float tri_y = (uv.y - 0.035) / 0.065;
    if (tri_y >= 0.0 && tri_y <= 1.0) {
        float half_w = tri_y * 0.035 * (height / max(width, 1.0));
        if (abs(uv.x - 0.5) <= half_w) {
            acc = over_premul(acc, float3(0.96, 0.72, 0.37), 1.0);
        }
    }
    if (uv.y >= 0.93 && uv.y <= 0.955 && abs(uv.x - 0.5) <= 0.12) {
        acc = over_premul(acc, float3(0.22, 0.74, 0.97), 1.0);
    }

    // 4. Center crosshair
    float cx_px = abs(px.x - width * 0.5);
    float cy_px = abs(px.y - height * 0.5);
    float cross_arm = clamp(min_edge * 0.045, 20.0, 56.0);
    if ((cx_px < 1.5 && cy_px < cross_arm) || (cy_px < 1.5 && cx_px < cross_arm)) {
        acc = over_premul(acc, float3(1.0, 1.0, 1.0), 0.85);
    }

    // 5. Top-left opaque R / G / B / W swatches (verifies zero BGRA/RGBA channel swap)
    if (uv.y >= 0.06 && uv.y <= 0.13 && uv.x >= 0.06 && uv.x <= 0.26) {
        float t = (uv.x - 0.06) / 0.20;
        float3 sw = (t < 0.25) ? float3(1.0, 0.0, 0.0)
                  : (t < 0.50) ? float3(0.0, 1.0, 0.0)
                  : (t < 0.75) ? float3(0.0, 0.0, 1.0)
                  :              float3(1.0, 1.0, 1.0);
        acc = over_premul(acc, sw, 1.0);
    }

    // 6. Upper-mid Alpha Gradient Strip (a = 0.0 -> 1.0, white top half + warm gold bottom half)
    // Instantly reveals dark fringes if receiver alpha mode disagrees with sender.
    if (uv.x >= 0.15 && uv.x <= 0.85 && uv.y >= 0.20 && uv.y <= 0.32) {
        float grad_a = saturate((uv.x - 0.15) / 0.70);
        float3 col = (uv.y < 0.26) ? float3(1.0, 1.0, 1.0) : float3(0.98, 0.74, 0.35);
        acc = over_premul(acc, col, grad_a);
    }

    // 7. Smoothly orbiting soft-glow orb (proves live 60fps & semi-transparent halo quality)
    float angle = time_secs * 1.4;
    float orbit_r = min_edge * 0.22;
    float2 orb_center = float2(width * 0.5 + cos(angle) * orbit_r, height * 0.58 + sin(angle) * orbit_r * 0.55);
    float d = length(px - orb_center) / max(min_edge * 0.085, 16.0);
    if (d < 1.6) {
        float core = exp(-d * d * 7.5);
        float halo = exp(-d * d * 1.9) * 0.72;
        float3 orb_col = lerp(float3(0.22, 0.78, 0.98), float3(1.0, 0.88, 0.62), saturate(core * 1.4));
        acc = over_premul(acc, orb_col, saturate(core + halo));
    }

    // Apply optional gamma correction on straight RGB, then output requested alpha convention
    float a = saturate(acc.a);
    float3 straight = (a > 1e-4) ? saturate(acc.rgb / a) : float3(0.0, 0.0, 0.0);
    if (abs(gamma - 1.0) > 1e-3 && a > 1e-4) {
        straight = pow(max(straight, 1e-6), 1.0 / clamp(gamma, 0.4, 2.5));
    }

    if (alpha_mode == 1) {
        return float4(straight * a, a);
    }
    if (alpha_mode == 2) {
        return apply_unity_blend_compat(straight, a);
    }
    return float4(straight, a);
}
"#;

/// GPU-resident Post-FX pass converting a Premultiplied BGRA input texture (or atlas sub-rect)
/// into Straight or Premultiplied output with Flip-Y, Radial Bass RGB Split, Dual-Kawase Bloom,
/// Gamma, Saturation, Brightness, Opacity & Edge Feather.
const POST_FX_PS_HLSL: &str = r#"
Texture2D srcTex : register(t0);
Texture2D bloomTex : register(t1);
SamplerState linSampler : register(s0);

cbuffer PostFxCB : register(b0) {
    float  gamma;
    float  saturation;
    float  brightness;
    float  opacity;
    float  edge_feather;
    uint   alpha_mode; // 0 = Straight, 1 = Premultiplied, 2 = UnityBlendCompat
    uint   flip_y;
    float  bloom_intensity;
    float  chromatic_offset;
    float  _pad0;
    float2 uv_offset;
    float2 uv_scale;
    float2 local_half_texel;
};

struct PSIn {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

float4 sample_src_clamped(float2 local_uv) {
    float2 safe = clamp(local_uv, local_half_texel, float2(1.0, 1.0) - local_half_texel);
    return srcTex.Sample(linSampler, uv_offset + safe * uv_scale);
}

float4 main(PSIn input) : SV_Target {
    float2 uv = input.uv;
    if (flip_y != 0) {
        uv.y = 1.0 - uv.y;
    }

    // 1. Optional Rust SpectrumHub-driven Radial Bass RGB Split (zero WebView2 latency)
    float4 premul;
    if (chromatic_offset > 1e-5) {
        float2 fromCenter = uv - float2(0.5, 0.5);
        float dist = length(fromCenter);
        float2 shift = fromCenter * (chromatic_offset * (0.45 + 1.15 * dist));
        float4 sR = sample_src_clamped(saturate(uv + shift));
        float4 sG = sample_src_clamped(uv);
        float4 sB = sample_src_clamped(saturate(uv - shift));
        premul = float4(sR.r, sG.g, sB.b, max(sR.a, max(sG.a, sB.a)));
    } else {
        premul = sample_src_clamped(uv);
    }

    // 2. Optional Dual-Kawase Bloom composite (premultiplied HDR-like glow accumulation)
    float src_a = saturate(premul.a);
    float a_full = src_a;
    float a_premul_out = src_a;
    float3 premul_rgb = premul.rgb;
    if (bloom_intensity > 1e-4) {
        float3 glow = bloomTex.Sample(linSampler, uv).rgb * clamp(bloom_intensity, 0.0, 2.0);
        premul_rgb += glow;
        float glow_peak = max(glow.r, max(glow.g, glow.b));
        // Always unpremultiply by max(src_a, glow_peak) so bright bloom halos never clip >1.0 or hue-shift;
        // in Premultiplied output mode (`alpha_mode == 1`), keep gentle physical additive alpha (`0.65 * glow_peak`)
        // while preserving 100% of graded glow radiance in RGB (`rgb * a_full`).
        a_full = saturate(max(src_a, glow_peak));
        a_premul_out = saturate(max(src_a, glow_peak * 0.65));
    }

    float3 rgb = (a_full > 1e-4) ? saturate(premul_rgb / max(a_full, 1e-4)) : float3(0.0, 0.0, 0.0);

    // 3. Optional edge feathering & opacity
    float scale = saturate(opacity);
    if (edge_feather > 1e-4) {
        float margin = clamp(edge_feather, 0.0, 1.0) * 0.18;
        float fx = smoothstep(0.0, margin, uv.x) * smoothstep(0.0, margin, 1.0 - uv.x);
        float fy = smoothstep(0.0, margin, uv.y) * smoothstep(0.0, margin, 1.0 - uv.y);
        scale *= (fx * fy);
    }

    float a = saturate(a_full * scale);
    float out_premul_a = saturate(a_premul_out * scale);

    if (a > 1e-4) {
        // 4. Brightness, saturation & gamma grading in straight RGB
        rgb *= clamp(brightness, 0.2, 2.5);
        float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
        rgb = lerp(float3(luma, luma, luma), rgb, clamp(saturation, 0.0, 2.5));
        rgb = saturate(rgb);
        if (abs(gamma - 1.0) > 1e-3) {
            rgb = pow(max(rgb, 1e-6), 1.0 / clamp(gamma, 0.4, 2.5));
        }
    } else {
        rgb = float3(0.0, 0.0, 0.0);
    }

    if (alpha_mode == 1) {
        return float4(saturate(rgb * a), out_premul_a);
    }
    if (alpha_mode == 2) {
        return apply_unity_blend_compat(rgb, a);
    }
    return float4(rgb, a);
}
"#;

/// Dual-Kawase Pass 1: 4-tap anti-flicker box downsample + soft-knee luminance prefilter (full -> 1/2 res).
/// Supports strict atlas sub-rect UV clamping so adjacent tiles never bleed into Bloom halos.
const BLOOM_PREFILTER_PS_HLSL: &str = r#"
Texture2D srcTex : register(t0);
SamplerState linSampler : register(s0);

cbuffer KawaseCB : register(b0) {
    float2 half_pixel;
    float  threshold;
    float  _pad0;
    float2 uv_offset;
    float2 uv_scale;
    float2 uv_clamp_min;
    float2 uv_clamp_max;
};

struct PSIn {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

float4 main(PSIn input) : SV_Target {
    float2 uv = uv_offset + input.uv * uv_scale;
    float4 c = 0.25 * (
        srcTex.Sample(linSampler, clamp(uv + float2(-half_pixel.x, -half_pixel.y), uv_clamp_min, uv_clamp_max)) +
        srcTex.Sample(linSampler, clamp(uv + float2( half_pixel.x, -half_pixel.y), uv_clamp_min, uv_clamp_max)) +
        srcTex.Sample(linSampler, clamp(uv + float2(-half_pixel.x,  half_pixel.y), uv_clamp_min, uv_clamp_max)) +
        srcTex.Sample(linSampler, clamp(uv + float2( half_pixel.x,  half_pixel.y), uv_clamp_min, uv_clamp_max))
    );
    // Input is premultiplied BGRA -> bright emitted light is already weighted by alpha
    float peak = max(c.r, max(c.g, c.b));
    float thr = clamp(threshold, 0.05, 1.0);
    float knee = max(thr * 0.45, 0.05);
    float soft = clamp(peak - thr + knee, 0.0, 2.0 * knee);
    float contrib = (soft * soft) / (4.0 * knee + 1e-5);
    float weight = saturate(max(contrib, peak - thr) / max(peak, 1e-4));
    return float4(c.rgb * weight, saturate(c.a * weight));
}
"#;

/// Dual-Kawase Pass 2: 5-tap downsample (1/2 -> 1/4 res).
const KAWASE_DOWN_PS_HLSL: &str = r#"
Texture2D srcTex : register(t0);
SamplerState linSampler : register(s0);

cbuffer KawaseCB : register(b0) {
    float2 half_pixel;
    float  threshold;
    float  _pad0;
    float2 uv_offset;
    float2 uv_scale;
    float2 uv_clamp_min;
    float2 uv_clamp_max;
};

struct PSIn {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

float4 main(PSIn input) : SV_Target {
    float2 uv = input.uv;
    float4 sum = srcTex.Sample(linSampler, uv) * 4.0;
    sum += srcTex.Sample(linSampler, uv + float2(-half_pixel.x, -half_pixel.y));
    sum += srcTex.Sample(linSampler, uv + float2( half_pixel.x, -half_pixel.y));
    sum += srcTex.Sample(linSampler, uv + float2(-half_pixel.x,  half_pixel.y));
    sum += srcTex.Sample(linSampler, uv + float2( half_pixel.x,  half_pixel.y));
    return sum * 0.125;
}
"#;

/// Dual-Kawase Pass 3: 8-tap tent upsample (1/4 -> 1/2 res).
const KAWASE_UP_PS_HLSL: &str = r#"
Texture2D srcTex : register(t0);
SamplerState linSampler : register(s0);

cbuffer KawaseCB : register(b0) {
    float2 half_pixel;
    float  threshold;
    float  _pad0;
    float2 uv_offset;
    float2 uv_scale;
    float2 uv_clamp_min;
    float2 uv_clamp_max;
};

struct PSIn {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

float4 main(PSIn input) : SV_Target {
    float2 uv = input.uv;
    float2 hp = half_pixel * 1.35;
    float4 sum = srcTex.Sample(linSampler, uv + float2(-hp.x * 2.0, 0.0));
    sum += srcTex.Sample(linSampler, uv + float2( hp.x * 2.0, 0.0));
    sum += srcTex.Sample(linSampler, uv + float2(0.0, -hp.y * 2.0));
    sum += srcTex.Sample(linSampler, uv + float2(0.0,  hp.y * 2.0));
    sum += srcTex.Sample(linSampler, uv + float2(-hp.x, -hp.y)) * 2.0;
    sum += srcTex.Sample(linSampler, uv + float2( hp.x, -hp.y)) * 2.0;
    sum += srcTex.Sample(linSampler, uv + float2(-hp.x,  hp.y)) * 2.0;
    sum += srcTex.Sample(linSampler, uv + float2( hp.x,  hp.y)) * 2.0;
    return sum / 12.0;
}
"#;

/// Pure-GPU zero-WebView2 `Canto - Stage Light` shader (3 concert lighting modes:
/// 0 = Aurora 极光幕, 1 = StageRim 舞台轮廓光, 2 = PulseWash 节拍柔光).
/// Driven directly by current track 3-color palette + Rust `SpectrumHub` 5-band FFT + beat pulses.
const STAGE_LIGHT_PS_HLSL: &str = r#"
cbuffer StageLightCB : register(b0) {
    float  width;
    float  height;
    float  time_secs;
    uint   style;         // 0 = Aurora, 1 = StageRim, 2 = PulseWash

    float3 color0;
    float  bass;

    float3 color1;
    float  vocal;

    float3 color2;
    float  treble;

    float  beat_pulse;
    float  downbeat_pulse;
    float  rms;
    float  mid;

    float  gamma;
    float  saturation;
    float  brightness;
    float  opacity;

    float  edge_feather;
    uint   alpha_mode;    // 0 = Straight, 1 = Premultiplied, 2 = UnityBlendCompat
    uint   flip_y;
    uint   _pad0;
};

struct PSIn {
    float4 pos : SV_Position;
    float2 uv  : TEXCOORD0;
};

float hash21(float2 p) {
    p = frac(p * float2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return frac(p.x * p.y);
}

float4 main(PSIn input) : SV_Target {
    float2 uv = input.uv;
    if (flip_y != 0) {
        uv.y = 1.0 - uv.y;
    }

    float aspect = width / max(height, 1.0);
    float t = time_secs;
    float energy = saturate(0.22 + rms * 0.65 + beat_pulse * 0.45);
    float3 light_rgb = float3(0.0, 0.0, 0.0);
    float  light_a   = 0.0;

    if (style == 0) {
        // ============================================================
        // STYLE 0: AURORA (极光幕) — Silky diagonal northern-lights curtains
        // ============================================================
        float x = uv.x;
        float y = uv.y;

        // Smooth undulating curtain folds (wide harmonic waves, zero blocky ovals)
        float fold1 = 0.24 + 0.09 * sin(x * 3.2 + t * 0.55) + 0.045 * cos(x * 6.4 - t * 0.85)
                    + 0.035 * bass * sin(x * 4.2 + t * 1.9);
        float dy1 = y - fold1;
        // Soft asymmetric upward curtain glow (crisp lower edge, feathered upward rays)
        float ribbon1 = exp(-pow(dy1 * (dy1 > 0.0 ? 7.5 : 4.2), 2.0)) * smoothstep(0.92, 0.08, y);

        float fold2 = 0.36 + 0.10 * cos(x * 2.6 - t * 0.45 + 1.3) + 0.04 * sin(x * 5.8 + t * 0.95)
                    + 0.04 * vocal * cos(x * 3.8 - t * 1.5);
        float dy2 = y - fold2;
        float ribbon2 = exp(-pow(dy2 * (dy2 > 0.0 ? 6.5 : 3.8), 2.0)) * smoothstep(0.95, 0.14, y);

        float fold3 = 0.16 + 0.07 * sin(x * 4.1 + t * 0.70 + 2.4);
        float dy3 = y - fold3;
        float ribbon3 = exp(-pow(dy3 * 8.0, 2.0)) * smoothstep(0.75, 0.02, y);

        // Delicate diagonal vertical silk rays (never saturating into opaque white blobs)
        float rays = 0.78 + 0.22 * sin(x * 16.0 - y * 5.0 + t * 1.1 + sin(x * 5.0 - t * 0.6) * 1.6);
        float shimmer = lerp(1.0, rays, 0.55 + 0.45 * treble);

        float3 c = color0 * (ribbon1 * (0.48 + 0.36 * bass))
                 + color1 * (ribbon2 * (0.46 + 0.36 * vocal))
                 + color2 * (ribbon3 * (0.38 + 0.32 * treble));
        c *= shimmer * (0.86 + 0.28 * beat_pulse);

        // Soft upper atmospheric veil
        float top_veil = exp(-y * 4.2) * (0.14 + 0.16 * rms);
        c += lerp(color0, color1, x) * top_veil;

        light_rgb = c;
        light_a = saturate(max(c.r, max(c.g, c.b)) * 0.84);
    } else if (style == 1) {
        // ============================================================
        // STYLE 1: STAGE RIM (舞台轮廓光) — Side washes + volumetric spotlights
        // ============================================================
        float2 p = uv;
        // Left & right stage rim washes (keeps center clear for VTuber avatar!)
        float left_rim = pow(saturate(1.0 - p.x / 0.42), 2.1) * (0.58 + 0.52 * bass + 0.35 * downbeat_pulse);
        float right_rim = pow(saturate((p.x - 0.58) / 0.42), 2.1) * (0.58 + 0.52 * vocal + 0.35 * beat_pulse);
        float bottom_uplight = pow(saturate((p.y - 0.65) / 0.35), 2.0) * (0.35 + 0.45 * bass)
                             * (0.4 + 0.6 * abs(p.x - 0.5) * 2.0);

        // Two sweeping top-corner volumetric spotlights
        float2 originL = float2(0.08, -0.05);
        float2 dirL = normalize(float2(0.55 + 0.25 * sin(t * 0.65), 1.0));
        float2 toL = p - originL;
        float projL = max(0.0, dot(toL, dirL));
        float perpL = length(toL - dirL * projL);
        float coneL = exp(-(perpL * perpL) / max(0.002 + projL * projL * 0.075, 1e-4))
                    * smoothstep(1.35, 0.15, projL) * (0.45 + 0.55 * beat_pulse);

        float2 originR = float2(0.92, -0.05);
        float2 dirR = normalize(float2(-0.55 + 0.25 * cos(t * 0.55), 1.0));
        float2 toR = p - originR;
        float projR = max(0.0, dot(toR, dirR));
        float perpR = length(toR - dirR * projR);
        float coneR = exp(-(perpR * perpR) / max(0.002 + projR * projR * 0.075, 1e-4))
                    * smoothstep(1.35, 0.15, projR) * (0.45 + 0.55 * downbeat_pulse);

        float3 c = color0 * (left_rim + coneL * 0.85)
                 + color1 * (right_rim + coneR * 0.85)
                 + color2 * (bottom_uplight + (coneL + coneR) * 0.25 * treble);

        light_rgb = c;
        light_a = saturate(max(c.r, max(c.g, c.b)) * 0.90);
    } else {
        // ============================================================
        // STYLE 2: PULSE WASH (节拍柔光) — Radial concert aura + beat shockwaves
        // ============================================================
        float2 centered = (uv - float2(0.5, 0.52)) * float2(aspect, 1.0);
        float r = length(centered);
        float angle = atan2(centered.y, centered.x);

        // Breathing warm radial halo with smooth singularity-free angular color sweep
        float breath = 0.28 + 0.08 * sin(t * 1.1) + 0.14 * rms + 0.12 * beat_pulse;
        float corner_fade = smoothstep(0.92, 0.22, r);
        float halo = exp(-(r * r) / max(breath * breath * 0.85, 0.03)) * corner_fade;
        float ang_mix = lerp(0.5, 0.5 + 0.5 * sin(angle * 2.0 + t * 0.85), smoothstep(0.0, 0.18, r));
        float3 sweep_col = lerp(color0, color1, ang_mix);
        sweep_col = lerp(sweep_col, color2, saturate(r * 1.1));

        // Expanding translucent beat shockwave rings
        float ring_phase = frac(t * 0.65);
        float ring_r = 0.10 + ring_phase * 0.72;
        float ring_band = exp(-pow((r - ring_r) * 20.0, 2.0)) * (1.0 - ring_phase) * (0.35 + 0.80 * beat_pulse);

        float ring2_phase = frac(t * 0.65 + 0.5);
        float ring2_r = 0.08 + ring2_phase * 0.70;
        float ring2_band = exp(-pow((r - ring2_r) * 22.0, 2.0)) * (1.0 - ring2_phase) * (0.28 + 0.70 * downbeat_pulse);

        // Subtle bokeh sparkle dust on treble
        float2 grid = floor(uv * float2(18.0, 10.0));
        float2 gv = frac(uv * float2(18.0, 10.0)) - 0.5;
        float rnd = hash21(grid);
        float twinkle = pow(0.5 + 0.5 * sin(t * (2.2 + rnd * 3.0) + rnd * 6.28), 3.0);
        float spark = smoothstep(0.24, 0.0, length(gv)) * twinkle * (0.15 + 0.65 * treble) * step(0.68, rnd);

        float3 c = sweep_col * (halo * (0.55 + 0.45 * energy))
                 + color2 * (ring_band * 0.85)
                 + color1 * (ring2_band * 0.70)
                 + lerp(color0, float3(1.0, 1.0, 1.0), 0.5) * spark;

        light_rgb = c;
        light_a = saturate(max(c.r, max(c.g, c.b)) * 0.88);
    }

    // Optional edge feathering
    if (edge_feather > 1e-4) {
        float margin = clamp(edge_feather, 0.0, 1.0) * 0.18;
        float fx = smoothstep(0.0, margin, uv.x) * smoothstep(0.0, margin, 1.0 - uv.x);
        float fy = smoothstep(0.0, margin, uv.y) * smoothstep(0.0, margin, 1.0 - uv.y);
        light_a *= (fx * fy);
        light_rgb *= (fx * fy);
    }

    // Unpremultiply against raw `light_a` BEFORE applying user `opacity` so lowering opacity
    // cleanly dims alpha without dividing RGB by a smaller `opacity` (prevents pastel blow-out!).
    float base_a = saturate(light_a);
    float3 rgb = (base_a > 1e-4) ? saturate(light_rgb / max(base_a, 1e-4)) : float3(0.0, 0.0, 0.0);
    float a = saturate(base_a * saturate(opacity));

    if (a > 1e-4) {
        rgb *= clamp(brightness, 0.2, 2.5);
        float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
        rgb = lerp(float3(luma, luma, luma), rgb, clamp(saturation, 0.0, 2.5));
        rgb = saturate(rgb);
        if (abs(gamma - 1.0) > 1e-3) {
            rgb = pow(max(rgb, 1e-6), 1.0 / clamp(gamma, 0.4, 2.5));
        }
    } else {
        rgb = float3(0.0, 0.0, 0.0);
    }

    if (alpha_mode == 1) {
        return float4(rgb * a, a);
    }
    if (alpha_mode == 2) {
        return apply_unity_blend_compat(rgb, a);
    }
    return float4(rgb, a);
}
"#;

/// Fused Single-Pass 1..=5 Layer Porter-Duff Premultiplied SrcOver + Per-Layer Destination Rect
/// & Opacity + Post-FX shader.
/// Eliminates intermediate `composite_tex` and `output_tex` passes when Bloom/Chromatic are off,
/// supports per-layer atlas UV cropping (`layer_uv_rect`/`layer_uv_clamp`) cleanly separated from
/// per-layer canvas destination placement (`layer_dst_rect`, transparent outside `[0..1]`),
/// and composites up to 5 GPU layers (`Effect BG` + `Stage Light` + `Effect FG` + `Video PiP` + `HUD`).
const MULTI_COMPOSITE_POST_FX_PS_HLSL: &str = r#"
Texture2D Layer0 : register(t0);
Texture2D Layer1 : register(t1);
Texture2D Layer2 : register(t2);
Texture2D Layer3 : register(t3);
Texture2D Layer4 : register(t4);
SamplerState LinearSampler : register(s0);

cbuffer MultiCompositeCB : register(b0) {
    float4 layer_uv_rect[5];   // xy = src offset, zw = src scale
    float4 layer_uv_clamp[5];  // xy = src min_uv, zw = src max_uv
    float4 layer_dst_rect[5];  // xy = dst top-left [0..1], zw = dst size [0..1]
    float4 layer_opacity_0_3;  // per-layer opacity for layers 0..3
    float  layer_opacity_4;    // per-layer opacity for layer 4
    float  gamma;
    float  saturation;
    float  brightness;
    float  opacity;
    float  edge_feather;
    uint   alpha_mode;     // 0 = Straight, 1 = Premultiplied, 2 = UnityBlendCompat
    uint   flip_y;
    uint   layer_count;    // 1..=5
    uint   composite_only; // 1 = write premultiplied composite result without PostFX
    uint   _pad0;
    uint   _pad1;
};

struct PSInput {
    float4 pos : SV_POSITION;
    float2 uv  : TEXCOORD0;
};

float4 sample_layer(Texture2D tex, float2 uv, uint idx, float layer_op) {
    float4 dst = layer_dst_rect[idx];
    float2 local_uv = (uv - dst.xy) / max(dst.zw, float2(1e-5, 1e-5));
    if (local_uv.x < 0.0 || local_uv.x > 1.0 || local_uv.y < 0.0 || local_uv.y > 1.0) {
        return float4(0.0, 0.0, 0.0, 0.0);
    }
    float4 rect = layer_uv_rect[idx];
    float4 lim = layer_uv_clamp[idx];
    float2 sample_uv = clamp(rect.xy + local_uv * rect.zw, lim.xy, lim.zw);
    return tex.Sample(LinearSampler, sample_uv) * saturate(layer_op);
}

float4 src_over(float4 dst, float4 src) {
    float invA = saturate(1.0 - src.a);
    return float4(src.rgb + dst.rgb * invA, saturate(src.a + dst.a * invA));
}

float4 main(PSInput input) : SV_TARGET {
    float2 uv = input.uv;
    if (composite_only == 0 && flip_y != 0) {
        uv.y = 1.0 - uv.y;
    }

    float4 acc = float4(0.0, 0.0, 0.0, 0.0);
    if (layer_count > 0) {
        acc = sample_layer(Layer0, uv, 0, layer_opacity_0_3.x);
    }
    if (layer_count > 1) {
        acc = src_over(acc, sample_layer(Layer1, uv, 1, layer_opacity_0_3.y));
    }
    if (layer_count > 2) {
        acc = src_over(acc, sample_layer(Layer2, uv, 2, layer_opacity_0_3.z));
    }
    if (layer_count > 3) {
        acc = src_over(acc, sample_layer(Layer3, uv, 3, layer_opacity_0_3.w));
    }
    if (layer_count > 4) {
        acc = src_over(acc, sample_layer(Layer4, uv, 4, layer_opacity_4));
    }

    if (composite_only != 0) {
        return acc;
    }

    float a = saturate(acc.a);
    float3 rgb = (a > 1e-4) ? saturate(acc.rgb / max(a, 1e-4)) : float3(0.0, 0.0, 0.0);

    if (edge_feather > 1e-4) {
        float margin = clamp(edge_feather, 0.0, 1.0) * 0.18;
        float fx = smoothstep(0.0, margin, uv.x) * smoothstep(0.0, margin, 1.0 - uv.x);
        float fy = smoothstep(0.0, margin, uv.y) * smoothstep(0.0, margin, 1.0 - uv.y);
        a *= (fx * fy);
    }

    a = saturate(a * saturate(opacity));

    if (a > 1e-4) {
        rgb *= clamp(brightness, 0.2, 2.5);
        float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
        rgb = lerp(float3(luma, luma, luma), rgb, clamp(saturation, 0.0, 2.5));
        rgb = saturate(rgb);
        if (abs(gamma - 1.0) > 1e-3) {
            rgb = pow(max(rgb, 1e-6), 1.0 / clamp(gamma, 0.4, 2.5));
        }
    } else {
        rgb = float3(0.0, 0.0, 0.0);
    }

    if (alpha_mode == 1) {
        return float4(rgb * a, a);
    }
    if (alpha_mode == 2) {
        return apply_unity_blend_compat(rgb, a);
    }
    return float4(rgb, a);
}
"#;

#[repr(C)]
#[derive(Clone, Copy)]
struct CalibrationConstantBuffer {
    width: f32,
    height: f32,
    time_secs: f32,
    gamma: f32,
    alpha_mode: u32,
    flip_y: u32,
    _pad0: u32,
    _pad1: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct PostFxConstantBuffer {
    gamma: f32,
    saturation: f32,
    brightness: f32,
    opacity: f32,
    edge_feather: f32,
    alpha_mode: u32,
    flip_y: u32,
    bloom_intensity: f32,
    chromatic_offset: f32,
    _pad0: f32,
    uv_offset: [f32; 2],
    uv_scale: [f32; 2],
    local_half_texel: [f32; 2],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct KawaseConstantBuffer {
    half_pixel_x: f32,
    half_pixel_y: f32,
    threshold: f32,
    _pad0: f32,
    uv_offset: [f32; 2],
    uv_scale: [f32; 2],
    uv_clamp_min: [f32; 2],
    uv_clamp_max: [f32; 2],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct MultiCompositeConstantBuffer {
    layer_uv_rect: [[f32; 4]; 5],
    layer_uv_clamp: [[f32; 4]; 5],
    layer_dst_rect: [[f32; 4]; 5],
    layer_opacity_0_3: [f32; 4],
    layer_opacity_4: f32,
    gamma: f32,
    saturation: f32,
    brightness: f32,
    opacity: f32,
    edge_feather: f32,
    alpha_mode: u32,
    flip_y: u32,
    layer_count: u32,
    composite_only: u32,
    _pad0: u32,
    _pad1: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct StageLightConstantBuffer {
    width: f32,
    height: f32,
    time_secs: f32,
    style: u32,
    color0: [f32; 3],
    bass: f32,
    color1: [f32; 3],
    vocal: f32,
    color2: [f32; 3],
    treble: f32,
    beat_pulse: f32,
    downbeat_pulse: f32,
    rms: f32,
    mid: f32,
    gamma: f32,
    saturation: f32,
    brightness: f32,
    opacity: f32,
    edge_feather: f32,
    alpha_mode: u32,
    flip_y: u32,
    _pad0: u32,
}

const _: () = {
    assert!(size_of::<CalibrationConstantBuffer>().is_multiple_of(16));
    assert!(size_of::<PostFxConstantBuffer>().is_multiple_of(16));
    assert!(size_of::<KawaseConstantBuffer>().is_multiple_of(16));
    assert!(size_of::<MultiCompositeConstantBuffer>().is_multiple_of(16));
    assert!(size_of::<StageLightConstantBuffer>().is_multiple_of(16));
};

/// Maximum simultaneous layers supported by `MULTI_COMPOSITE_POST_FX_PS_HLSL`.
pub const MAX_COMPOSITE_LAYERS: usize = 5;

/// One premultiplied GPU layer passed to `render_multi_composite_layers_to_rtv`.
#[derive(Clone, Copy)]
pub struct CompositeLayerInput<'a> {
    pub srv: &'a ID3D11ShaderResourceView,
    pub src_crop: UvCropRect,
    /// Normalized destination rect `[x, y, w, h]` inside `[0..1]` canvas space (`[0, 0, 1, 1]` = full canvas).
    pub dst_rect: [f32; 4],
    /// Per-layer opacity multiplier (`0.0..=1.0`).
    pub opacity: f32,
}

impl<'a> CompositeLayerInput<'a> {
    pub fn full(srv: &'a ID3D11ShaderResourceView, src_crop: UvCropRect) -> Self {
        Self {
            srv,
            src_crop,
            dst_rect: [0.0, 0.0, 1.0, 1.0],
            opacity: 1.0,
        }
    }
}
/// Normalized UV sub-rectangle inside a full texture or packed `SpoutHudAtlas`, with half-texel
/// inner clamp margins so bilinear, chromatic, and Bloom sampling never bleed across neighbor tiles.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UvCropRect {
    pub uv_offset: [f32; 2],
    pub uv_scale: [f32; 2],
    pub local_half_texel: [f32; 2],
    pub uv_clamp_min: [f32; 2],
    pub uv_clamp_max: [f32; 2],
}

impl UvCropRect {
    pub fn full(width: u32, height: u32) -> Self {
        let w = width.max(1) as f32;
        let h = height.max(1) as f32;
        let hx = 0.5 / w;
        let hy = 0.5 / h;
        Self {
            uv_offset: [0.0, 0.0],
            uv_scale: [1.0, 1.0],
            local_half_texel: [hx, hy],
            uv_clamp_min: [hx, hy],
            uv_clamp_max: [1.0 - hx, 1.0 - hy],
        }
    }

    pub fn from_pixels(x: u32, y: u32, tile_w: u32, tile_h: u32, tex_w: u32, tex_h: u32) -> Self {
        let tw = tex_w.max(1) as f32;
        let th = tex_h.max(1) as f32;
        let w = tile_w.max(1) as f32;
        let h = tile_h.max(1) as f32;
        let ox = (x as f32) / tw;
        let oy = (y as f32) / th;
        let sx = w / tw;
        let sy = h / th;
        let min_u = ((x as f32) + 0.5) / tw;
        let min_v = ((y as f32) + 0.5) / th;
        let max_u = ((x as f32) + w - 0.5).max((x as f32) + 0.5) / tw;
        let max_v = ((y as f32) + h - 0.5).max((y as f32) + 0.5) / th;
        Self {
            uv_offset: [ox, oy],
            uv_scale: [sx, sy],
            local_half_texel: [0.5 / w, 0.5 / h],
            uv_clamp_min: [min_u, min_v],
            uv_clamp_max: [max_u, max_v],
        }
    }
}

/// Reusable GPU texture paired with cached RTV + SRV to eliminate per-frame D3D11 view churn.
#[derive(Clone)]
pub struct GpuRenderTarget {
    pub tex: ID3D11Texture2D,
    pub rtv: ID3D11RenderTargetView,
    pub srv: ID3D11ShaderResourceView,
    pub width: u32,
    pub height: u32,
}

unsafe impl Send for GpuRenderTarget {}
unsafe impl Sync for GpuRenderTarget {}

impl GpuRenderTarget {
    pub fn new(device: &ID3D11Device, width: u32, height: u32) -> Result<Self> {
        let w = width.max(1);
        let h = height.max(1);
        let tex = create_internal_rt_tex(device, w, h)?;
        let rtv = create_rtv(device, &tex)?;
        let srv = create_srv(device, &tex)?;
        Ok(Self {
            tex,
            rtv,
            srv,
            width: w,
            height: h,
        })
    }

    pub fn ensure<'a>(
        device: &ID3D11Device,
        slot: &'a mut Option<Self>,
        width: u32,
        height: u32,
    ) -> Result<&'a Self> {
        let w = width.max(1);
        let h = height.max(1);
        let needs_alloc = match slot.as_ref() {
            Some(rt) => rt.width != w || rt.height != h,
            None => true,
        };
        if needs_alloc {
            *slot = Some(Self::new(device, w, h)?);
        }
        Ok(slot.as_ref().unwrap())
    }
}

/// Input parameters for rendering the pure-GPU `Canto - Stage Light` shader.
#[derive(Debug, Clone, Copy)]
pub struct StageLightRenderParams {
    pub style: SpoutStageLightStyle,
    pub time_secs: f32,
    pub palette: [[f32; 3]; 3],
    pub bass: f32,
    pub mid: f32,
    pub vocal: f32,
    pub treble: f32,
    pub rms: f32,
    pub beat_pulse: f32,
    pub downbeat_pulse: f32,
    pub fx: PostFxParams,
}

impl Default for StageLightRenderParams {
    fn default() -> Self {
        Self {
            style: SpoutStageLightStyle::Aurora,
            time_secs: 0.0,
            palette: [[0.96, 0.72, 0.37], [0.22, 0.74, 0.97], [0.65, 0.55, 0.98]],
            bass: 0.35,
            mid: 0.30,
            vocal: 0.35,
            treble: 0.25,
            rms: 0.30,
            beat_pulse: 0.25,
            downbeat_pulse: 0.20,
            fx: PostFxParams::default(),
        }
    }
}

/// Reusable 1/2-res & 1/4-res GPU scratch targets with cached RTV+SRV for Dual-Kawase Bloom
/// (zero per-frame texture OR view allocations).
#[derive(Default)]
pub struct BloomScratch {
    size: (u32, u32),
    half_a: Option<GpuRenderTarget>,
    quarter: Option<GpuRenderTarget>,
    half_b: Option<GpuRenderTarget>,
}

impl BloomScratch {
    fn ensure(&mut self, device: &ID3D11Device, full_w: u32, full_h: u32) -> Result<()> {
        let hw = (full_w / 2).max(16);
        let hh = (full_h / 2).max(16);
        let qw = (full_w / 4).max(8);
        let qh = (full_h / 4).max(8);
        if self.size == (hw, hh)
            && self.half_a.is_some()
            && self.quarter.is_some()
            && self.half_b.is_some()
        {
            return Ok(());
        }
        self.half_a = Some(GpuRenderTarget::new(device, hw, hh)?);
        self.quarter = Some(GpuRenderTarget::new(device, qw, qh)?);
        self.half_b = Some(GpuRenderTarget::new(device, hw, hh)?);
        self.size = (hw, hh);
        Ok(())
    }

    pub fn clear(&mut self) {
        self.half_a = None;
        self.quarter = None;
        self.half_b = None;
        self.size = (0, 0);
    }
}

fn create_internal_rt_tex(device: &ID3D11Device, w: u32, h: u32) -> Result<ID3D11Texture2D> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w.max(1),
        Height: h.max(1),
        MipLevels: 1,
        ArraySize: 1,
        Format: SPOUT_DEFAULT_DXGI_FORMAT,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32,
        CPUAccessFlags: 0,
        MiscFlags: 0,
    };
    let mut tex = None;
    unsafe {
        device
            .CreateTexture2D(&desc, None, Some(&mut tex))
            .with_context(|| format!("CreateTexture2D({w}x{h}) bloom scratch failed"))?;
    }
    tex.context("CreateTexture2D(bloom scratch) returned None")
}

/// Enumerate all hardware DXGI GPU adapters ordered by `DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE`
/// (software / Microsoft Basic Render Driver adapters are filtered out).
pub fn enumerate_gpu_adapters() -> Result<Vec<GpuAdapterInfo>> {
    let factory1: IDXGIFactory1 =
        unsafe { CreateDXGIFactory1().context("CreateDXGIFactory1 failed")? };
    let mut adapters = Vec::new();
    let mut seen_luids = Vec::new();

    if let Ok(factory6) = factory1.cast::<IDXGIFactory6>() {
        let mut idx = 0u32;
        loop {
            let res: windows::core::Result<IDXGIAdapter1> = unsafe {
                factory6.EnumAdapterByGpuPreference(idx, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE)
            };
            match res {
                Ok(adapter) => {
                    if let Some(info) =
                        adapter_to_info(&adapter, adapters.is_empty(), &mut seen_luids)
                    {
                        adapters.push(info);
                    }
                    idx += 1;
                }
                Err(_) => break,
            }
        }
    }

    // Fallback or supplement with standard EnumAdapters1 in case Factory6 missed anything
    let mut idx = 0u32;
    while let Ok(adapter) = unsafe { factory1.EnumAdapters1(idx) } {
        if let Some(info) = adapter_to_info(&adapter, adapters.is_empty(), &mut seen_luids) {
            adapters.push(info);
        }
        idx += 1;
    }

    Ok(adapters)
}

fn adapter_to_info_impl(
    adapter: &IDXGIAdapter1,
    is_first: bool,
    seen_luids: &mut Vec<u64>,
    allow_software: bool,
) -> Option<GpuAdapterInfo> {
    let desc = unsafe { adapter.GetDesc1().ok()? };
    if !allow_software && (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
        return None;
    }
    let (luid, luid_hex) =
        GpuAdapterInfo::format_luid(desc.AdapterLuid.HighPart, desc.AdapterLuid.LowPart);
    if seen_luids.contains(&luid) {
        return None;
    }
    seen_luids.push(luid);

    let nul = desc
        .Description
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(desc.Description.len());
    let name = String::from_utf16_lossy(&desc.Description[..nul])
        .trim()
        .to_string();

    Some(GpuAdapterInfo {
        name,
        luid,
        luid_hex,
        dedicated_vram_mb: (desc.DedicatedVideoMemory as u64) / (1024 * 1024),
        vendor_id: desc.VendorId,
        device_id: desc.DeviceId,
        is_high_performance_default: is_first,
    })
}

fn adapter_to_info(
    adapter: &IDXGIAdapter1,
    is_first: bool,
    seen_luids: &mut Vec<u64>,
) -> Option<GpuAdapterInfo> {
    adapter_to_info_impl(adapter, is_first, seen_luids, false)
}

fn find_adapter_by_luid(preferred_luid: Option<u64>) -> Result<(IDXGIAdapter1, GpuAdapterInfo)> {
    let factory1: IDXGIFactory1 =
        unsafe { CreateDXGIFactory1().context("CreateDXGIFactory1 failed")? };
    let mut candidates: Vec<(IDXGIAdapter1, GpuAdapterInfo)> = Vec::new();
    let mut seen = Vec::new();

    if let Ok(factory6) = factory1.cast::<IDXGIFactory6>() {
        let mut idx = 0u32;
        while let Ok(adapter) = unsafe {
            factory6.EnumAdapterByGpuPreference::<IDXGIAdapter1>(
                idx,
                DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,
            )
        } {
            if let Some(info) = adapter_to_info(&adapter, candidates.is_empty(), &mut seen) {
                candidates.push((adapter, info));
            }
            idx += 1;
        }
    }

    let mut idx = 0u32;
    while let Ok(adapter) = unsafe { factory1.EnumAdapters1(idx) } {
        if let Some(info) = adapter_to_info(&adapter, candidates.is_empty(), &mut seen) {
            candidates.push((adapter, info));
        }
        idx += 1;
    }

    #[cfg(test)]
    if candidates.is_empty() {
        // Headless Windows CI VMs (e.g. GitHub Actions `windows-latest`) expose only Microsoft
        // Basic Render Driver (WARP, vendor 0x1414). Allow software adapter fallback strictly in
        // test builds so full D3D11/HLSL/Spout protocol tests execute on CI without hardware GPUs.
        let mut sw_idx = 0u32;
        while let Ok(adapter) = unsafe { factory1.EnumAdapters1(sw_idx) } {
            if let Some(info) = adapter_to_info_impl(&adapter, candidates.is_empty(), &mut seen, true)
            {
                candidates.push((adapter, info));
            }
            sw_idx += 1;
        }
    }

    if candidates.is_empty() {
        bail!("No hardware DXGI GPU adapter found");
    }

    if let Some(target_luid) = preferred_luid {
        if let Some(pos) = candidates.iter().position(|(_, i)| i.luid == target_luid) {
            return Ok(candidates.swap_remove(pos));
        }
        tracing::warn!(
            target_luid = format!("0x{target_luid:016X}"),
            "Configured Spout2 GPU LUID not found; falling back to default high-performance adapter"
        );
    }

    Ok(candidates.remove(0))
}

/// Shared D3D11 device + immediate context bound to a specific hardware DXGI Adapter LUID.
pub struct GpuContext {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    adapter_info: GpuAdapterInfo,
}

unsafe impl Send for GpuContext {}
unsafe impl Sync for GpuContext {}

impl GpuContext {
    pub fn new(preferred_luid: Option<u64>) -> Result<Self> {
        let (adapter1, adapter_info) = find_adapter_by_luid(preferred_luid)?;
        let adapter: IDXGIAdapter = adapter1.cast().context("cast IDXGIAdapter failed")?;

        let feature_levels: [D3D_FEATURE_LEVEL; 4] = [
            D3D_FEATURE_LEVEL_11_1,
            D3D_FEATURE_LEVEL_11_0,
            D3D_FEATURE_LEVEL_10_1,
            D3D_FEATURE_LEVEL_10_0,
        ];
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        let mut chosen_level = D3D_FEATURE_LEVEL_11_0;

        unsafe {
            D3D11CreateDevice(
                Some(&adapter),
                D3D_DRIVER_TYPE_UNKNOWN,
                windows::Win32::Foundation::HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&feature_levels),
                D3D11_SDK_VERSION,
                Some(&mut device),
                Some(&mut chosen_level),
                Some(&mut context),
            )
            .with_context(|| {
                format!(
                    "D3D11CreateDevice failed on adapter {} ({})",
                    adapter_info.name, adapter_info.luid_hex
                )
            })?;
        }

        let device = device.context("D3D11CreateDevice returned null device")?;
        let context = context.context("D3D11CreateDevice returned null immediate context")?;

        if let Ok(mt) = device.cast::<ID3D10Multithread>() {
            unsafe {
                let _ = mt.SetMultithreadProtected(true);
            }
        }

        tracing::info!(
            adapter = %adapter_info.name,
            luid = %adapter_info.luid_hex,
            vram_mb = adapter_info.dedicated_vram_mb,
            feature_level = format!("0x{:X}", chosen_level.0),
            "Spout2 D3D11 GpuContext initialized"
        );

        Ok(Self {
            device,
            context,
            adapter_info,
        })
    }

    pub fn device(&self) -> &ID3D11Device {
        &self.device
    }

    pub fn context(&self) -> &ID3D11DeviceContext {
        &self.context
    }

    pub fn adapter_info(&self) -> &GpuAdapterInfo {
        &self.adapter_info
    }

    /// Check whether the underlying D3D11 device has been removed / reset (TDR / driver restart).
    pub fn check_device_healthy(&self) -> Result<()> {
        unsafe { self.device.GetDeviceRemovedReason() }
            .context("D3D11 device removed or reset (TDR)")
    }

    /// Lock-free boolean check returning `true` when D3D11 reports a removed/reset device.
    #[inline]
    pub fn is_device_lost(&self) -> bool {
        unsafe { self.device.GetDeviceRemovedReason() }.is_err()
    }

    /// Allocate an internal GPU render-target + shader-resource texture (`B8G8R8A8_UNORM`).
    pub fn create_render_texture(&self, width: u32, height: u32) -> Result<ID3D11Texture2D> {
        let (width, height) = sanitize_dimensions(width, height);
        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: SPOUT_DEFAULT_DXGI_FORMAT,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32,
            CPUAccessFlags: 0,
            MiscFlags: 0,
        };
        let mut tex = None;
        unsafe {
            self.device
                .CreateTexture2D(&desc, None, Some(&mut tex))
                .with_context(|| format!("CreateTexture2D({width}x{height}) failed"))?;
        }
        tex.context("CreateTexture2D returned None")
    }

    /// Test whether a Spout2 share handle can be opened on THIS GPU adapter.
    pub fn can_open_share_handle(&self, share_handle_u32: u32) -> std::result::Result<(), u32> {
        if share_handle_u32 == 0 {
            return Err(0);
        }
        let handle = HANDLE(share_handle_u32 as usize as *mut c_void);
        let mut tex: Option<ID3D11Texture2D> = None;
        match unsafe {
            self.device
                .OpenSharedResource::<ID3D11Texture2D>(handle, &mut tex)
        } {
            Ok(()) if tex.is_some() => Ok(()),
            Ok(()) => Err(0),
            Err(e) => Err(e.code().0 as u32),
        }
    }
}

/// Inspect all currently live Spout2 senders on the machine and diagnose which DXGI Adapter
/// LUID each sender belongs to (detecting dual-GPU mismatches with `active_gpu`).
pub fn probe_active_spout_senders(
    active_gpu: Option<&GpuContext>,
) -> Vec<ExternalSpoutSenderInfo> {
    let Ok(registry) = SpoutSenderNamesRegistry::open_or_create() else {
        return Vec::new();
    };
    let names = registry.list_senders();
    if names.is_empty() {
        return Vec::new();
    }

    let all_adapters = enumerate_gpu_adapters().unwrap_or_default();
    let mut lazy_probe_contexts: Vec<(GpuAdapterInfo, Option<GpuContext>)> = Vec::new();
    let mut results = Vec::with_capacity(names.len());

    for name in names {
        let Some(info) = get_shared_info(&name) else {
            continue;
        };
        let share_handle_hex = format!("0x{:08X}", info.share_handle);
        let description = info.description_str();

        if info.share_handle == 0 {
            results.push(ExternalSpoutSenderInfo {
                name,
                width: info.width,
                height: info.height,
                format: info.format,
                share_handle_hex,
                description,
                partner_id: info.partner_id,
                adapter_luid: None,
                adapter_name: None,
                compatible_with_active_gpu: Some(false),
                probe_error: Some(SpoutOpenError::EmptyShareHandle.to_string()),
            });
            continue;
        }

        let mut compatible = None;
        let mut found_luid = None;
        let mut found_adapter_name = None;
        let mut probe_error = None;

        if let Some(ctx) = active_gpu {
            match ctx.can_open_share_handle(info.share_handle) {
                Ok(()) => {
                    compatible = Some(true);
                    found_luid = Some(ctx.adapter_info().luid);
                    found_adapter_name = Some(ctx.adapter_info().name.clone());
                }
                Err(hr) => {
                    compatible = Some(false);
                    // Probe other hardware adapters to pinpoint which GPU owns this sender
                    if lazy_probe_contexts.is_empty() {
                        for ad in &all_adapters {
                            if ad.luid == ctx.adapter_info().luid {
                                continue;
                            }
                            let probe_ctx = GpuContext::new(Some(ad.luid)).ok();
                            lazy_probe_contexts.push((ad.clone(), probe_ctx));
                        }
                    }
                    for (ad, maybe_ctx) in &lazy_probe_contexts {
                        if let Some(pctx) = maybe_ctx {
                            if pctx.can_open_share_handle(info.share_handle).is_ok() {
                                found_luid = Some(ad.luid);
                                found_adapter_name = Some(ad.name.clone());
                                break;
                            }
                        }
                    }
                    probe_error = Some(match (&found_adapter_name, found_luid) {
                        (Some(other_name), Some(_)) => format!(
                            "跨显卡不匹配：该源运行在「{other_name}」，与当前 Canto 绑定的「{}」不同",
                            ctx.adapter_info().name
                        ),
                        _ => SpoutOpenError::CrossGpuOrHandleInvalid { hresult: hr }.to_string(),
                    });
                }
            }
        }

        results.push(ExternalSpoutSenderInfo {
            name,
            width: info.width,
            height: info.height,
            format: info.format,
            share_handle_hex,
            description,
            partner_id: info.partner_id,
            adapter_luid: found_luid,
            adapter_name: found_adapter_name,
            compatible_with_active_gpu: compatible,
            probe_error,
        });
    }

    results
}

/// Cached D3D11 HLSL shaders for calibration, fused multi-layer GPU compositor, Dual-Kawase Bloom,
/// Post-FX & Stage Light.
pub struct FxShaderPipeline {
    vs: ID3D11VertexShader,
    calibration_ps: ID3D11PixelShader,
    post_fx_ps: ID3D11PixelShader,
    multi_composite_ps: ID3D11PixelShader,
    bloom_prefilter_ps: ID3D11PixelShader,
    kawase_down_ps: ID3D11PixelShader,
    kawase_up_ps: ID3D11PixelShader,
    stage_light_ps: ID3D11PixelShader,
    calibration_cb: ID3D11Buffer,
    post_fx_cb: ID3D11Buffer,
    multi_composite_cb: ID3D11Buffer,
    kawase_cb: ID3D11Buffer,
    stage_light_cb: ID3D11Buffer,
    sampler: ID3D11SamplerState,
    dummy_zero_srv: ID3D11ShaderResourceView,
}

unsafe impl Send for FxShaderPipeline {}

impl FxShaderPipeline {
    pub fn new(device: &ID3D11Device) -> Result<Self> {
        let cal_src = format!("{UNITY_BLEND_COMPAT_HLSL}\n{CALIBRATION_PS_HLSL}");
        let fx_src = format!("{UNITY_BLEND_COMPAT_HLSL}\n{POST_FX_PS_HLSL}");
        let mcomp_src = format!("{UNITY_BLEND_COMPAT_HLSL}\n{MULTI_COMPOSITE_POST_FX_PS_HLSL}");
        let light_src = format!("{UNITY_BLEND_COMPAT_HLSL}\n{STAGE_LIGHT_PS_HLSL}");

        let vs_blob = compile_hlsl(FULLSCREEN_VS_HLSL, "main", "vs_5_0")?;
        let cal_blob = compile_hlsl(&cal_src, "main", "ps_5_0")?;
        let fx_blob = compile_hlsl(&fx_src, "main", "ps_5_0")?;
        let mcomp_blob = compile_hlsl(&mcomp_src, "main", "ps_5_0")?;
        let pre_blob = compile_hlsl(BLOOM_PREFILTER_PS_HLSL, "main", "ps_5_0")?;
        let down_blob = compile_hlsl(KAWASE_DOWN_PS_HLSL, "main", "ps_5_0")?;
        let up_blob = compile_hlsl(KAWASE_UP_PS_HLSL, "main", "ps_5_0")?;
        let light_blob = compile_hlsl(&light_src, "main", "ps_5_0")?;

        let mut vs = None;
        let mut calibration_ps = None;
        let mut post_fx_ps = None;
        let mut multi_composite_ps = None;
        let mut bloom_prefilter_ps = None;
        let mut kawase_down_ps = None;
        let mut kawase_up_ps = None;
        let mut stage_light_ps = None;
        unsafe {
            device
                .CreateVertexShader(blob_bytes(&vs_blob), None, Some(&mut vs))
                .context("CreateVertexShader failed")?;
            device
                .CreatePixelShader(blob_bytes(&cal_blob), None, Some(&mut calibration_ps))
                .context("CreatePixelShader(calibration) failed")?;
            device
                .CreatePixelShader(blob_bytes(&fx_blob), None, Some(&mut post_fx_ps))
                .context("CreatePixelShader(post_fx) failed")?;
            device
                .CreatePixelShader(
                    blob_bytes(&mcomp_blob),
                    None,
                    Some(&mut multi_composite_ps),
                )
                .context("CreatePixelShader(multi_composite) failed")?;
            device
                .CreatePixelShader(
                    blob_bytes(&pre_blob),
                    None,
                    Some(&mut bloom_prefilter_ps),
                )
                .context("CreatePixelShader(bloom_prefilter) failed")?;
            device
                .CreatePixelShader(blob_bytes(&down_blob), None, Some(&mut kawase_down_ps))
                .context("CreatePixelShader(kawase_down) failed")?;
            device
                .CreatePixelShader(blob_bytes(&up_blob), None, Some(&mut kawase_up_ps))
                .context("CreatePixelShader(kawase_up) failed")?;
            device
                .CreatePixelShader(blob_bytes(&light_blob), None, Some(&mut stage_light_ps))
                .context("CreatePixelShader(stage_light) failed")?;
        }

        let calibration_cb =
            create_dynamic_cbuffer(device, size_of::<CalibrationConstantBuffer>() as u32)?;
        let post_fx_cb = create_dynamic_cbuffer(device, size_of::<PostFxConstantBuffer>() as u32)?;
        let multi_composite_cb =
            create_dynamic_cbuffer(device, size_of::<MultiCompositeConstantBuffer>() as u32)?;
        let kawase_cb = create_dynamic_cbuffer(device, size_of::<KawaseConstantBuffer>() as u32)?;
        let stage_light_cb =
            create_dynamic_cbuffer(device, size_of::<StageLightConstantBuffer>() as u32)?;

        let samp_desc = D3D11_SAMPLER_DESC {
            Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
            AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
            AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
            AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
            MipLODBias: 0.0,
            MaxAnisotropy: 1,
            ComparisonFunc: D3D11_COMPARISON_NEVER,
            BorderColor: [0.0; 4],
            MinLOD: 0.0,
            MaxLOD: f32::MAX,
        };
        let mut sampler = None;
        unsafe {
            device
                .CreateSamplerState(&samp_desc, Some(&mut sampler))
                .context("CreateSamplerState failed")?;
        }

        // 1x1 transparent black dummy texture bound to unused texture slots
        let zero_px: [u8; 4] = [0, 0, 0, 0];
        let zero_desc = D3D11_TEXTURE2D_DESC {
            Width: 1,
            Height: 1,
            MipLevels: 1,
            ArraySize: 1,
            Format: SPOUT_DEFAULT_DXGI_FORMAT,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
            CPUAccessFlags: 0,
            MiscFlags: 0,
        };
        let init_data = windows::Win32::Graphics::Direct3D11::D3D11_SUBRESOURCE_DATA {
            pSysMem: zero_px.as_ptr() as *const c_void,
            SysMemPitch: 4,
            SysMemSlicePitch: 4,
        };
        let mut zero_tex = None;
        unsafe {
            device
                .CreateTexture2D(&zero_desc, Some(&init_data), Some(&mut zero_tex))
                .context("CreateTexture2D(dummy_zero) failed")?;
        }
        let dummy_zero_srv = create_srv(device, &zero_tex.context("dummy_zero null")?)?;

        Ok(Self {
            vs: vs.context("VS null")?,
            calibration_ps: calibration_ps.context("Calibration PS null")?,
            post_fx_ps: post_fx_ps.context("PostFX PS null")?,
            multi_composite_ps: multi_composite_ps.context("MultiComposite PS null")?,
            bloom_prefilter_ps: bloom_prefilter_ps.context("BloomPrefilter PS null")?,
            kawase_down_ps: kawase_down_ps.context("KawaseDown PS null")?,
            kawase_up_ps: kawase_up_ps.context("KawaseUp PS null")?,
            stage_light_ps: stage_light_ps.context("StageLight PS null")?,
            calibration_cb,
            post_fx_cb,
            multi_composite_cb,
            kawase_cb,
            stage_light_cb,
            sampler: sampler.context("Sampler null")?,
            dummy_zero_srv,
        })
    }

    /// Create a temporary SRV for a transient GPU texture (e.g. a live WGC frame surface).
    /// Callers MUST drop this SRV before `frame.Close()` on WGC frames.
    pub fn create_srv_for_texture(
        device: &ID3D11Device,
        tex: &ID3D11Texture2D,
    ) -> Result<ID3D11ShaderResourceView> {
        create_srv(device, tex)
    }

    /// Render the transparent animated calibration pattern directly into a cached RTV (zero view alloc).
    pub fn render_calibration_to_rtv(
        &self,
        context: &ID3D11DeviceContext,
        rtv: &ID3D11RenderTargetView,
        width: u32,
        height: u32,
        params: CalibrationParams,
    ) -> Result<()> {
        let cb_data = CalibrationConstantBuffer {
            width: width as f32,
            height: height as f32,
            time_secs: params.time_secs,
            gamma: params.gamma.clamp(0.4, 2.5),
            alpha_mode: params.alpha_mode.to_shader_mode(),
            flip_y: u32::from(params.flip_y),
            _pad0: 0,
            _pad1: 0,
        };
        upload_cbuffer(context, &self.calibration_cb, &cb_data)?;

        let vp = D3D11_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: width as f32,
            Height: height as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        };

        unsafe {
            let rtvs = [Some(rtv.clone())];
            context.OMSetRenderTargets(Some(&rtvs), None);
            context.OMSetBlendState(None, None, 0xFFFF_FFFF);
            context.RSSetViewports(Some(&[vp]));
            context.IASetInputLayout(None);
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(&self.vs, None);
            context.PSSetShader(&self.calibration_ps, None);
            let cbs = [Some(self.calibration_cb.clone())];
            context.PSSetConstantBuffers(0, Some(&cbs));
            context.Draw(3, 0);
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    /// Render the transparent animated calibration pattern into `dst`.
    pub fn render_calibration(
        &self,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        dst: &ID3D11Texture2D,
        params: CalibrationParams,
    ) -> Result<()> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            dst.GetDesc(&mut desc);
        }
        let rtv = create_rtv(device, dst)?;
        self.render_calibration_to_rtv(context, &rtv, desc.Width, desc.Height, params)
    }

    /// Process a Premultiplied input `ID3D11Texture2D` through the Post-FX shader into `dst`.
    pub fn render_post_fx(
        &self,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        src_premul: &ID3D11Texture2D,
        dst: &ID3D11Texture2D,
        params: PostFxParams,
    ) -> Result<()> {
        self.render_post_fx_ex(device, context, src_premul, dst, params, 0.0, 0.0, None)
    }

    /// Full Post-FX pass with optional 0.1ms Dual-Kawase Bloom + Rust `SpectrumHub`-driven Bass RGB Split.
    #[allow(clippy::too_many_arguments)]
    pub fn render_post_fx_ex(
        &self,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        src_premul: &ID3D11Texture2D,
        dst: &ID3D11Texture2D,
        params: PostFxParams,
        bass_energy: f32,
        beat_pulse: f32,
        bloom_scratch: Option<&mut BloomScratch>,
    ) -> Result<()> {
        let mut dst_desc = D3D11_TEXTURE2D_DESC::default();
        let mut src_desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            dst.GetDesc(&mut dst_desc);
            src_premul.GetDesc(&mut src_desc);
        }
        let srv = create_srv(device, src_premul)?;
        let rtv = create_rtv(device, dst)?;
        self.render_post_fx_srv_to_rtv(
            device,
            context,
            &srv,
            UvCropRect::full(src_desc.Width, src_desc.Height),
            (src_desc.Width, src_desc.Height),
            &rtv,
            (dst_desc.Width, dst_desc.Height),
            params,
            bass_energy,
            beat_pulse,
            bloom_scratch,
        )
    }

    /// Zero-view-churn Post-FX pass reading a cached/borrowed SRV (supporting full texture OR
    /// atlas sub-rect `src_crop`) and rendering directly into a cached RTV (e.g. `SpoutSender::shared_rtv`).
    #[allow(clippy::too_many_arguments)]
    pub fn render_post_fx_srv_to_rtv(
        &self,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        src_srv: &ID3D11ShaderResourceView,
        src_crop: UvCropRect,
        src_tex_size: (u32, u32),
        dst_rtv: &ID3D11RenderTargetView,
        dst_size: (u32, u32),
        params: PostFxParams,
        bass_energy: f32,
        beat_pulse: f32,
        bloom_scratch: Option<&mut BloomScratch>,
    ) -> Result<()> {
        let (dst_w, dst_h) = dst_size;
        let (src_w, src_h) = src_tex_size;

        let bloom_intensity = if params.bloom_intensity.is_finite() {
            params.bloom_intensity.clamp(0.0, 2.0)
        } else {
            0.0
        };
        let bloom_threshold = if params.bloom_threshold.is_finite() {
            params.bloom_threshold.clamp(0.05, 1.0)
        } else {
            0.65
        };

        // Run 3-pass Dual-Kawase Bloom (1/2 prefilter -> 1/4 down -> 1/2 up) ONLY when bloom_intensity > 0
        // Uses cached GpuRenderTarget RTV+SRV -> ZERO per-frame D3D11 view allocations!
        let bloom_srv = if bloom_intensity > 1e-4 {
            if let Some(scratch) = bloom_scratch {
                scratch.ensure(device, dst_w, dst_h)?;
                let half_a = scratch.half_a.as_ref().unwrap();
                let quarter = scratch.quarter.as_ref().unwrap();
                let half_b = scratch.half_b.as_ref().unwrap();
                let full_crop_half = UvCropRect::full(half_a.width, half_a.height);
                let full_crop_quarter = UvCropRect::full(quarter.width, quarter.height);

                // Pass 1: src (with atlas crop & strict inner clamp!) -> half_a (prefilter)
                self.run_kawase_pass_views(
                    context,
                    &self.bloom_prefilter_ps,
                    src_srv,
                    src_crop,
                    &half_a.rtv,
                    half_a.width,
                    half_a.height,
                    0.5 / (src_w.max(1) as f32),
                    0.5 / (src_h.max(1) as f32),
                    bloom_threshold,
                )?;
                // Pass 2: half_a -> quarter (5-tap downsample)
                self.run_kawase_pass_views(
                    context,
                    &self.kawase_down_ps,
                    &half_a.srv,
                    full_crop_half,
                    &quarter.rtv,
                    quarter.width,
                    quarter.height,
                    0.5 / (half_a.width.max(1) as f32),
                    0.5 / (half_a.height.max(1) as f32),
                    0.0,
                )?;
                // Pass 3: quarter -> half_b (8-tap tent upsample)
                self.run_kawase_pass_views(
                    context,
                    &self.kawase_up_ps,
                    &quarter.srv,
                    full_crop_quarter,
                    &half_b.rtv,
                    half_b.width,
                    half_b.height,
                    0.5 / (quarter.width.max(1) as f32),
                    0.5 / (quarter.height.max(1) as f32),
                    0.0,
                )?;
                half_b.srv.clone()
            } else {
                self.dummy_zero_srv.clone()
            }
        } else {
            self.dummy_zero_srv.clone()
        };

        let bass_c = if params.bass_chromatic.is_finite() {
            params.bass_chromatic.clamp(0.0, 1.0)
        } else {
            0.0
        };
        let audio_drive = (0.35 * bass_energy.clamp(0.0, 1.0) + 0.65 * beat_pulse.clamp(0.0, 1.0))
            .clamp(0.0, 1.0);
        let chromatic_offset = if bass_c > 1e-4 {
            bass_c * (0.12 + 0.88 * audio_drive) * 0.018
        } else {
            0.0
        };

        let cb_data = PostFxConstantBuffer {
            gamma: params.gamma.clamp(0.4, 2.5),
            saturation: params.saturation.clamp(0.0, 2.5),
            brightness: params.brightness.clamp(0.2, 2.5),
            opacity: params.opacity.clamp(0.0, 1.0),
            edge_feather: params.edge_feather.clamp(0.0, 1.0),
            alpha_mode: params.alpha_mode.to_shader_mode(),
            flip_y: u32::from(params.flip_y),
            bloom_intensity,
            chromatic_offset,
            _pad0: 0.0,
            uv_offset: src_crop.uv_offset,
            uv_scale: src_crop.uv_scale,
            local_half_texel: src_crop.local_half_texel,
        };
        upload_cbuffer(context, &self.post_fx_cb, &cb_data)?;

        let vp = D3D11_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: dst_w as f32,
            Height: dst_h as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        };

        unsafe {
            let rtvs = [Some(dst_rtv.clone())];
            let srvs = [Some(src_srv.clone()), Some(bloom_srv)];
            let samps = [Some(self.sampler.clone())];
            let cbs = [Some(self.post_fx_cb.clone())];

            context.OMSetRenderTargets(Some(&rtvs), None);
            context.OMSetBlendState(None, None, 0xFFFF_FFFF);
            context.RSSetViewports(Some(&[vp]));
            context.IASetInputLayout(None);
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(&self.vs, None);
            context.PSSetShader(&self.post_fx_ps, None);
            context.PSSetShaderResources(0, Some(&srvs));
            context.PSSetSamplers(0, Some(&samps));
            context.PSSetConstantBuffers(0, Some(&cbs));
            context.Draw(3, 0);

            let empty_srvs: [Option<ID3D11ShaderResourceView>; 2] = [None, None];
            context.PSSetShaderResources(0, Some(&empty_srvs));
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn run_kawase_pass_views(
        &self,
        context: &ID3D11DeviceContext,
        ps: &ID3D11PixelShader,
        src_srv: &ID3D11ShaderResourceView,
        src_crop: UvCropRect,
        dst_rtv: &ID3D11RenderTargetView,
        dst_w: u32,
        dst_h: u32,
        half_px_x: f32,
        half_px_y: f32,
        threshold: f32,
    ) -> Result<()> {
        let cb = KawaseConstantBuffer {
            half_pixel_x: half_px_x,
            half_pixel_y: half_px_y,
            threshold,
            _pad0: 0.0,
            uv_offset: src_crop.uv_offset,
            uv_scale: src_crop.uv_scale,
            uv_clamp_min: src_crop.uv_clamp_min,
            uv_clamp_max: src_crop.uv_clamp_max,
        };
        upload_cbuffer(context, &self.kawase_cb, &cb)?;

        let vp = D3D11_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: dst_w as f32,
            Height: dst_h as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        };
        unsafe {
            let rtvs = [Some(dst_rtv.clone())];
            let srvs = [Some(src_srv.clone())];
            let samps = [Some(self.sampler.clone())];
            let cbs = [Some(self.kawase_cb.clone())];

            context.OMSetRenderTargets(Some(&rtvs), None);
            context.OMSetBlendState(None, None, 0xFFFF_FFFF);
            context.RSSetViewports(Some(&[vp]));
            context.IASetInputLayout(None);
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(&self.vs, None);
            context.PSSetShader(ps, None);
            context.PSSetShaderResources(0, Some(&srvs));
            context.PSSetSamplers(0, Some(&samps));
            context.PSSetConstantBuffers(0, Some(&cbs));
            context.Draw(3, 0);

            let empty_srvs: [Option<ID3D11ShaderResourceView>; 1] = [None];
            context.PSSetShaderResources(0, Some(&empty_srvs));
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    /// Render the pure-GPU zero-WebView2 `Canto - Stage Light` shader directly into a cached RTV.
    pub fn render_stage_light_to_rtv(
        &self,
        context: &ID3D11DeviceContext,
        rtv: &ID3D11RenderTargetView,
        width: u32,
        height: u32,
        params: StageLightRenderParams,
    ) -> Result<()> {
        let cb_data = StageLightConstantBuffer {
            width: width as f32,
            height: height as f32,
            time_secs: params.time_secs,
            style: match params.style {
                SpoutStageLightStyle::Aurora => 0,
                SpoutStageLightStyle::StageRim => 1,
                SpoutStageLightStyle::PulseWash => 2,
            },
            color0: params.palette[0],
            bass: params.bass.clamp(0.0, 1.0),
            color1: params.palette[1],
            vocal: params.vocal.clamp(0.0, 1.0),
            color2: params.palette[2],
            treble: params.treble.clamp(0.0, 1.0),
            beat_pulse: params.beat_pulse.clamp(0.0, 1.0),
            downbeat_pulse: params.downbeat_pulse.clamp(0.0, 1.0),
            rms: params.rms.clamp(0.0, 1.0),
            mid: params.mid.clamp(0.0, 1.0),
            gamma: params.fx.gamma.clamp(0.4, 2.5),
            saturation: params.fx.saturation.clamp(0.0, 2.5),
            brightness: params.fx.brightness.clamp(0.2, 2.5),
            opacity: params.fx.opacity.clamp(0.0, 1.0),
            edge_feather: params.fx.edge_feather.clamp(0.0, 1.0),
            alpha_mode: params.fx.alpha_mode.to_shader_mode(),
            flip_y: u32::from(params.fx.flip_y),
            _pad0: 0,
        };
        upload_cbuffer(context, &self.stage_light_cb, &cb_data)?;

        let vp = D3D11_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: width as f32,
            Height: height as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        };

        unsafe {
            let rtvs = [Some(rtv.clone())];
            let cbs = [Some(self.stage_light_cb.clone())];
            context.OMSetRenderTargets(Some(&rtvs), None);
            context.OMSetBlendState(None, None, 0xFFFF_FFFF);
            context.RSSetViewports(Some(&[vp]));
            context.IASetInputLayout(None);
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(&self.vs, None);
            context.PSSetShader(&self.stage_light_ps, None);
            context.PSSetConstantBuffers(0, Some(&cbs));
            context.Draw(3, 0);
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    /// Render the pure-GPU zero-WebView2 `Canto - Stage Light` shader into `dst`.
    pub fn render_stage_light(
        &self,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        dst: &ID3D11Texture2D,
        params: StageLightRenderParams,
    ) -> Result<()> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            dst.GetDesc(&mut desc);
        }
        let rtv = create_rtv(device, dst)?;
        self.render_stage_light_to_rtv(context, &rtv, desc.Width, desc.Height, params)
    }

    /// Single-pass 1..=5 layer Porter-Duff `SrcOver` compositor with per-layer destination rect &
    /// opacity fused with Post-FX (zero intermediate `composite_tex` / `output_tex` when Bloom/Chromatic are off).
    /// When `composite_only == true`, writes raw Premultiplied composite output without PostFX or
    /// `UnityBlendCompat` so a subsequent Dual-Kawase Bloom + Chromatic pass never double-compensates.
    #[allow(clippy::too_many_arguments)]
    pub fn render_multi_composite_layers_to_rtv(
        &self,
        context: &ID3D11DeviceContext,
        layers: &[CompositeLayerInput<'_>],
        dst_rtv: &ID3D11RenderTargetView,
        dst_size: (u32, u32),
        params: PostFxParams,
        composite_only: bool,
    ) -> Result<()> {
        let count = layers.len().min(MAX_COMPOSITE_LAYERS);
        if count == 0 {
            return Ok(());
        }
        let mut layer_uv_rect = [[0.0f32, 0.0, 1.0, 1.0]; MAX_COMPOSITE_LAYERS];
        let mut layer_uv_clamp = [[0.0f32, 0.0, 1.0, 1.0]; MAX_COMPOSITE_LAYERS];
        let mut layer_dst_rect = [[0.0f32, 0.0, 1.0, 1.0]; MAX_COMPOSITE_LAYERS];
        let mut layer_opacities = [1.0f32; MAX_COMPOSITE_LAYERS];
        let mut srvs: [Option<ID3D11ShaderResourceView>; MAX_COMPOSITE_LAYERS] = [
            Some(self.dummy_zero_srv.clone()),
            Some(self.dummy_zero_srv.clone()),
            Some(self.dummy_zero_srv.clone()),
            Some(self.dummy_zero_srv.clone()),
            Some(self.dummy_zero_srv.clone()),
        ];

        for (i, layer) in layers.iter().take(MAX_COMPOSITE_LAYERS).enumerate() {
            srvs[i] = Some(layer.srv.clone());
            layer_uv_rect[i] = [
                layer.src_crop.uv_offset[0],
                layer.src_crop.uv_offset[1],
                layer.src_crop.uv_scale[0],
                layer.src_crop.uv_scale[1],
            ];
            layer_uv_clamp[i] = [
                layer.src_crop.uv_clamp_min[0],
                layer.src_crop.uv_clamp_min[1],
                layer.src_crop.uv_clamp_max[0],
                layer.src_crop.uv_clamp_max[1],
            ];
            layer_dst_rect[i] = layer.dst_rect;
            layer_opacities[i] = if layer.opacity.is_finite() {
                layer.opacity.clamp(0.0, 1.0)
            } else {
                1.0
            };
        }

        let cb_data = MultiCompositeConstantBuffer {
            layer_uv_rect,
            layer_uv_clamp,
            layer_dst_rect,
            layer_opacity_0_3: [
                layer_opacities[0],
                layer_opacities[1],
                layer_opacities[2],
                layer_opacities[3],
            ],
            layer_opacity_4: layer_opacities[4],
            gamma: params.gamma.clamp(0.4, 2.5),
            saturation: params.saturation.clamp(0.0, 2.5),
            brightness: params.brightness.clamp(0.2, 2.5),
            opacity: params.opacity.clamp(0.0, 1.0),
            edge_feather: params.edge_feather.clamp(0.0, 1.0),
            alpha_mode: params.alpha_mode.to_shader_mode(),
            flip_y: u32::from(params.flip_y),
            layer_count: count as u32,
            composite_only: u32::from(composite_only),
            _pad0: 0,
            _pad1: 0,
        };
        upload_cbuffer(context, &self.multi_composite_cb, &cb_data)?;

        let (dst_w, dst_h) = dst_size;
        let vp = D3D11_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: dst_w as f32,
            Height: dst_h as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        };

        unsafe {
            let rtvs = [Some(dst_rtv.clone())];
            let samps = [Some(self.sampler.clone())];
            let cbs = [Some(self.multi_composite_cb.clone())];

            context.OMSetRenderTargets(Some(&rtvs), None);
            context.OMSetBlendState(None, None, 0xFFFF_FFFF);
            context.RSSetViewports(Some(&[vp]));
            context.IASetInputLayout(None);
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(&self.vs, None);
            context.PSSetShader(&self.multi_composite_ps, None);
            context.PSSetShaderResources(0, Some(&srvs));
            context.PSSetSamplers(0, Some(&samps));
            context.PSSetConstantBuffers(0, Some(&cbs));
            context.Draw(3, 0);

            let empty_srvs: [Option<ID3D11ShaderResourceView>; MAX_COMPOSITE_LAYERS] =
                [None, None, None, None, None];
            context.PSSetShaderResources(0, Some(&empty_srvs));
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    /// Backwards-compatible wrapper for full-canvas 1..=5 layer compositing.
    #[allow(clippy::too_many_arguments)]
    pub fn render_multi_composite_post_fx_to_rtv(
        &self,
        context: &ID3D11DeviceContext,
        layers: &[(&ID3D11ShaderResourceView, UvCropRect)],
        dst_rtv: &ID3D11RenderTargetView,
        dst_size: (u32, u32),
        params: PostFxParams,
        composite_only: bool,
    ) -> Result<()> {
        let mut full_layers: Vec<CompositeLayerInput<'_>> =
            Vec::with_capacity(layers.len().min(MAX_COMPOSITE_LAYERS));
        for &(srv, crop) in layers.iter().take(MAX_COMPOSITE_LAYERS) {
            full_layers.push(CompositeLayerInput::full(srv, crop));
        }
        self.render_multi_composite_layers_to_rtv(
            context,
            &full_layers,
            dst_rtv,
            dst_size,
            params,
            composite_only,
        )
    }

    /// Composite two Premultiplied BGRA textures (`top_premul` SrcOver `bottom_premul`) into `dst_premul`.
    pub fn render_composite(
        &self,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
        bottom_premul: &ID3D11Texture2D,
        top_premul: &ID3D11Texture2D,
        dst_premul: &ID3D11Texture2D,
    ) -> Result<()> {
        let mut dst_desc = D3D11_TEXTURE2D_DESC::default();
        let mut bot_desc = D3D11_TEXTURE2D_DESC::default();
        let mut top_desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            dst_premul.GetDesc(&mut dst_desc);
            bottom_premul.GetDesc(&mut bot_desc);
            top_premul.GetDesc(&mut top_desc);
        }
        let srv_bottom = create_srv(device, bottom_premul)?;
        let srv_top = create_srv(device, top_premul)?;
        let rtv = create_rtv(device, dst_premul)?;
        self.render_multi_composite_post_fx_to_rtv(
            context,
            &[
                (&srv_bottom, UvCropRect::full(bot_desc.Width, bot_desc.Height)),
                (&srv_top, UvCropRect::full(top_desc.Width, top_desc.Height)),
            ],
            &rtv,
            (dst_desc.Width, dst_desc.Height),
            PostFxParams::default(),
            true,
        )
    }
}

fn compile_hlsl(source: &str, entry: &str, target: &str) -> Result<ID3DBlob> {
    let entry_c = std::ffi::CString::new(entry)?;
    let target_c = std::ffi::CString::new(target)?;
    let mut code: Option<ID3DBlob> = None;
    let mut errors: Option<ID3DBlob> = None;
    let res = unsafe {
        D3DCompile(
            source.as_ptr() as *const c_void,
            source.len(),
            PCSTR::null(),
            None,
            None,
            PCSTR::from_raw(entry_c.as_ptr() as *const u8),
            PCSTR::from_raw(target_c.as_ptr() as *const u8),
            0,
            0,
            &mut code,
            Some(&mut errors),
        )
    };
    if let Err(err) = res {
        let msg = errors
            .as_ref()
            .map(|b| String::from_utf8_lossy(blob_bytes(b)).to_string())
            .unwrap_or_else(|| err.to_string());
        bail!("HLSL compile ({target}/{entry}) failed: {msg}");
    }
    code.context("D3DCompile returned empty bytecode blob")
}

fn blob_bytes(blob: &ID3DBlob) -> &[u8] {
    unsafe {
        std::slice::from_raw_parts(blob.GetBufferPointer() as *const u8, blob.GetBufferSize())
    }
}

fn create_dynamic_cbuffer(device: &ID3D11Device, byte_width: u32) -> Result<ID3D11Buffer> {
    let desc = D3D11_BUFFER_DESC {
        ByteWidth: byte_width,
        Usage: D3D11_USAGE_DYNAMIC,
        BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
        CPUAccessFlags: D3D11_CPU_ACCESS_WRITE.0 as u32,
        MiscFlags: 0,
        StructureByteStride: 0,
    };
    let mut buf = None;
    unsafe {
        device
            .CreateBuffer(&desc, None, Some(&mut buf))
            .context("CreateBuffer(cbuffer) failed")?;
    }
    buf.context("CreateBuffer returned None")
}

fn upload_cbuffer<T: Copy>(
    context: &ID3D11DeviceContext,
    buf: &ID3D11Buffer,
    data: &T,
) -> Result<()> {
    let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
    unsafe {
        context
            .Map(buf, 0, D3D11_MAP_WRITE_DISCARD, 0, Some(&mut mapped))
            .context("Map cbuffer failed")?;
        ptr::copy_nonoverlapping(
            data as *const T as *const u8,
            mapped.pData as *mut u8,
            size_of::<T>(),
        );
        context.Unmap(buf, 0);
    }
    Ok(())
}

fn create_rtv(device: &ID3D11Device, tex: &ID3D11Texture2D) -> Result<ID3D11RenderTargetView> {
    let mut rtv = None;
    unsafe {
        device
            .CreateRenderTargetView(tex, None, Some(&mut rtv))
            .context("CreateRenderTargetView failed")?;
    }
    rtv.context("CreateRenderTargetView returned None")
}

fn create_srv(device: &ID3D11Device, tex: &ID3D11Texture2D) -> Result<ID3D11ShaderResourceView> {
    let mut srv = None;
    unsafe {
        device
            .CreateShaderResourceView(tex, None, Some(&mut srv))
            .context("CreateShaderResourceView failed")?;
    }
    srv.context("CreateShaderResourceView returned None")
}
