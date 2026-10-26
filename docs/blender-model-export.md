# 将模型部件导入 Blender

通用导出命令会按 CCT 查找骨架和部件网格、按 CMF 查找材质与 DDS 贴图，生成带蒙皮、UV、骨架和内嵌 PNG 贴图的 GLB。原始游戏文件不会修改。需要 Node.js 和 ImageMagick 的 `magick` 命令。

在项目根目录运行，例如导出狐狸的身体：

```sh
node scripts/export-model-glb.mjs --model gw_cwhuli_901 --cct gw_cwhuli_901 --parts m_st_001
```

`--model` 是 `assets/cha/special/` 下的模型目录名；`--cct` 是该目录 `config/` 中的 CCT 文件名（不含 `.cct`，省略时与 `--model` 相同）；`--parts` 是 CCT 中部件 `Name`，多个用英文逗号分隔。模型目录名与 CCT 名不同时，两个参数都要填写，例如网页 URL 中的 `model`、`cct`。可用 `--output /目标目录` 指定输出目录。

多部件示例：

```sh
node scripts/export-model-glb.mjs --model zj_waiguoren_035 --parts M_hd001_hd_001,m_mz001_mz_001,M_st001_st_001
```

默认输出在 `generated/editable-parts/<model>/`。在 Blender 中使用「文件 → 导入 → glTF 2.0」选择生成的 `.glb`。导出的部件共用原骨架，可以在 Blender 中编辑造型和制作动画。若要让修改后的部件在网页中可选，还需要单独接入网页的自定义 GLB 资源；仅导出并不会自动发布。

要同时导入一段原游戏 PAF 动画，增加 `--animation`，例如：

```sh
node scripts/export-model-glb.mjs --model gw_cwhuli_901 --parts m_st_001 --animation jn01
```

输出的 GLB 会包含名为 `jn01` 的动作。若某动作没有同名 PAF、只有 `_ca`、`_hd`、`_tk` 分段 PAF，命令会将互不重复的骨骼轨道合并为一个动作。先把 Blender 场景帧率设为 PAF 的帧率，再导入 GLB，关键帧才能落在整数帧上；狐狸 `jn01` 为 30 FPS、第 0～40 帧。此命令不导出 CCT 中的特效和挂点。

## 将 Blender 自制动作放进查看器

`zj_shusheng_007` 的贴地爬行动作已经导出到 `public/custom-animations/zj_shusheng_007/crawl_30f.glb`，并在 `src/main.ts` 的 `customAnimationsByModel` 中登记为 `crawl30`。查看器仍使用原始 PSF 骨架和原始模型部件，只读取这个 GLB 的动画轨道。

继续修改这个动作后，在 Blender 中打开项目根目录的 `crawl_30f.blend`，确认骨架 `zj_shusheng_007` 的活动动作为 `Crawl_30f_InPlace`。导出 glTF 2.0 时选择 GLB、仅选中的骨架、动画模式 Active Actions、强制采样，**不要限制为场景帧范围**：场景播放 0–29 帧，第 30 帧是与第 0 帧相同的闭环键。覆盖上述 GLB 后刷新查看器即可。若添加别的动作，需要在 `customAnimationsByModel` 中登记新文件和动作名。

直接预览链接：`http://localhost:5173/?model=zj_shusheng_007&animation=crawl30`。

## 将 Blender/FBX 动画写回 PAF

先在 Blender 中把控制骨骼和约束的最终效果烘焙到原游戏骨骼，并导出只含原骨骼动画的 GLB。GLB 的骨骼名称、父子层级、静止局部位置和旋转必须与原 PSF 一致；缩放动画不受 PAF 支持。转换器会在写入前逐项检查这些条件。

本项目的 `zj_jiaoxiao_032` 测试 FBX 可先运行 `scripts/blender/export-test-animation.py` 导出中间 GLB，然后写入 PAF：

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/blender/export-test-animation.py
node scripts/write-paf-from-glb.mjs \
  --psf assets/cha/special/zj_jiaoxiao_032/skeleton/zj_jiaoxiao_032.psf \
  --glb public/custom-animations/zj_jiaoxiao_032/test_animation.glb \
  --output public/custom-animations/zj_jiaoxiao_032/fbx_test.paf \
  --fps 30
```

写入器生成 PAF v101，把 GLB 动画按指定帧率采样，骨骼编号取自 PSF。若要在查看器中预览生成的 PAF，需要先将它登记到 `customAnimationsByModel`；网页使用原 PSF 和 PMF 直接播放 PAF。原游戏兼容性仍需在游戏内测试。
