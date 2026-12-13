# ⚡ MeshForge v3 — 专为 AI 与独立游戏制作人打造的超轻量 3D 游戏资产引擎

> **174 KB 核心源码 · 0 外部依赖 · 常驻运存仅 ~45 MB（比 Blender 省 20 倍）· 毫秒级直出 Unity / Godot / UE 就绪资产**
>
> 🌐 **在线 3D 交互试玩台（GitHub Pages，零安装）**：👉 **[https://dgh19981102-max.github.io/meshforge/](https://dgh19981102-max.github.io/meshforge/)**

---

## 📸 实机零 GPU 四视图画廊（全部由纯代码 100~388ms 直出）

| 🪖 次世代流线科幻头盔 (`S级 · 细分曲面 + 3D软管`) | 🐉 盘绕魔龙奥术法杖 (`3D样条双龙角 + 双环动画`) |
| :---: | :---: |
| ![cyber_helmet](docs/assets/cyber_helmet_hd_quadview.png) | ![dragon_staff](docs/assets/arcane_dragon_staff_quadview.png) |
| **🏰 地牢城门套件 (`S级 · 4次CSG挖洞 + 3盒可穿行碰撞`)** | **🛡️ 卡通描边勇者骑士 (`4套状态机动作 + 二次元黑边`)** |
| ![dungeon_gate](docs/assets/dungeon_gatehouse_quadview.png) | ![indie_knight](docs/assets/indie_knight_hero_quadview.png) |

当 `Sculta` 用 2 MB 把工业 CAD 建模塞进大模型时，独立游戏开发者发现了一个残酷现实：**工业零件做不了游戏。**  
游戏资产要的不是机械法兰，而是**流线细分曲面、真布尔挖洞门窗、画风统一的卡通描边、程序化 PBR 贴图、几何曲率磨损与缝隙 AO、自动多级 LOD、可穿行复合碰撞体、按材质静态合批降 DrawCall、骨骼动画状态机，以及拖进 Unity/Godot 就能直接跑的工程文件**。

**MeshForge** 就是为此而生：彻底甩掉 1 GB+ 桌面 DCC 软件的包袱，用面向大模型的声明式管道语言 **`GamePipe`**，一条命令或一次 MCP 调用，**100~380 毫秒**全自动产出完整游戏资产。

---

## 🔥 为什么选 MeshForge？（实测数据对比）

| 维度 | ⚡ MeshForge v3（实测） | Headless Blender 传统方案 | Sculta（纯工业 CAD） |
| :--- | :---: | :---: | :---: |
| **核心引擎体积** | **174 KB**（零外部依赖） | ~950 MB | ~1.8 MB |
| **常驻/预览运存 (RSS)** | **45 MB**（构建峰值 64~116 MB） | 950 MB ~ 1.5 GB+ | ~14 MB |
| **单资产全管线耗时** | **50 ~ 388 ms** | 3 ~ 10 秒 | ~30 ms |
| **精细曲面 & 样条扫掠** | ✅ Loop 细分曲面 + 3D 样条 `sweep` + 多段圆角 `rbox` | ✅ 完整支持 | ❌ 偏工程体 |
| **真 3D 布尔挖洞 (CSG)** | ✅ 任意嵌套 `cut/union/intersect` | ✅ 支持（易非流形） | ✅ 支持 |
| **游戏级材质与 AO** | ✅ 无 GPU 4 通道 PBR 贴图 + **几何曲率磨损/缝隙 AO (`COLOR_0`)** | ✅ 支持 | ❌ 仅纯色 |
| **画风统一 & 卡通描边** | ✅ 4 套美术主题 + **一键反面黑色外扩描边** | ❌ 需手动配节点 | ❌ 不支持 |
| **DrawCall 自动合批** | ✅ 按材质静态合批（**实测直降 53%~62% DrawCall**） | ❌ 需手工合并 | ❌ 不支持 |
| **引擎专属封装** | ✅ **多级 LOD + 精准复合可穿行碰撞体 + `SOCKET_*` 挂点 + 多状态机动画** | ❌ 需写大量 `bpy` 胶水代码 | ❌ 不支持 |
| **引擎直通导出** | ✅ `.glb` + **Godot 4 `.tscn`** + **Unity Editor `.cs` Prefab 组装器** | ❌ 仅通用格式 | ❌ 仅通用格式 |
| **AI Agent 闭环** | ✅ 原生 MCP Server + **零 GPU 四视图 PNG** + 红绿灯性能体检仪 | ⚠️ 需外挂重型桥接 | ✅ 原生 MCP |

---

## 🎮 7 套内置实战游戏资产实测（全量基准）

| 资产 | 独游体检评级 | LOD0 → LOD1 → LOD2 | DrawCall 合批 | 特性亮点 | 编译+GLB 耗时 |
| :--- | :---: | :---: | :---: | :--- | :---: |
| 🪖 **次世代科幻头盔** (`cyber_helmet_hd`) | **S (100)** | `6912 → 3228 → 1501` | **15 → 7 (-53%)** | Loop 细分流线曲面 + 3D 样条弯曲呼吸软管 + 曲率 AO | 388 ms |
| 🐉 **盘绕魔龙奥术法杖** (`arcane_dragon_staff`) | **A (82)** | `4824 → 1933 → 1126` | 11 | 3D 样条盘绕双龙角 + 缠绕藤蔓 + 悬浮水晶双环动画 | 328 ms |
| 🏰 **地牢城门套件** (`dungeon_gatehouse`) | **S (100)** | `1901 → 890 → 538` | **13 → 5 (-62%)** | 4 次连续真 CSG 挖拱门/箭窗 + **3 盒可穿行碰撞体** | 118 ms |
| 🛡️ **卡通描边勇者骑士** (`indie_knight_hero`) | **A (82)** | `2240 → 964 → 736` | 27（全骨骼） | 反面二次元黑边 + **4 套状态机动作 (`idle/walk/attack/guard`)** | 141 ms |
| 🔫 **赛博脉冲步枪** (`cyber_pulse_rifle`) | **A (90)** | `3028 → 1064 → 529` | **20 → 8 (-60%)** | 硬表面轮廓拉伸 + 旋转枪管 + 4 个战斗挂点 | 120 ms |
| 🤖 **科幻机甲哨兵** (`mech_sentinel_drone`) | B (72) | `3282 → 1319 → 929` | 19 | 5 骨骼层级 + 悬浮呼吸/炮臂俯仰/光环自转 | 69 ms |
| ⚔️ **符文重剑** (`runic_greatsword`) | B (72) | `2816 → 1326 → 750` | 11 | 双刃倒角 + 大马士革钢 PBR + 刀光拖尾挂点 | 51 ms |

---

## 🚀 10 秒极速上手（零安装依赖）

前置环境仅需 **Node.js 20+**（无需 `npm install`，无需显卡驱动，无需 Blender）：

```powershell
# 1. 启动零外网依赖 WebGL2 实时 PBR / 卡通描边预览与热编辑工作台
node bin/meshforge.mjs studio
# 浏览器打开 http://127.0.0.1:7860

# 2. 批量构建 7 套游戏资产，导出 .glb / Godot .tscn / Unity .cs / 四视图 .png 并打印基准报告
node bin/meshforge.mjs bench

# 3. 单独构建指定 GamePipe 脚本
node bin/meshforge.mjs build examples/cyber_helmet_hd.gf --all-lods
```

---

## 🤖 接入大模型 MCP（Claude Code / Cursor / Antigravity）

将以下配置加入任意支持 MCP 的 AI 客户端，即可让大模型全自动完成 **“写脚本 → 看零 GPU 四视图质检 → 自动体检修 DrawCall → 导出 Unity/Godot 工程包”** 闭环：

```json
{
  "mcpServers": {
    "meshforge": {
      "command": "node",
      "args": ["D:/Downloads/MeshForge/bin/meshforge.mjs", "mcp"]
    }
  }
}
```

---

## 🧭 诚实声明：边界在哪里？

MeshForge **不是**用来取代 Blender 做影视动画或 ZBrush 千万面写实人脸雕刻的：
- **做不了**：千万面有机数字雕刻、4K 离线光追大片、流体/真布料物理仿真、52 个面部表情 BlendShape。
- **专精并吊打**：独立游戏 80% 日常所需的 **100 ~ 50,000 面级精细资产全管线**（硬表面武器道具、模块化关卡、精细流线装备、风格化/二次元描边低模角色与状态机动画），且导出的标准 `.glb` 可随时拖入 Blender 接力精修。

---

## 📜 开源协议

MIT License — 欢迎所有独立游戏制作人、AI 开发者免费商用与二开！
