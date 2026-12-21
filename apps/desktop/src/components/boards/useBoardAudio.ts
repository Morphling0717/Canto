import { useEffect, useRef } from "react";
import type { ObsSourceParam } from "../../types";
import { normSpectrumVal, useSpectrumStreamRef } from "../../utils/useSpectrumStream";

export interface BoardAudioState {
  active: boolean;
  bands: number[];
  rms: number;
  bass: number;
  vocal: number;
  treble: number;
  beatPulse: number;
  lastRecvPerf: number;
}

/**
 * Zero-React-rerender 60fps Rust FFT audio telemetry hook for OBS Song Boards.
 * Multiplexed onto `SHARED_SPECTRUM_POOL` (`useSpectrumStreamRef`) so boards, lyrics,
 * and spectrum widgets on the same page share ONE `/ws/spectrum` socket & ONE `JSON.parse`.
 */
export function useBoardAudio(
  enabled: boolean,
  serverPort = 29580,
  stageSource: ObsSourceParam = "auto",
): React.MutableRefObject<BoardAudioState> {
  const stateRef = useRef<BoardAudioState>({
    active: false,
    bands: new Array(32).fill(0),
    rms: 0,
    bass: 0,
    vocal: 0,
    treble: 0,
    beatPulse: 0,
    lastRecvPerf: 0,
  });

  const onFrameRef = useRef<(() => void) | null>(null);
  const { frameRef, lastRecvPerfRef } = useSpectrumStreamRef(
    enabled,
    serverPort,
    stageSource,
    onFrameRef,
  );

  onFrameRef.current = () => {
    const parsed = frameRef.current;
    if (!parsed || !Array.isArray(parsed.bands)) return;
    const st = stateRef.current;
    st.active = Boolean(parsed.active);
    st.rms = normSpectrumVal(parsed.rms);
    const len = Math.min(32, parsed.bands.length);
    let bassSum = 0;
    let vocalSum = 0;
    let trebleSum = 0;
    for (let i = 0; i < 32; i++) {
      const norm = i < len ? normSpectrumVal(parsed.bands[i]) : 0;
      st.bands[i] = norm;
      if (i < 5) bassSum += norm;
      else if (i >= 6 && i < 18) vocalSum += norm;
      else if (i >= 20) trebleSum += norm;
    }
    st.bass =
      typeof parsed.bass === "number" && Number.isFinite(parsed.bass)
        ? normSpectrumVal(parsed.bass)
        : bassSum / 5;
    st.vocal =
      typeof parsed.vocal === "number" && Number.isFinite(parsed.vocal)
        ? normSpectrumVal(parsed.vocal)
        : vocalSum / 12;
    st.treble =
      typeof parsed.treble === "number" && Number.isFinite(parsed.treble)
        ? normSpectrumVal(parsed.treble)
        : trebleSum / 12;
    const rawBeat =
      typeof parsed.beat_pulse === "number" && Number.isFinite(parsed.beat_pulse)
        ? normSpectrumVal(parsed.beat_pulse)
        : Math.max(0, st.bass - 0.42) * 1.8;
    st.beatPulse = Math.max(rawBeat, st.beatPulse * 0.72);
    st.lastRecvPerf = lastRecvPerfRef.current || performance.now();
  };

  useEffect(() => {
    if (!enabled) {
      const st = stateRef.current;
      st.active = false;
      st.rms = 0;
      st.bass = 0;
      st.vocal = 0;
      st.treble = 0;
      st.beatPulse = 0;
      st.bands.fill(0);
      st.lastRecvPerf = 0;
    }
  }, [enabled, serverPort, stageSource]);

  return stateRef;
}
