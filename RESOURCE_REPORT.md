# 牛蛙资源检查报告

生成时间：2026-10-02T14:02:08.479Z

## 文件清点

- `.cct`：2
- `.cmf`：1
- `.dds`：10
- `.paf`：26
- `.pmf`：6
- `.psf`：1

## XML 条目

- Model：23
- Animation：59
- HingePoint：23
- Particle：11
- Material：9

## PMF 结构验证

| 文件 | 顶点 | 三角形 | 字节 | 结构 |
| --- | ---: | ---: | ---: | --- |
| mesh/hd_905.pmf | 324 | 528 | 20064 | 通过 |
| mesh/mz_003.pmf | 780 | 1212 | 47880 | 通过 |
| mesh/mz_905.pmf | 45 | 85 | 2898 | 通过 |
| mesh/sc_006.pmf | 58 | 54 | 3388 | 通过 |
| mesh/st_905.pmf | 428 | 650 | 26204 | 通过 |
| mesh/xz_905.pmf | 580 | 744 | 34672 | 通过 |

验证公式：`48 字节头 + 顶点数 × 52 + 三角形数 × 6`。顶点区已识别为坐标、3 个显式权重、4 个 16 位骨骼索引、法线、UV；三角形为 3 个 16 位索引。

PMF UV 均处于 0–1 范围。Three.js 的压缩 DDS 纹理保持 `flipY = false`，因此直接使用 PMF 的 UV；额外执行 `V = 1 - V` 会造成图集纵向错位。

## PSF / PAF 动作验证

- PSF：111 根骨骼，父子层级与局部绑定变换已完整解析。
- PAF：26/26 个文件通过完整边界验证；版本 101，30 FPS。
- 动作时长范围：0.50–4.67 秒；最长 141 帧。

## 引用解析汇总

- 本地存在：91
- 仅大小写不同：4
- 外部 GFX 缺失：11

### 非完全匹配引用

| 来源 | 引用 | 状态 |
| --- | --- | --- |
| config/gw_cwniuwa_905.cct | `animation/gj03.PAF` | 仅大小写不同 → animation/gj03.paf |
| config/gw_cwniuwa_905.cct | `animation/sf02.PAF` | 仅大小写不同 → animation/sf02.paf |
| config/gw_cwniuwa_905.cct | `gfx/gfx/js_yguangmang_001.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `animation/gj03.PAF` | 仅大小写不同 → animation/gj03.paf |
| config/gw_cwniuwaa_905.cct | `animation/sf02.PAF` | 仅大小写不同 → animation/sf02.paf |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/cj_ydengguang_014.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/cj_ydengguang_014.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/cj_ydengguang_014.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/cj_ydengguang_014.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/js_nhuo_004.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/js_nhuo_004.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/js_nhuo_004.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/js_nhuo_004.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/js_nhuo_004.gfx` | 外部 GFX 缺失 |
| config/gw_cwniuwaa_905.cct | `gfx/gfx/js_nguiqi_001.gfx` | 外部 GFX 缺失 |

## 当前边界

- PMF 静态几何、CMF 材质、DDS 贴图、PSF 骨骼和 PAF 动作已接入浏览器预览。
- 外部 `gfx/gfx/*.gfx` 未随资源提供，粒子明确跳过，主体与骨骼动作仍可加载。
- 动作混合、根运动控制和动作事件标记尚未实现。
