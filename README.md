# 寻仙游乐园

基于本地《寻仙》资源的模型、动作、物品与场景查看工具，包含角色 Playground 和自定义场景编辑器。浏览器按需读取 `assets/` 中的原始资源；模型导出和场景保存不会修改原游戏文件。

## 启动

需要 Node.js、npm，以及放在项目根目录 `assets/` 下的本地游戏资源。

### 本地资源目录

`assets/` 已被 Git 忽略，需要自行放入本机资源；目录名和层级必须保持原样。按功能准备以下内容：

| 路径 | 用途 |
| --- | --- |
| `assets/cha/special/`、`assets/cha/share/` | 角色与怪物的配置、网格、骨架、动作和贴图；模型目录与模型 Playground 的核心资源 |
| `assets/obj/special/`、`assets/obj/share/`、`assets/obj/grass/` 等 | 物品、建筑、植被及其共享引用；物品列表、场景物件和地图编辑器需要 |
| `assets/scn/<场景ID>/` | 场景地块、地形、预混合地表贴图、物件布置、天空和水面配置；场景预览与以原场景新建时需要 |
| `assets/terr/` | 地表 DDS 贴图；地形材质及编辑器地面纹理列表需要。索引脚本读取的是 `terr/`，不是 `terr 2/` |
| `assets/sky/`、`assets/obj/sky/` | 场景 `sky.xml` 引用的天空配置、天空盒网格与贴图 |
| `assets/water/` | 场景水面材质及贴图引用 |
| `assets/gfx/` | 模型挂点粒子及部分技能特效的 GFX/MGX 资源 |
| `assets/system/` | 原资源引用的通用系统贴图；相关材质需要时一并保留 |
| `assets/mb_data/` | NPC 索引所需的 `cha_list.txt`、`cha_pic.txt` 等角色表 |
| `assets/3rdparty_glb/` | 自定义场景引用第三方 GLB 时需要；纯游戏资源预览不依赖它 |

只看模型时，先准备 `cha/special` 和 `cha/share`；场景及地图编辑功能还需要 `scn`、`obj`、`terr`，并按场景实际引用补齐 `sky`、`water`、`gfx` 等目录。NPC 索引还会尝试读取相邻 `../xunxian-dpk-test/server_dpk/mb_server_unpacked/server/` 下的刷新表；缺少该目录时，脚本只使用本项目 `assets/mb_data/nhx_xsc.txt` 作为小桑村回退数据。

资源示例：`assets/cha/special/gw_cwniuwa_905/`、`assets/scn/fb_xiaosangcun/`。请保留解包后的原始相对路径，不要把各目录中的文件直接平铺到 `assets/` 根目录。

首次使用或资源发生变化后，生成索引并启动：

```bash
npm install
npm run catalog
node scripts/build-scene-catalog.mjs
node scripts/build-object-catalog.mjs
node scripts/build-ground-texture-catalog.mjs
node scripts/build-npc-catalog.mjs
npm run dev
```

打开 <http://localhost:5173/>。`npm run dev` 不会自动重建索引。`npm run build` 会运行上述索引脚本、类型检查并构建前端；`npm run preview` 可预览构建结果。`assets/` 不会打包进 `dist/`，资源预览仍需本地资源目录和项目服务器。

## 主要入口

| 入口 | 功能 |
| --- | --- |
| `/` | 搜索模型、选择配置与部件、预览动作和特效，进入角色 Playground |
| `/?model=gw_cwniuwa_905` | 直接打开指定模型 |
| `/?scene=fb_xiaosangcun` | 预览原游戏场景，选择角色并进入场景游览 |
| `/?object=<物品ID>` | 预览物品；可从首页物品列表选择 |
| `/map-editor.html` | 新建自定义场景；也可从场景列表进入，或以原场景为基础新建 |

首页的场景列表可打开已保存的自定义场景；场景侧栏可编辑或删除它们。编辑器可选资源并摆放物件、调整位置与外观、设置场景参数，然后保存到 `docs/custom-scenes.json`。资源名称和分类备注保存在 `docs/resource-labels.json`。这两个文件可随仓库备份；原场景资源仍由本地 `assets/` 提供。

## 模型与动作

- 搜索模型目录并筛选可尝试载入的模型。解析 CCT/CMF、PMF、PSF、PAF 和 DDS，支持共享资源引用、多部件装配、骨架与网格检视。
- 动作可播放、暂停、调速和拖动时间轴；玩家角色的 `_ca`、`_hd`、`_tk` 分段动作会合并预览。
- “模型选择”可在原模型、内置低模和已上传的 GLB 版本间切换；可下载原模型 GLB、上传或删除自定义 GLB。
- 选好部件和动作后，动画进度条右侧的下载按钮可生成 Blender `.blend` 工程，包含骨架、贴图和所选动作。此功能需要本机安装 Blender 与 ImageMagick 的 `magick` 命令；自定义模型版本不支持该导出。命令行 GLB 导出、动画转换及自定义头部流程见 [Blender 导出说明](docs/blender-model-export.md) 和 [自定义头部流程](docs/custom-head-workflow.md)。
- CCT 挂点粒子可按项勾选预览，当前支持 Billboard、Leaf、VMM 网格及基础动画；不支持的 GFX/MGX 图层会在界面中提示。

直接打开模型时可使用以下参数：

```text
http://localhost:5173/?model=gw_cwniuwa_905&cct=gw_cwniuwaa_905&parts=m_mz_001,m_st_001&animation=gj01
```

`model` 是 `assets/cha/special/` 下的目录 ID；`cct` 是该目录的配置文件名，可省略 `.cct`。`parts` 是逗号分隔的部件名，也可重复使用 `part`。`animation` 接受动作代码；逗号分隔或重复参数可顺序播放多个动作。`customize=00` 选择原模型，`01`、`02` 等选择界面中相应编号的已上传版本。

## Playground 与场景

模型名称上方的按钮可进入角色 Playground。使用 WASD 或方向键移动、Shift 跑步、Space 跳跃、F 切换飞行，飞行时用 Q/E 升降；鼠标控制视角，滚轮缩放。H 显示帮助，M 展开地图选择，P 显示坐标，`/` 打开命令输入，Esc 退出。部分操作需要模型具备相应动作，详见 [Playground 键位](docs/playground-controls.md)。

场景预览按需加载地形、地表贴图、植被、建筑和装饰物件，并提供角色游览。`?scene=fb_xiaosangcun&npc=nhx_xsc_luocunzhang,nhx_xsc_wangfugui` 可指定 NPC 别名进行试载；也可重复使用 `npc` 参数。NPC 索引来自本地角色表、刷新表和场景标记；没有可靠模型映射的 NPC 不会猜测外形。

## 已知限制

- 少量模型文件使用未识别的 PMF/PSF/PAF 变体，载入失败时会显示错误。
- 粒子和技能特效仅实现部分格式与图层；复杂效果可能缺失或与游戏内表现不同。
- 场景预览依赖本地资源的完整性；缺失地块或引用会导致部分地形、物件或 NPC 不显示。NPC 目前不播放动画，也不装配角色表中的装备部件。
- 当前不处理动作事件标记及完整的游戏逻辑。自定义场景以本项目 JSON 格式保存，不导出游戏原生地图格式。

这是本地研究工具。请勿将游戏资产随站点公开部署。
