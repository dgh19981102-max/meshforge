---
name: meshforge
description: >-
  Generate game-ready 3D assets (.glb, Godot 4 .tscn, Unity Editor .cs) using the
  MeshForge MCP server and GamePipe DSL. Use when the user asks to create 3D game
  props, weapons, modular architecture, stylized low-poly characters, or hard-surface
  equipment with LODs, colliders, sockets, and rigid hierarchical animations.
---

# MeshForge AI 3D 游戏资产建模指南

当用户需要为 Unity / Godot / 独立游戏生成 3D 模型资产时，遵循本工作流与建模规范，确保**一次出高质量剪影、零破面、通过 glTF 2.0 校验、可直接进引擎使用**。

---

## 1. 标准 Agent 闭环工作流

1. **查语法与材质**：首次建模前调用 `forge_presets`，确认最新可用材质名、风格名、物理体类型与资源上限（严禁凭记忆猜材质名）。
2. **编写 GamePipe 脚本并构建**：调用 `forge_build`（保持 `returnImage: true`），在一次调用内拿到编译结果、体检报告 `lint` 和零 GPU 四视图 PNG。
3. **视觉自查（必做）**：仔细查看返回的四视图 PNG（已开启背面剔除）：
   - **剪影检查**：轮廓是否清晰有辨识度？比例是否符合真实米制尺度？
   - **穿模与悬空检查**：所有连接件是否严丝合缝？是否有孤立浮空零件？
   - **挂点检查**：绿色十字标 `SOCKET_*` 是否准确落在枪口、剑尖、握把或门洞中心？
   - **体检评分检查**：看 `lint` 报告的扣分项（面数预算、DrawCall 是否可开启 `batch=true`、场景/角色是否开启 `ground=true`）。
4. **迭代精修并落盘导出**：修正问题后再次调用 `forge_build`，传入 `outGlbPath`（如 `"my_asset.glb"`）与 `exportEngineBundle: true`，同步产出 `.glb`、Godot 4 `.tscn` 与 Unity `.cs`。

---

## 2. 资产尺度与引擎规范（1 单位 = 1 米，Y 向上，+Z 朝前）

| 资产类别 | 推荐尺寸 | 必配 `asset(...)` 参数 |
| :--- | :--- | :--- |
| **模块化建筑/城墙/门洞** | 宽 `4.0m` × 高 `3.0~3.5m` × 厚 `0.5~0.8m`（门洞宽 ≥ `1.4m`、高 ≥ `2.1m`） | `ground=true, batch=true, body="static"` |
| **手持步枪 / 长剑 / 法杖** | 枪长 `0.85~1.2m`；巨剑长 `1.3~1.8m`；法杖长 `1.8~2.4m` | `batch=true`（无动画时）或 `body="none"` |
| **头盔 / 道具 / 宝箱** | 头盔高 `0.4~0.6m`；宝箱 `0.9×0.6×0.6m` | `ground=true, batch=true, body="static"` |
| **风格化低模角色 / 机甲** | 身高 `1.5~1.8m`（脚底严格贴合 `Y = 0`） | `ground=true, body="character"`（卡通描边用 `style="cel_anime"`） |

---

## 3. 让模型告别“积木感”的 5 条构图秘籍

1. **大 → 中 → 小三层结构**：
   - **大形（主剪影）**：优先用 `extrude`（异形侧面轮廓+倒角）、`rbox` + `smooth_subdiv(1)`（流线曲面）或 `lathe`（旋转成型），不要只堆无倒角纯 `box`。
   - **中形（结构特征）**：用 `cut(...)` 布尔挖出门洞/箭窗/凹槽，用 `sweep(...)` 扫掠弯曲软管、龙角、护爪、藤蔓或线缆。
   - **小形（视觉锚点）**：用 `array` / `radial` 做战术导轨、散热片、城垛、箍环，最后用 1~2 处高饱和自发光材质（`cyber_cyan_glow` / `cyber_amber_glow` / `crimson_core` / `torch_fire`）点亮视觉焦点。
2. **配色遵循 60 / 30 / 10 原则**：
   - 60% 主材质（如 `mech_white` / `gunmetal` / `stone_brick`）
   - 30% 副材质（如 `titanium` / `carbon_fiber` / `mossy_stone` / `oak_wood`）
   - 10% 点缀与发光（如 `gold_trim` + `cyber_cyan_glow`）
3. **建筑挖洞必配精准复合碰撞体**：
   - 只要用 `cut(...)` 挖了玩家要穿过的门洞/拱道，**必须**用多条 `collider("wall_left", center=[...], size=[...])` 把实体墙体包起来并留空门洞，避免单包围盒变成空气墙。
4. **挂点与骨骼局部坐标规则**：
   - `socket("name", [x, y, z])` 若带 `parent="bone_name"`，坐标是**相对该骨骼原点的局部坐标**（不再写世界坐标！），导进引擎后会自动跟随骨骼动画移动。
   - `pivot(x, y, z)` 仅用于让静态独立部件绕非原点轴自转（例如 `torus(...) | move(0, 2, 0) | pivot(0, 2, 0)`）；已绑定 `parent("bone")` 的部件直接绕父骨骼旋转，通常无需 `pivot`。
5. **严格模式防错清单**：
   - 资产名只能包含字母、数字、`_`、`-`（禁止中文或路径斜杠）。
   - 部件名、骨骼名、变量名不可重名。
   - 支持参数内四则运算（如 `let h = 1.6`, `move(0, h / 2, 0)`），便于保持对称与严丝合缝拼接。
   - 合理控制面数：单部件 ≤ 20 万面，`smooth_subdiv` 建议 `1` 或 `2` 级，`sweep` 分段 `10~14` 即可极其顺滑。
