# 自定义头部：第一版参考文件

目标角色：`zj_waiguoren_035`。参考文件同时包含 `M_hd001_hd_001`（头部）和 `m_mz001_mz_001`（默认头发），以及原始 90 根骨骼、蒙皮权重、UV 和共用贴图。

在项目根目录运行：

```sh
node scripts/export-head-reference.mjs
```

生成文件位于 `generated/editable-parts/zj_waiguoren_035/`：

- `zj_waiguoren_035_head_hair_reference.glb`：Blender 导入用参考模型，贴图已嵌入。
- `zj_zjhd_035_h.png`：从游戏 DDS 转出的独立贴图，方便绘制修改。

Blender 中使用「文件 → 导入 → glTF 2.0」打开 GLB。建议复制头部和头发网格后再修改，保留原网格作对照；不要改动骨骼名称、顺序或整体比例。如果只调整造型，尽量保留原 UV 和顶点组权重。若重拓扑或添加顶点，需重新处理权重；若改 UV，则要同步修改贴图。原贴图只有 128×128，想获得更精细的绘制效果可以制作更高分辨率的新图，但应保持相同的 UV 布局。

原游戏资源没有被覆盖。完成修改后保留 `.blend`，另导出 `.glb`；网页采用独立的自定义 GLB 部件，不需要改写 PMF/DDS。

## 深肤色短卷发变体

`scripts/blender/modify_zj_waiguoren_035.py` 是在原参考场景上执行的一次性 Blender 脚本。当前成品位于同一 `generated/editable-parts/zj_waiguoren_035/` 目录：

- `zj_waiguoren_035_before_edit.blend`：修改前备份。
- `zj_waiguoren_035_dark_skin_curls.blend`：可继续编辑的场景。
- `zj_waiguoren_035_dark_skin_curls.glb`：带蒙皮和内嵌贴图的交换文件。
- `zj_waiguoren_035_dark_skin_curls.png`：与原 UV 布局一致的新贴图。

变体保留原 90 根骨骼和头部权重；新头发以 `m_mz001_mz_001` 命名并整体绑定到 `Bip01 Head`。原来的 27 顶点长发部件被重命名为 `m_mz001_mz_001_original_hidden`、隐藏保留在 `.blend` 中，不会出现在导出的 GLB 里。骨架也仅在视口隐藏，方便看清模型；需要编辑骨骼时可从大纲视图取消隐藏。

后脑勺修复：`m_mz001_mz_001_back` 是从隐藏保留的原始 `mz_001` 发片复制、缩短后加上同材质卷发形成的后发层，填补头顶卷发以下的缺口。它与顶部卷发一起绑定到 `Bip01 Head`，网页把两层都当作同一款发型装配。修改前的 `.blend` 备份为 `zj_waiguoren_035_before_backhair_fix.blend`。重新从 Blender 导出时，须同时选中骨架、头部、顶部卷发和后发层；隐藏骨架若未选中，GLB 将失去蒙皮。

头部与头发保留在上述 GLB 中。网页另为手臂、躯干、腿脚和手部装配肤色贴图，使默认身体与新头部相匹配；原游戏 DDS 不会被覆盖。

## 历史发布流程

「深肤色 · 短卷发」快捷选项已从网页移除。以下命令只用于保留旧版素材的制作流程；运行后不会在当前页面增加此选项。

网页实际读取 `public/custom-parts/zj_waiguoren_035_dark_skin_curls.glb`。每次在 Blender 修改并重新导出 `generated/editable-parts/zj_waiguoren_035/zj_waiguoren_035_dark_skin_curls.glb` 与同名 PNG 后，在项目根目录运行：

```sh
node scripts/publish-custom-head.mjs
```

该脚本会将 PNG 重新嵌入发布用 GLB，避免 Blender 仍把旧的已打包贴图写进 GLB。刷新网页即可看到更新。

身体贴图由下面的命令从原 DDS 生成到 `public/custom-parts/`：

```sh
node scripts/publish-custom-skin.mjs
```

`zj_zjgb_035_h`（手臂）和 `zj_zjst_035_h`（躯干）整体保留原画明暗后调色。`zj_zjxz_035_h`（腿脚与裤子共用）通过颜色条件保留低蓝通道的黄褐色裤子，只改变裸露皮肤。`zj_zjhd_035_h`（手部与头部共用）直接沿用已绘制的新头部 PNG。这个第一版针对默认装配；如果更换到使用其他材质的服装或身体部件，还需单独制作对应贴图。
