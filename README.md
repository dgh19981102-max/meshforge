# ⚡ MeshForge v3 — 面向 AI 与独立游戏制作人的零依赖程序化 3D 资产生成器

> **~226 KB 源码 · 0 个运行时 npm 依赖（需 Node.js 20+）· 单资产编译+导出 35~330 ms · 输出通过 Khronos 官方校验的 glTF 2.0，并附 Godot 4 / Unity 引擎包**
>
> 🌐 **在线 3D 交互试玩台（GitHub Pages，零安装）**：👉 **[https://dgh19981102-max.github.io/meshforge/](https://dgh19981102-max.github.io/meshforge/)**

---

## 📸 零 GPU 四视图画廊（CPU 软光栅，开启背面剔除，与引擎渲染规则一致）

| 🪖 流线科幻头盔 (`Loop 细分曲面 + 3D 样条软管`) | 🐉 盘绕魔龙奥术法杖 (`3D 样条双龙角 + 双环动画`) |
| :---: | :---: |
| ![cyber_helmet](docs/assets/cyber_helmet_hd_quadview.png) | ![dragon_staff](docs/assets/arcane_dragon_staff_quadview.png) |
| **🏰 地牢城门套件 (`4 次 CSG 挖洞 + 3 盒可穿行碰撞`)** | **🛡️ 卡通描边勇者骑士 (`4 个动画片段 + 反面描边壳`)** |
| ![dungeon_gate](docs/assets/dungeon_gatehouse_quadview.png) | ![indie_knight](docs/assets/indie_knight_hero_quadview.png) |

工业 CAD 建模工具做不了游戏资产。游戏资产需要的是**流线细分曲面、布尔挖洞门窗、卡通描边、程序化 PBR 贴图、曲率磨损与缝隙暗部、多级 LOD、可穿行复合碰撞体、按材质静态合批、层级关键帧动画，以及拖进引擎就能用的工程文件**。

**MeshForge** 用面向大模型的声明式管道语言 **`GamePipe`** 描述资产，一条命令或一次 MCP 调用即可在**几十到几百毫秒**内产出完整的游戏资产包。语言采用**严格模式**：任何写错、含糊或超出资源上限的写法都会报错，并给出修正建议，不会静默产出坏模型，Agent 可以据此自我修正。

---

## 🔥 能力一览（本机实测）

| 维度 | ⚡ MeshForge v3（实测） | Headless Blender 传统方案 |
| :--- | :---: | :---: |
| **体积** | ~226 KB 源码（需 Node.js 运行时） | ~1 GB 安装包 |
| **运行内存 (RSS)** | 单资产构建 78~101 MB；7 资产批量 bench 结束时 ~165 MB | 数百 MB 起（视场景与插件） |
| **单资产耗时** | 冷启动 190~330 ms；批量预热后 35~260 ms（编译+GLB） | 秒级（含进程启动） |
| **曲面与样条** | ✅ Loop 细分 + 3D 样条变截面 `sweep` + 圆角盒 `rbox` | ✅ 完整支持 |
| **CSG 布尔** | ✅ 任意嵌套 `cut/union/intersect`，输出时焊接顶点并修复 T 型接缝（水密流形） | ✅ 支持（Exact 求解器） |
| **材质与暗部** | ✅ CPU 程序化 PBR 贴图（BaseColor sRGB / MetallicRoughness / OpenGL 法线）+ 启发式曲率/高度暗部顶点色 `COLOR_0` | ✅ 支持 |
| **卡通描边** | ✅ `cel_anime` 一键反面描边壳（`KHR_materials_unlit`）；其余风格目前只影响 Studio 预览 | ❌ 需手动配节点 |
| **DrawCall 合批** | ✅ 按材质静态合批（示例中网格数降低 53%~62%） | ❌ 需手工合并 |
| **引擎封装** | ✅ 多级 LOD（体素聚类，独立 GLB）+ 复合 BoxCollider（脚本声明）+ `SOCKET_*` 挂点（跟随骨骼动画）+ 多片段刚体层级动画 | ❌ 需写 `bpy` 胶水代码 |
| **引擎直通导出** | ✅ `.glb` + **Godot 4 `.tscn`**（物理体 + 动画循环脚本）+ **Unity Editor `.cs`**（需 glTFast 或 UnityGLTF） | 仅通用格式 |
| **AI Agent 闭环** | ✅ 原生 MCP Server（worker 隔离、超时/取消、写入路径白名单）+ 零 GPU 四视图 + 性能体检 | ⚠️ 需外挂桥接 |

---

## 🎮 7 套内置示例资产实测（`npm run bench`）

| 资产 | 体检评级 | LOD0 → LOD1 → LOD2 | DrawCall 合批 | 特性 | 编译+GLB |
| :--- | :---: | :---: | :---: | :--- | :---: |
| 🪖 **流线科幻头盔** (`cyber_helmet_hd`) | **S (100)** | `6912 → 3228 → 1501` | **15 → 7 (-53%)** | Loop 细分曲面 + 3D 样条软管 + 曲率暗部 | 259 ms |
| 🐉 **盘绕魔龙奥术法杖** (`arcane_dragon_staff`) | **A (82)** | `4824 → 1933 → 1126` | 11 | 3D 样条双龙角 + 缠绕藤蔓 + 悬浮水晶双环动画 | 228 ms |
| 🏰 **地牢城门套件** (`dungeon_gatehouse`) | **S (100)** | `2156 → 958 → 603` | **13 → 5 (-62%)** | 4 次连续 CSG 挖拱门/箭窗 + 3 盒可穿行碰撞体 | 150 ms |
| 🛡️ **卡通描边勇者骑士** (`indie_knight_hero`) | C (62) | `2240 → 964 → 736` | 27（含描边壳导出 52 个网格 / 4288 面） | 反面描边壳 + 4 个动画片段 (`idle/walk/attack/guard`) | 109 ms |
| 🔫 **赛博脉冲步枪** (`cyber_pulse_rifle`) | **A (90)** | `3028 → 1064 → 529` | **20 → 8 (-60%)** | 硬表面轮廓拉伸 + 车削枪管 + 4 个战斗挂点 | 86 ms |
| 🤖 **科幻机甲哨兵** (`mech_sentinel_drone`) | B (72) | `3282 → 1319 → 929` | 19 | 5 节点刚体层级 + 悬浮/炮臂俯仰/光环自转 | 54 ms |
| ⚔️ **符文重剑** (`runic_greatsword`) | B (72) | `2816 → 1326 → 750` | 11 | 双刃倒角 + 大马士革钢 PBR + 刀光拖尾挂点 | 34 ms |

> 体检按**真实导出口径**计分（描边壳同样计入 DrawCall 和面数）。骑士按移动端预算（≤4 DrawCall、≤2500 面）评级，所以只有 C。

---

## 🚀 10 秒上手（一行命令免 clone，零安装依赖）

前置环境：**Node.js 20+**。运行引擎不需要 `npm install`，也不需要显卡驱动或 Blender。

### 方式 A：免 clone，直接 `npx` 跑（推荐尝鲜）

```powershell
# 启动本地 WebGL2 预览与热编辑工作台（浏览器打开 http://127.0.0.1:7860）
npx -y github:dgh19981102-max/meshforge studio

# 直接构建本地脚本，默认输出到当前目录的 ./output/
npx -y github:dgh19981102-max/meshforge build my_asset.gf --all-lods
```

### 方式 B：克隆仓库（开发 / 跑测试 / 官方 glTF 校验）

```powershell
git clone https://github.com/dgh19981102-max/meshforge.git
cd meshforge

# 1. 启动本地 WebGL2 预览与热编辑工作台（仅监听 127.0.0.1）
node bin/meshforge.mjs studio

# 2. 批量构建 7 套示例，导出 .glb / Godot .tscn / Unity .cs / 四视图 .png 并打印基准报告
node bin/meshforge.mjs bench

# 3. 单独构建指定 GamePipe 脚本
node bin/meshforge.mjs build examples/cyber_helmet_hd.gf --all-lods

# 4. 质量保障：回归测试（零依赖）+ Khronos 官方 glTF 校验（需先 npm install 安装开发依赖）
npm test
npm install; npm run validate
```

**引擎侧须知**
- **Unity**：Unity 本身不能导入 `.glb`，需先安装 [glTFast](https://docs.unity3d.com/Packages/com.unity.cloud.gltfast@latest)（或 UnityGLTF）。把 `.glb` 放进 `Assets/`、`.cs` 放进 `Assets/Editor/`，再点菜单 `MeshForge/一键组装 Prefab`。碰撞体坐标已按 glTF→Unity 的 X 轴翻转处理。
- **Godot 4**：把 `.glb` 和 `.tscn` 放在项目根目录即可打开。物理体类型由 `asset(..., body="static|rigid|area|character|none")` 决定，带动画的资产会附带一段让动画循环播放的内置脚本。
- **挂点**：`socket(..., parent="骨骼名")` 的坐标是相对该骨骼的局部坐标，导出后挂在对应骨骼下，会跟随动画移动。

---

## 🤖 接入大模型 MCP 与 Agent Skill（Claude Code / Cursor / Antigravity）

**方式 A：免 clone 一行配置 MCP**（输出自动落在你的游戏项目目录中）：

```json
{
  "mcpServers": {
    "meshforge": {
      "command": "npx",
      "args": ["-y", "github:dgh19981102-max/meshforge", "mcp"],
      "env": { "MESHFORGE_OUTPUT_ROOTS": "<允许写入的游戏项目目录>" }
    }
  }
}
```

**方式 B：指向本地克隆目录**：

```json
{
  "mcpServers": {
    "meshforge": {
      "command": "node",
      "args": ["<MeshForge 所在目录>/bin/meshforge.mjs", "mcp"],
      "env": { "MESHFORGE_OUTPUT_ROOTS": "<允许写入的输出目录>" }
    }
  }
}
```

- **附带 Agent Skill**：仓库内置 [skills/meshforge/SKILL.md](skills/meshforge/SKILL.md)（含米制尺度表、大中小三层剪影构图规范、60/30/10 配色法、复合碰撞体与挂点坐标规则、四视图自查闭环），复制到你的 Agent `skills/` 目录即可显著提升模型首次出图质量。
- 工具：`forge_presets`（材质、风格、物理体类型、语法速查、资源上限）与 `forge_build`（编译 → 四视图 → 体检 → 导出引擎包）。
- 安全边界：构建在 worker 线程中执行，默认超时 30 s（`MESHFORGE_TIMEOUT_MS`）、内存上限 1 GB（`MESHFORGE_WORKER_MEM_MB`），支持 `notifications/cancelled`。只允许写入 `MESHFORGE_OUTPUT_ROOTS` 指定的目录，未配置时为 `<项目>/output`。
- 资源上限：单部件 20 万面、单资产 60 万面、段数 ≤ 256、阵列 ≤ 512、细分 ≤ 3 级，超限会在编译期直接报错。

---

## 🧭 诚实声明：边界在哪里？

**适合**：独立游戏中 100 ~ 50,000 面量级的程序化资产，比如硬表面武器道具、模块化关卡件、科幻装备、风格化低模角色与道具动画。导出的标准 `.glb` 可以随时拖进 Blender 继续精修。

**目前做不到或做得比较粗糙**：
- **没有蒙皮**：“骨骼”是刚体节点层级，动画是按节点做的正弦/自转关键帧。状态机要在引擎里自己搭（Animator / AnimationTree）。
- **UV 是盒式投影**：每个部件单独铺满 0~1，有拉伸和镜像重叠，**不适合烘焙贴图或用作 Lightmap UV**。
- **LOD 是体素聚类减面**：会跨 UV 接缝和硬边合并，远景够用，近景切换可能看得出来。
- **暗部是启发式算法**（局部凹凸 + 高度渐变），不是真正的遮挡计算；磨损提亮在导出时会被钳到 1.0。
- 没有 UE 专用导出（UE 可以按通用 glTF 导入）。
- 做不了千万面数字雕刻、离线光追、流体/布料仿真、面部 BlendShape。

---

## 📜 开源协议

MIT License — 欢迎独立游戏制作人和 AI 开发者免费商用与二次开发。
