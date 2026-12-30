export interface RequestSourceChannel {
  id: string;
  label: string;
  freq: string;
  hint: string;
}

export const REQUEST_SOURCE_CHANNELS: RequestSourceChannel[] = [
  { id: "all", label: "全平台", freq: "88.0", hint: "" },
  { id: "netease", label: "网易云", freq: "91.4", hint: "" },
  { id: "qq", label: "QQ音乐", freq: "94.2", hint: "" },
  { id: "kuwo", label: "酷我", freq: "96.8", hint: "" },
  { id: "kugou", label: "酷狗", freq: "99.1", hint: "" },
  { id: "kugou-instr", label: "伴奏", freq: "101.5", hint: "" },
  { id: "migu", label: "咪咕", freq: "103.2", hint: "" },
  { id: "bilibili-video", label: "B站视频", freq: "105.0", hint: "" },
  { id: "bilibili", label: "B站音频", freq: "106.8", hint: "" },
  { id: "local", label: "本地", freq: "AUX", hint: "" },
];
