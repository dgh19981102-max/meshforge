# 模块化地牢城门套件 — MeshForge v2 独游专项 Demo
# 展示：真 3D CSG 布尔挖出拱形门洞与箭窗、风化岩石噪波、自动贴地 Y=0、
#       按材质静态合批压降 DrawCall、精准 3 盒可穿行复合碰撞体（门洞不挡路！）
asset("dungeon_gatehouse", tex=128, lods=[1.0, 0.50, 0.28], style="lowpoly_fantasy", ground=true, batch=true, platform="pc_indie")

# 1. 主城墙：用真 3D CSG 布尔连续挖出「矩形门道 + 拱形门顶 + 左右射击箭窗」
main_wall = box(4.0, 3.0, 0.62) | move(0, 1.5, 0)
  | cut(box(1.48, 1.55, 1.2) | move(0, 0.76, 0))
  | cut(cyl(0.74, 0.74, 1.2, 12) | rot(90, 0, 0) | move(0, 1.52, 0))
  | cut(box(0.24, 0.78, 1.2) | move(-1.35, 1.85, 0))
  | cut(box(0.24, 0.78, 1.2) | move(1.35, 1.85, 0))
  | mat("stone_brick")

# 2. 两侧棱堡加固石柱（镜像 + 轻微岩石噪波起伏，告别死板积木感）
bastion_pillars = box(0.72, 3.25, 0.92, 0.06) | noise(0.025, 1.8, 13) | move(1.85, 1.625, 0) | mirror("x") | mat("mossy_stone")

# 3. 顶部城垛女儿墙（5 块垛口阵列）与挑檐石梁
parapet_ledge = box(4.35, 0.22, 0.86, 0.03) | move(0, 3.08, 0) | mat("stone_brick")
crenellations = box(0.54, 0.44, 0.52, 0.03) | move(-1.68, 3.40, 0.12) | array(5, 0.84, 0, 0) | mat("mossy_stone")

# 4. 门框包边石墩 + 门廊石台阶
arch_pillars = box(0.22, 1.60, 0.76, 0.03) | move(0.84, 0.80, 0) | mirror("x") | mat("mossy_stone")
arch_keystone = box(0.32, 0.34, 0.78, 0.04) | move(0, 2.34, 0) | mat("mossy_stone")
door_step = box(1.92, 0.14, 1.15, 0.02) | move(0, 0.07, 0) | mat("stone_brick")

# 5. 半敞开的中世纪橡木铁包门（左右门扉各偏转角度，透出游戏探索感）
door_leaf_L = box(0.70, 1.92, 0.10, 0.015) | move(0.35, 0.96, 0) | rot(0, -52, 0) | move(-0.72, 0.02, -0.18) | mat("oak_wood")
door_leaf_R = box(0.70, 1.92, 0.10, 0.015) | move(-0.35, 0.96, 0) | rot(0, 38, 0) | move(0.72, 0.02, -0.18) | mat("oak_wood")
iron_portcullis = cyl(0.028, 0.028, 0.65, 8) | move(-0.56, 2.02, 0.06) | array(6, 0.224, 0, 0) | mat("gunmetal")

# 6. 门前两侧壁挂火把（铁支架 + 木柄 + 发光火苗）
torch_bracket = box(0.08, 0.24, 0.26, 0.01) | move(1.12, 1.72, 0.38) | mirror("x") | mat("gunmetal")
torch_handle = cyl(0.04, 0.025, 0.42, 8) | rot(22, 0, 0) | move(1.12, 1.88, 0.48) | mirror("x") | mat("oak_wood")
torch_flames = cone(0.09, 0.24, 10) | move(1.12, 2.18, 0.54) | mirror("x") | mat("torch_fire")

# 7. 精准 3 盒可穿行复合碰撞体（左墙 + 右墙 + 上方门楣，中间 1.48m 门洞彻底留空供玩家穿行！）
collider("wall_left",   center=[-1.48, 1.65, 0], size=[1.48, 3.30, 0.90])
collider("wall_right",  center=[ 1.48, 1.65, 0], size=[1.48, 3.30, 0.90])
collider("wall_lintel", center=[ 0.00, 2.86, 0], size=[1.50, 1.15, 0.86])

# 8. 游戏特效与场景拼接挂点
socket("torch_fx_L", [-1.12, 2.24, 0.54])
socket("torch_fx_R", [ 1.12, 2.24, 0.54])
socket("snap_left",  [-2.00, 0.00, 0.00])
socket("snap_right", [ 2.00, 0.00, 0.00])
socket("door_trigger", [0.00, 1.10, 0.00])
