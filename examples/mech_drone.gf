# 科幻机甲哨兵 — MeshForge GamePipe 资产脚本
# 展示：完整骨骼层级 (Bones)、部件父子绑定、实时循环关键帧动画、环形阵列光环、游戏单位直出
asset("mech_sentinel_drone", tex=128, lods=[1.0, 0.52, 0.26])

# 1. 声明骨骼层级树（直接映射为 glTF 2.0 场景节点层级）
bone("chassis", parent="root", pos=[0, 0.0, 0])
bone("head_joint", parent="chassis", pos=[0, 0.48, 0.04])
bone("arm_L", parent="chassis", pos=[-0.48, 0.14, 0.0])
bone("arm_R", parent="chassis", pos=[0.48, 0.14, 0.0])
bone("halo_hub", parent="chassis", pos=[0, 0.18, -0.32])

# 2. 机甲主躯干与胸口反应堆（挂在 chassis 骨骼下）
torso_armor = box(0.54, 0.58, 0.44, 0.075) | move(0, 0.08, 0) | mat("mech_white") | parent("chassis")
torso_spine = box(0.32, 0.64, 0.48, 0.03) | move(0, 0.06, -0.02) | mat("gunmetal") | parent("chassis")
shoulder_pads = box(0.18, 0.22, 0.36, 0.035) | rot(0, 0, -14) | move(0.32, 0.26, 0) | mirror("x") | mat("titanium") | parent("chassis")

reactor_frame = torus(0.12, 0.026, 20, 10) | rot(90, 0, 0) | move(0, 0.14, 0.225) | mat("gold_trim") | parent("chassis")
reactor_core = sphere(0.095, 16, 12) | scale(1, 1, 0.45) | move(0, 0.14, 0.22) | mat("cyber_cyan_glow") | parent("chassis")

# 3. 底部反重力推进器喷口（旋转成型 + 琥珀尾焰）
thruster_nozzle = lathe([
  [0.16, 0.0], [0.19, -0.10], [0.13, -0.16], [0.21, -0.30], [0.17, -0.32]
], 18) | move(0, -0.20, 0) | mat("gunmetal") | parent("chassis")
thruster_flame = cone(0.13, 0.26, 14) | rot(180, 0, 0) | move(0, -0.58, 0) | mat("cyber_amber_glow") | parent("chassis")

# 4. 侦察头部 + 绯红独眼传感器 + 通讯天线（挂在 head_joint 骨骼下，可独立扫视）
head_shell = box(0.34, 0.24, 0.32, 0.055) | mat("mech_white") | parent("head_joint")
visor_band = box(0.36, 0.085, 0.18, 0.015) | move(0, 0.01, 0.095) | mat("carbon_fiber") | parent("head_joint")
eye_sensor = sphere(0.042, 14, 10) | scale(1.4, 0.75, 0.6) | move(0, 0.01, 0.185) | mat("crimson_core") | parent("head_joint")
antennas = cyl(0.008, 0.014, 0.26, 8) | rot(0, 0, -16) | move(0.18, 0.18, -0.04) | mirror("x") | mat("brushed_steel") | parent("head_joint")

# 5. 左右浮游离子炮臂（分别挂在 arm_L / arm_R 骨骼下，支持独立俯仰动画）
cannon_L_body = box(0.16, 0.18, 0.46, 0.028) | move(0, 0, 0.08) | mat("titanium") | parent("arm_L")
cannon_L_barrel = lathe([
  [0.042, 0.0], [0.042, 0.20], [0.030, 0.22], [0.030, 0.34], [0.038, 0.36]
], 14) | rot(90, 0, 0) | move(0, 0, 0.30) | mat("brushed_steel") | parent("arm_L")
cannon_L_glow = box(0.175, 0.032, 0.28, 0.005) | move(0, 0.02, 0.12) | mat("cyber_cyan_glow") | parent("arm_L")

cannon_R_body = box(0.16, 0.18, 0.46, 0.028) | move(0, 0, 0.08) | mat("titanium") | parent("arm_R")
cannon_R_barrel = lathe([
  [0.042, 0.0], [0.042, 0.20], [0.030, 0.22], [0.030, 0.34], [0.038, 0.36]
], 14) | rot(90, 0, 0) | move(0, 0, 0.30) | mat("brushed_steel") | parent("arm_R")
cannon_R_glow = box(0.175, 0.032, 0.28, 0.005) | move(0, 0.02, 0.12) | mat("cyber_cyan_glow") | parent("arm_R")

# 6. 背部反重力能量光环（8片装甲环形阵列 + 发光主环，挂在 halo_hub 持续自转）
halo_ring_glow = torus(0.42, 0.022, 28, 10) | rot(90, 0, 0) | mat("cyber_cyan_glow") | parent("halo_hub")
halo_blades = box(0.12, 0.05, 0.04, 0.008) | radial(8, "z", 0.44) | mat("gold_trim") | parent("halo_hub")

# 7. 游戏级关键帧循环动画（标准 glTF 2.0 Animation，进 Unity/UE/Godot 直接播）
anim("idle", target="chassis", prop="pos_y", amp=0.08, period=2.6)
anim("idle", target="head_joint", prop="rot_y", amp=28, period=4.5)
anim("idle", target="arm_L", prop="rot_x", amp=12, period=2.6, phase=0.0)
anim("idle", target="arm_R", prop="rot_x", amp=12, period=2.6, phase=3.14)
anim("idle", target="halo_hub", prop="rot_z", amp=360, period=5.0)

# 8. 游戏战斗挂点（pos 是相对 parent 骨骼的局部坐标，会跟随炮臂俯仰动画）
socket("muzzle_L", [0, 0, 0.68], parent="arm_L")
socket("muzzle_R", [0, 0, 0.68], parent="arm_R")
socket("thruster_fx", [0, -0.68, 0], parent="chassis")
socket("hit_center", [0, 0.12, 0], parent="chassis")
