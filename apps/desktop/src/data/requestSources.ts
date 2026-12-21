export interface RequestSourceChannel {
  id: string;
  label: string;
  freq: string;
  hint: string;
}

export const REQUEST_SOURCE_CHANNELS: RequestSourceChannel[] = [
  { id: "all", label: "全平台", freq: "88.0", hint: "全网 10 路音源并发聚合检索" },
  { id: "netease", label: "网易云", freq: "91.4", hint: "网易云音乐单曲与直链" },
  { id: "qq", label: "QQ音乐", freq: "94.2", hint: "QQ 音乐与 QRC 逐字歌词" },
  { id: "kuwo", label: "酷我", freq: "96.8", hint: "酷我音乐无损源" },
  { id: "kugou", label: "酷狗", freq: "99.1", hint: "酷狗音乐与 KRC 歌词" },
  { id: "kugou-instr", label: "伴奏", freq: "101.5", hint: "酷狗纯伴奏 / 唱见通道" },
  { id: "migu", label: "咪咕", freq: "103.2", hint: "咪咕音乐源" },
  { id: "bilibili-video", label: "BV视频", freq: "105.0", hint: "B站 BV / av 16:9 银幕视频" },
  { id: "bilibili", label: "B站音频", freq: "106.8", hint: "B站音乐区 au 音频" },
  { id: "local", label: "本地库", freq: "AUX", hint: "本机无损 FLAC / WAV / MP3" },
];
