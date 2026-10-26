# 寻仙通用模型查看器

面向本地寻仙资源库的浏览、装配和动作预览工具。索引脚本扫描 `assets/cha/special/` 下的模型目录；浏览器按需读取单个模型，不复制也不修改原始资源。

## 运行

```bash
npm install
npm run catalog
npm run dev
```

默认打开 `http://localhost:5173`。生产构建：

```bash
npm run build
npm run preview
```

在查看器中选好模型部件与动画后，点击动画进度条右侧的下载图标，浏览器会下载包含当前部件、原骨架、贴图和所选动作的 `.blend`。直接用 Blender 打开即可编辑，播放范围与原动作关键帧一致。原游戏资源不会被改动；导出需要本机安装 Blender 和 ImageMagick 的 `magick` 命令。当前自定义头部版本暂不支持此按钮，启用时按钮会停用。

也可以用 URL 直接打开指定模型配置和部件，例如：

```text
http://localhost:5173/?model=gw_cwniuwa_905&cct=gw_cwniuwaa_905&parts=m_mz_001,m_mz_001a,m_st_001,m_wqa_001,m_xz_001&animation=gj01
```

`model` 使用模型目录 ID；可选的 `cct` 使用该目录中的 CCT 文件名（带不带 `.cct` 均可）来选择配置。`parts` 接受逗号分隔的网格部件名称，也可以重复传入 `part`，例如 `?model=...&part=m_st_001&part=m_st_001a`。部件名不区分大小写；省略 `parts`/`part` 时使用所选配置的默认装配。可选的 `animation` 使用动作原始代码（如 `gj01`）；多个动作可用逗号分隔（如 `animation=gj01,pb01`）或重复传入，载入后会按顺序播放并循环。单个动作仍会持续循环；指定隐藏的重复动作时会自动显示该项。手动切换下拉框动作会退出多动作循环。CCT 中的粒子名称可以出现在参数里，但外部 GFX 粒子当前不渲染。

可选的 `customize` 选择模型版本：省略或写 `00` 使用原始模型，`01`、`02` 等按“模型选择”中显示的编号选择已上传的自定义模型。例如 `?model=zj_houzi_014&customize=02`。内置低模不占用上传模型编号。

`npm run catalog` 用于重建 `public/model-catalog.json`。为避免每次启动都扫描 83,000 多个文件，`npm run dev` 不会自动重建索引；新增或删除资源后再手动运行一次即可。当前资源库共编目 1,999 个目录，其中 1,902 个具备 CCT、PMF、CMF、PSF 和 DDS，1,901 个使用已知 PMF 格式，可在界面中尝试载入。少量模型仍可能因 PSF/PAF 变体或非标准尾部数据失败，错误会直接显示在检视栏。

临时场景试载入口：`http://localhost:5173/?scene=fb_xiaosangcun`。它在现有画布中读取 `assets/scn/fb_xiaosangcun/` 的 `unitlist.xml`、各地块 `height.short` 和 `preblend/*.dds`，并从 `sites2.xml`、`ornaments2.xml`、`citys2.xml` 装配真实的植被、建筑和装饰物件。静态物件通过 `.ort/.sit/.cty` 及其 CCT、PMF、DDS 引用载入；重复网格使用实例化渲染。当前 11 个登记地块中有 10 个带高度文件，`(8,3)` 缺少 `height.short`；部分仅含特效或尚未支持的引用不会显示。此入口仍是场景试载，不是完整的 Playground 地图：碰撞、水面、光照贴图和动态特效尚未接入。地表上出现的红白网格来自资源自身的预混合 DDS 图像，并非查看器的占位图。

NPC 测试入口：`?scene=fb_xiaosangcun&npc=nhx_xsc_luocunzhang,nhx_xsc_wangfugui`。也可以重复传入 `npc` 参数。构建时 `scripts/build-npc-catalog.mjs` 用 GB18030 读取 `assets/mb_data` 的角色表和相邻服务端解包目录中的 `area_refresh`、`still_refresh` 刷新表，按 `mark.xml` 的 NPC 别名生成各场景索引。指定 NPC 别名会在地图标记处显示对应角色的静态模型；没有模型映射或有歧义的标记不会猜测外形。当前不播放 NPC 动画，也不装配 `cha_pic` 部件串中的装备条目。

## 当前能力

- 按名称或类别前缀搜索模型，并过滤当前可载入项
- 解析 UTF-16 LE 的 CCT/CMF 配置和资源引用
- 支持 `assets/cha/share/` 下的共享材质、网格和贴图引用
- 支持 PMF 顶点格式 17、23、31、81、87、95
- 加载 DDS 贴图、单双面材质和 CCT 参考缩放
- 解析 PSF 骨骼与 PAF 动作，可播放、暂停、调速和拖动时间轴
- 模型名称上方可进入 Playground。主页与场景使用同一套键位：WASD 或方向键移动，地面默认走路、按住 Shift 跑步，Space 跳跃，F 切换飞行，飞行时 Q/E 升降、Shift 加速。缺少走路动作但有跑步动作的模型默认跑步。鼠标移动控制第三人称视角，滚轮缩放；H 展开帮助，Esc 退出。主页还可按 M 选择地图。完整说明见 [Playground 键位配置](docs/playground-controls.md)。
- 多部件模型可逐件启用或关闭；同槽位变体默认只装配第一件
- 大型玩家角色包默认装配基础身体槽位，并提供部件名称筛选
- 玩家角色 `_ca`、`_hd`、`_tk` 分段 PAF 会在播放时自动合并
- 旋转、缩放、平移、自动取景、线框、地网和骨架检视
- Vite 开发及预览服务器直接流式提供 `assets/`，构建不会打包 3.5 GB 资源库

## 已知边界

- 少量 PMF 文件带有尚未识别的尾部数据或非标准顶点布局，会在界面内明确报错
- 外部 GFX 粒子和特效暂不显示
- 当前不处理动作混合、根运动开关和动作事件标记

这是本地研究工具，不应连同游戏资产公开部署。
