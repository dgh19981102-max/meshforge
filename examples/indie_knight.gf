# 风格化低模勇者骑士 — MeshForge v2 独游角色 Demo
# 展示：完整人形骨骼层级、默认二次元赛璐珞描边、自动贴地 Y=0、
#       4 个动画片段（idle 待机 / walk 跑步 / attack 挥剑 / guard 举盾）
asset("indie_knight_hero", tex=128, lods=[1.0, 0.55, 0.30], style="cel_anime", ground=true, platform="mobile")

# 1. 标准人形游戏骨骼层级（导进 Unity/Godot 自动保留完整节点骨架）
bone("pelvis",     parent="root",   pos=[0, 0.62, 0])
bone("torso",      parent="pelvis", pos=[0, 0.28, 0])
bone("head",       parent="torso",  pos=[0, 0.38, 0])
bone("cape",       parent="torso",  pos=[0, 0.24, -0.18])
bone("shoulder_L", parent="torso",  pos=[-0.34, 0.22, 0])
bone("shoulder_R", parent="torso",  pos=[ 0.34, 0.22, 0])
bone("leg_L",      parent="pelvis", pos=[-0.15, -0.04, 0])
bone("leg_R",      parent="pelvis", pos=[ 0.15, -0.04, 0])

# 2. 躯干盔甲、腰带与皇家蓝罩袍
waist_belt = box(0.46, 0.14, 0.30, 0.025) | move(0, 0.04, 0) | mat("leather_grip") | parent("pelvis")
belt_buckle = box(0.11, 0.10, 0.33, 0.015) | move(0, 0.04, 0.01) | mat("gold_trim") | parent("pelvis")
tunic_skirt = box(0.44, 0.26, 0.28, 0.025) | taper("y", 0.85) | move(0, -0.10, 0) | mat("knight_blue") | parent("pelvis")

chest_plate = box(0.50, 0.44, 0.34, 0.055) | move(0, 0.14, 0) | mat("brushed_steel") | parent("torso")
chest_emblem = box(0.14, 0.18, 0.04, 0.008) | move(0, 0.16, 0.175) | mat("gold_trim") | parent("torso")
chest_gem = sphere(0.04, 12, 8) | move(0, 0.16, 0.195) | mat("cyber_cyan_glow") | parent("torso")

# 3. 飘动皇家披风（挂在独立 cape 骨骼上随动作摆动）
cape_cloth = extrude([
  [-0.22, 0.0], [0.22, 0.0], [0.30, -0.78], [0.0, -0.88], [-0.30, -0.78]
], 0.04, 0.01) | rot(10, 0, 0) | mat("knight_blue") | parent("cape")

# 4. 骑士头盔、羽冠与护目面甲
head_face = box(0.32, 0.30, 0.30, 0.06) | move(0, 0.15, 0) | mat("hero_skin") | parent("head")
helmet_dome = box(0.38, 0.22, 0.36, 0.06) | move(0, 0.26, -0.01) | mat("brushed_steel") | parent("head")
helmet_visor = box(0.39, 0.09, 0.20, 0.015) | move(0, 0.16, 0.11) | mat("gunmetal") | parent("head")
eye_glow = box(0.055, 0.032, 0.03, 0.004) | move(0.075, 0.16, 0.21) | mirror("x") | mat("cyber_cyan_glow") | parent("head") | no_outline()
helmet_crest = extrude([
  [0, 0], [0.05, 0.18], [-0.14, 0.22], [-0.26, 0.08], [-0.18, -0.04]
], 0.06, 0.012) | rot(0, 90, 0) | move(0, 0.36, 0) | mat("gold_trim") | parent("head")

# 5. 左臂 + 黄金镶边橡木纹章盾牌
pauldron_L = sphere(0.14, 14, 10) | scale(1.1, 0.9, 1.0) | mat("brushed_steel") | parent("shoulder_L")
arm_mesh_L = box(0.16, 0.42, 0.16, 0.03) | move(-0.02, -0.22, 0.06) | rot(-25, 0, 0) | mat("knight_blue") | parent("shoulder_L")
shield_wood = extrude([
  [-0.22, 0.26], [0.22, 0.26], [0.24, -0.06], [0.0, -0.34], [-0.24, -0.06]
], 0.055, 0.012) | rot(0, -68, 0) | move(-0.14, -0.24, 0.26) | mat("oak_wood") | parent("shoulder_L")
shield_trim = box(0.06, 0.38, 0.07, 0.01) | rot(0, -68, 0) | move(-0.16, -0.22, 0.27) | mat("gold_trim") | parent("shoulder_L")
shield_boss = sphere(0.065, 12, 8) | move(-0.18, -0.22, 0.27) | mat("brushed_steel") | parent("shoulder_L")

# 6. 右臂 + 发光符文骑士长剑
pauldron_R = sphere(0.14, 14, 10) | scale(1.1, 0.9, 1.0) | mat("brushed_steel") | parent("shoulder_R")
arm_mesh_R = box(0.16, 0.42, 0.16, 0.03) | move(0.02, -0.22, 0.06) | rot(-25, 0, 0) | mat("knight_blue") | parent("shoulder_R")
sword_hilt = cyl(0.028, 0.025, 0.22, 10) | rot(65, 0, 0) | move(0.04, -0.34, 0.26) | mat("leather_grip") | parent("shoulder_R")
sword_guard = box(0.24, 0.05, 0.07, 0.01) | rot(65, 0, 0) | move(0.04, -0.30, 0.36) | mat("gold_trim") | parent("shoulder_R")
sword_blade = extrude([
  [-0.05, 0], [0.05, 0], [0.042, 0.72], [0, 0.88], [-0.042, 0.72]
], 0.034, 0.014) | rot(65, 0, 0) | move(0.04, -0.30, 0.38) | mat("brushed_steel") | parent("shoulder_R")
sword_rune = box(0.022, 0.56, 0.042, 0.004) | rot(65, 0, 0) | move(0.04, -0.18, 0.65) | mat("cyber_cyan_glow") | parent("shoulder_R") | no_outline()

# 7. 双腿与铁靴
leg_mesh_L = box(0.18, 0.44, 0.19, 0.035) | move(0, -0.26, 0) | mat("gunmetal") | parent("leg_L")
boot_L     = box(0.20, 0.16, 0.28, 0.03)  | move(0, -0.50, 0.04) | mat("brushed_steel") | parent("leg_L")
leg_mesh_R = box(0.18, 0.44, 0.19, 0.035) | move(0, -0.26, 0) | mat("gunmetal") | parent("leg_R")
boot_R     = box(0.20, 0.16, 0.28, 0.03)  | move(0, -0.50, 0.04) | mat("brushed_steel") | parent("leg_R")

# 8. 4 个动画片段（刚体层级关键帧，导进引擎后由 Animation / AnimationPlayer 播放；状态机需在引擎内自行搭建）
# [Clip 1] idle：待机呼吸
anim("idle", target="pelvis",     prop="pos_y", amp=0.025, period=2.2)
anim("idle", target="torso",      prop="rot_x", amp=2.5,   period=2.2)
anim("idle", target="shoulder_R", prop="rot_x", amp=4.0,   period=2.2, phase=0.5)
anim("idle", target="shoulder_L", prop="rot_x", amp=3.0,   period=2.2, phase=1.8)
anim("idle", target="cape",       prop="rot_x", amp=6.0,   period=2.2, offset=6)

# [Clip 2] walk：勇者跑步循环
anim("walk", target="pelvis",     prop="pos_y", amp=0.06,  period=0.36)
anim("walk", target="torso",      prop="rot_y", amp=10.0,  period=0.72)
anim("walk", target="leg_L",      prop="rot_x", amp=42.0,  period=0.72, phase=0.0)
anim("walk", target="leg_R",      prop="rot_x", amp=42.0,  period=0.72, phase=3.14)
anim("walk", target="shoulder_L", prop="rot_x", amp=28.0,  period=0.72, phase=3.14)
anim("walk", target="shoulder_R", prop="rot_x", amp=28.0,  period=0.72, phase=0.0)
anim("walk", target="cape",       prop="rot_x", amp=12.0,  period=0.36, offset=24)

# [Clip 3] attack：重剑蓄力劈砍
anim("attack", target="torso",      prop="rot_y", amp=28.0,  period=0.95)
anim("attack", target="torso",      prop="rot_x", amp=14.0,  period=0.95, offset=8)
anim("attack", target="shoulder_R", prop="rot_x", amp=72.0,  period=0.95, offset=-42)
anim("attack", target="shoulder_L", prop="rot_y", amp=24.0,  period=0.95, phase=3.14)
anim("attack", target="cape",       prop="rot_x", amp=18.0,  period=0.95, offset=20)

# [Clip 4] guard：举盾格挡防御
anim("guard", target="pelvis",     prop="pos_y", amp=0.015, period=1.8)
anim("guard", target="torso",      prop="rot_y", amp=2.0,   period=1.8, offset=-28)
anim("guard", target="shoulder_L", prop="rot_y", amp=3.0,   period=1.8, offset=52)
anim("guard", target="shoulder_L", prop="rot_x", amp=2.0,   period=1.8, offset=-28)
anim("guard", target="shoulder_R", prop="rot_x", amp=3.0,   period=1.8, offset=-35)

# 9. 角色主碰撞体与战斗挂点（带 parent 的挂点 pos 是相对该骨骼的局部坐标，会跟随挥剑/举盾动画）
collider("character_capsule", center=[0, 0.78, 0], size=[0.66, 1.56, 0.56])
socket("head_ui",    [0, 1.75, 0])
socket("weapon_tip", [0.04, 0.07, 1.18], parent="shoulder_R")
socket("shield_fx",  [-0.18, -0.22, 0.34], parent="shoulder_L")
