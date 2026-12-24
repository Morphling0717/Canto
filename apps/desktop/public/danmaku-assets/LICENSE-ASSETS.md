# Canto Danmaku Visual Prototype — 资产来源、处理工艺与许可清单

本文档如实记录 `prototype/danmaku-visual/` 中使用的全部视觉资产、原始图与终稿路径、处理步骤及第三方开源依赖，严禁将来源不明的素材或简陋占位图标注为最终精绘资产。

---

## 一、核心插画资产（路线 B · 透明 PNG/WebP，已通过四背景零脏边验收）

| 资产名称 | 所属主题 | 用途 | 原始素材路径 | 最终透明资产路径 | 分辨率 | 来源 / 作者 | 处理工艺 | 状态 |
|---|---|---|---|---|---|---|---|---|
| `opera-crown.webp` | Nocturne | 舞台顶部破框歌剧翼冠 | `raw-assets/nocturne-opera-crown-raw.jpg` | `public/assets/nocturne/opera-crown.webp` | `560×222` (`@2x`) | AI 辅助原创生成（Nano Banana） | 绿幕色度软边抠图 + 边缘绿溢净化 + 3 轮内侧 RGB 色彩外推 | 终稿（四背景验收通过） |
| `wax-seal.webp` | Nocturne | SC 蜡封信件火漆印章 | `raw-assets/nocturne-wax-seal-raw.jpg` | `public/assets/nocturne/wax-seal.webp` | `220×220` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `satin-bow.webp` | Nocturne | 弹幕铭牌右上角破框缎带结 | `raw-assets/nocturne-satin-bow-raw.jpg` | `public/assets/nocturne/satin-bow.webp` | `202×219` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `corner-filigree.webp` | Nocturne | 舞台四角暗铁巴洛克雕花（四向镜像） | `raw-assets/nocturne-corner-filigree-raw.jpg` | `public/assets/nocturne/corner-filigree.webp` | `280×278` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `morpho-butterfly-hero.webp` | Morpho | 尖拱圣殿栖息主蓝闪蝶 & 星盘上舰主纹章 | `raw-assets/morpho-butterfly-hero-raw.jpg` | `public/assets/morpho/morpho-butterfly-hero.webp` | `320×310` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `morpho-butterfly-mini.webp` | Morpho | 细线浮标左上角破框轻栖小蓝闪蝶 | `raw-assets/morpho-butterfly-mini-raw.jpg` | `public/assets/morpho/morpho-butterfly-mini.webp` | `193×200` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `moon-lantern.png` | Morpho | 电池红包月夜星灯挂坠 | `raw-assets/morpho-moon-lantern-raw.jpg` | `public/danmaku-assets/morpho/moon-lantern.png` | `108×260` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `velvet-bow-hero.png` | Velvet Lace | 奶油玫瑰缎带珍珠蝴蝶结（顶角与 SC 丝带饰件） | `raw_velvet_bow_hero_*.jpg` | `public/danmaku-assets/velvet_lace/velvet-bow-hero.png` | `322×340` (`@2x`) | AI 辅助原创生成（Nano Banana） | 绿幕色度软边抠图 + 边缘绿溢净化 + 3 轮内侧 RGB 外推 | 终稿（四背景验收通过） |
| `velvet-rose-brooch.png` | Velvet Lace | 酒红丝绒玫瑰浮雕胸针（大航海主徽章） | `raw_velvet_rose_brooch_*.jpg` | `public/danmaku-assets/velvet_lace/velvet-rose-brooch.png` | `203×300` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `velvet-sachet.png` | Velvet Lace | 绯红刺绣丝绒流苏香囊（红包挂坠） | `raw_velvet_sachet_*.jpg` | `public/danmaku-assets/velvet_lace/velvet-sachet.png` | `91×260` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `astral-eclipse-emblem.png` | Astral | 铂银机械日蚀星仪顶徽 | `raw_astral_eclipse_emblem_*.jpg` | `public/danmaku-assets/astral/astral-eclipse-emblem.png` | `560×186` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `astral-compass-seal.png` | Astral | 银金精密星象罗盘印章（大航海主徽章） | `raw_astral_compass_seal_*.jpg` | `public/danmaku-assets/astral/astral-compass-seal.png` | `299×300` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `astral-comet-gem.png` | Astral | 冰蓝星彗切面宝石挂坠（付费礼物徽章） | `raw_astral_comet_gem_*.jpg` | `public/danmaku-assets/astral/astral-comet-gem.png` | `210×240` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `sakura-branch-hero.png` | Sakura | 工笔垂樱金蕊花枝（画卷右上破框饰件） | `raw_sakura_branch_hero_*.jpg` | `public/danmaku-assets/sakura/sakura-branch-hero.png` | `360×260` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `sakura-fan-crest.png` | Sakura | 描金樱花折扇与朱红盘长结流苏（大航海主徽章） | `raw_sakura_fan_crest_*.jpg` | `public/danmaku-assets/sakura/sakura-fan-crest.png` | `300×257` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `sakura-lantern-charm.png` | Sakura | 朱红鎏金樱花宫灯流苏挂坠（红包挂件） | `raw_sakura_lantern_charm_*.jpg` | `public/danmaku-assets/sakura/sakura-lantern-charm.png` | `101×260` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `cyber-visor-crest.png` | Cyber | 机甲光学目镜与电青/洋红能量翼顶徽 | `raw_cyber_visor_crest_*.jpg` | `public/danmaku-assets/cyber/cyber-visor-crest.png` | `560×165` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `cyber-core-emblem.png` | Cyber | 碳钛八角装甲星核反应堆印章（大航海主徽章） | `raw_cyber_core_emblem_*.jpg` | `public/danmaku-assets/cyber/cyber-core-emblem.png` | `299×300` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `cyber-energy-cell.png` | Cyber | 切面电青紫红等离子能量罐（付费礼物徽章） | `raw_cyber_energy_cell_*.jpg` | `public/danmaku-assets/cyber/cyber-energy-cell.png` | `104×240` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过） |
| `playbill-quill-crest.png` | Playbill | 交叉象牙羽毛笔、绯红竖琴火漆与古金卷草顶徽 | `raw_playbill_quill_crest_*.jpg` | `public/danmaku-assets/playbill/playbill-quill-crest.png` | `560×177` (`@2x`) | AI 辅助原创生成（Nano Banana） | 绿幕色度软边抠图 + 边缘绿溢净化 + 3 轮内侧 RGB 外推 + 缩放后 2px 零 Alpha 安全边 | 终稿（四背景验收通过，0/0/0/0） |
| `playbill-tassel-bookmark.png` | Playbill | 古铜雕花宝石帽与绯红真丝剧场书签流苏 | `raw_playbill_tassel_bookmark_*.jpg` | `public/danmaku-assets/playbill/playbill-tassel-bookmark.png` | `67×260` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过，0/0/0/0） |
| `playbill-gold-corner.png` | Playbill | 暖金巴洛克宝石角花（四向镜像） | `raw_playbill_gold_corner_*.jpg` | `public/danmaku-assets/playbill/playbill-gold-corner.png` | `280×279` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过，0/0/0/0） |
| `pastel-sugar-bell.png` | Pastel | 奶油糖霜羽翼星铃铛与珍珠垂坠挂饰 | `raw_pastel_sugar_bell_*.jpg` | `public/danmaku-assets/pastel/pastel-sugar-bell.png` | `164×320` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过，0/0/0/0） |
| `pastel-ribbon-bow.png` | Pastel | 草莓奶霜与浅空蓝双层蕾丝珍珠蝴蝶结 | `raw_pastel_ribbon_bow_*.jpg` | `public/danmaku-assets/pastel/pastel-ribbon-bow.png` | `320×305` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过，0/0/0/0） |
| `pastel-teapot-seal.png` | Pastel | 釉瓷条纹下午茶壶与草莓马卡龙徽章 | `raw_pastel_teapot_seal_*.jpg` | `public/danmaku-assets/pastel/pastel-teapot-seal.png` | `300×241` (`@2x`) | AI 辅助原创生成（Nano Banana） | 同上 | 终稿（四背景验收通过，0/0/0/0） |

---

## 二、结构矢量资产（原创手写 SVG）

| 文件路径 | 所属主题 | 用途 | 来源与许可 |
|---|---|---|---|
| `public/assets/nocturne/treble-clef-staff.svg` | Nocturne | 舞台底部交叉粉紫丝带与五线谱高音谱号 | Canto 原创手写矢量（MIT） |
| `public/assets/nocturne/guard-crest.svg` | Nocturne | 皇家包厢上舰横幅顶部对称翼盾徽章 | Canto 原创手写矢量（MIT） |
| `public/assets/morpho/ogee-arch-frame.svg` | Morpho | 欧式尖拱大教堂轮廓外框与星芒宝石钉 | Canto 原创手写矢量（MIT） |
| `public/assets/morpho/moon-pearl-garland.svg` | Morpho | 底部垂坠弦月星珠链 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/morpho/starlight-crescent.svg` | Morpho | SC 竖向星光棱柱卡左沿新月吊坠 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/velvet_lace/atelier-frame-stitch.svg` | Velvet Lace | 奶油丝带圆角外框 + 虚线暗缝与珍珠角钉 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/velvet_lace/lace-scallop-trim.svg` | Velvet Lace | 奶油扇贝蕾丝针眼花边底缘（SC 与总督丝绸邀请卡） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/velvet_lace/lace-doily-crest.svg` | Velvet Lace | 圆形蕾丝垫布旋转徽章底托（大航海） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/astral/astral-orbit-frame.svg` | Astral | 曜石切角双银星轨外框、双弯月括号与刻度准星 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/astral/astral-moon-phases.svg` | Astral | 底部五相月轨黄道轴 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/astral/astral-constellation-grid.svg` | Astral | 天文星图准星与星座坐标暗纹（SC 与盲盒） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/sakura/sakura-scroll-frame.svg` | Sakura | 朱漆鎏金画卷木轴与传统回纹角饰外框 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/sakura/sakura-moon-lattice.svg` | Sakura | 圆形月洞花窗八瓣窗棂旋转底托（大航海） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/sakura/sakura-gold-dust.svg` | Sakura | 祥云暗纹与洒金箔饰片（SC、总督御笺与盲盒） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/cyber/cyber-hud-chassis.svg` | Cyber | 45° 工业切角机甲视窗与侧轨刻度外框 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/cyber/cyber-hex-reticle.svg` | Cyber | 六角旋转战术瞄准准星（大航海） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/cyber/cyber-grid-overlay.svg` | Cyber | 全息矩阵网格与警戒斜纹角标（SC 与补给盲盒） | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/playbill/playbill-gold-frame.svg` | Playbill | 鎏金双线歌剧节目单外框与中轨棱钉 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/playbill/playbill-laurel-ring.svg` | Playbill | 鎏金月桂枝旋转大航海底托花环 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/pastel/pastel-cloud-frame.svg` | Pastel | 珍珠樱奶圆角糖珠外框与虚线糖霜缝边 | Canto 原创手写矢量（MIT） |
| `public/danmaku-assets/pastel/pastel-lace-scallop.svg` | Pastel | 奶霜草莓波浪蕾丝底缘（舞台、SC 与总督卡） | Canto 原创手写矢量（MIT） |

---

## 三、第三方开源代码与工程思想参考（全部为 MIT / ISC）

| 依赖 / 参考对象 | 协议 | 用途说明 |
|---|---|---|
| `react` / `react-dom` (v19) | MIT | 原型运行时与主题独立 Renderer |
| `vite` (v6) / `typescript` (v5.7) | MIT / Apache-2.0 | 独立原型开发服务器与构建工具 |
| `lucide-react` | ISC | 少量基础提示图标（礼物/闪星） |
| `pixi.js` (v8) | MIT | `Full` 画质档位下**按需动态加载**的 2D GPU 粒子层（启动 0 WebGL Context） |
| `xShadowMoon/Danmist` | MIT | 架构参考（未复制代码/美术）：8 向 `text-shadow` CJK 描边思路、透明圆心头像框替换槽概念、同心星环/撕口票根原语灵感 |
| `xfgryujk/blivechat` & `DoodleBears/blivechat` | MIT | 架构参考（未复制代码）：语义化 DOM 属性规范（`data-author-type`、`data-guard-level`、`data-medal-level`、`data-price-level`） |
| `vladiantio/chat-overlay` | MIT | 架构参考（未复制代码）：独立 Vite Demo 形态、`width: fit-content`、`:last-child` 聚焦环 |

- 未复制任何 OBH.Live / 小小弹幕付费皮肤、未授权设计师 PSD/素材或第三方字体；字体使用系统开源/本地无衬线与衬线栈。
