# 盘绕魔龙奥术法杖 — MeshForge v3 精细曲面与 3D 样条旗舰示范
# 展示：3D 样条变截面盘绕魔龙双角(sweep)、螺旋护爪、悬浮自转奥术结晶动画、自动曲率磨损AO
asset("arcane_dragon_staff", tex=128, lods=[1.0, 0.50, 0.25], style="lowpoly_fantasy", ground=true, platform="pc_indie", body="rigid")

# 1. 精密旋转成型金属杖尾 + 橡木法杖主干 + 皮革防滑缠柄
staff_tip_bot = lathe([
  [0.005, 0.00], [0.048, 0.12], [0.062, 0.18], [0.038, 0.24], [0.032, 0.32]
], 16) | mat("worn_bronze")

staff_shaft = cyl(0.032, 0.028, 1.32, 14) | move(0, 0.96, 0) | mat("oak_wood")
staff_grip = cyl(0.038, 0.036, 0.36, 14) | move(0, 0.88, 0) | mat("leather_grip")
staff_rings = torus(0.042, 0.009, 16, 8) | move(0, 0.72, 0) | array(4, 0, 0.11, 0) | mat("gold_trim")

# 2. 杖头锻造莲台颈托（旋转成型）
crown_base = lathe([
  [0.036, 0.00], [0.075, 0.05], [0.115, 0.11], [0.068, 0.16], [0.088, 0.20]
], 18) | move(0, 1.56, 0) | mat("worn_bronze")

# 3. 【v3 核心亮点】3D 样条变截面扫掠：盘绕收尖的魔龙主双角（三维空间螺旋展开！）
dragon_horns = sweep([
  [0.04, 1.68, 0.00],
  [0.20, 1.82, 0.08],
  [0.29, 2.04, 0.04],
  [0.22, 2.26, -0.06],
  [0.09, 2.38, -0.02],
  [0.03, 2.48, 0.04]
], [0.048, 0.044, 0.038, 0.028, 0.016, 0.005], 12, 6) | mirror("x") | mat("obsidian_blade")

# 4. 黄金雕花内侧奥术护爪（围绕悬浮水晶的 3D 优雅弯弧）
arcane_claws = sweep([
  [0.05, 1.72, 0.04],
  [0.14, 1.86, 0.12],
  [0.13, 2.06, 0.09],
  [0.06, 2.18, 0.03]
], [0.022, 0.020, 0.015, 0.006], 10, 5) | mirror("x") | mat("gold_trim")

# 5. 杖身缠绕能量藤蔓（3D 螺旋样条环绕木干）
energy_vine = sweep([
  [0.04, 1.18, 0.00],
  [0.00, 1.28, 0.045],
  [-0.045, 1.38, 0.00],
  [0.00, 1.48, -0.045],
  [0.048, 1.58, 0.00],
  [0.00, 1.66, 0.05]
], [0.008, 0.012, 0.013, 0.012, 0.011, 0.007], 8, 5) | mat("cyber_cyan_glow")

# 6. 悬浮自转奥术菱形核心 + 双层反旋魔法星环
crystal_core = sphere(0.105, 6, 4) | scale(0.78, 1.45, 0.78) | move(0, 2.04, 0) | pivot(0, 2.04, 0) | mat("cyber_cyan_glow") | no_outline()
magic_ring_a = torus(0.16, 0.010, 24, 8) | rot(30, 0, 20) | move(0, 2.04, 0) | pivot(0, 2.04, 0) | mat("gold_trim")
magic_ring_b = torus(0.20, 0.008, 24, 8) | rot(-35, 0, -25) | move(0, 2.04, 0) | pivot(0, 2.04, 0) | mat("cyber_amber_glow")

# 7. 循环动画：水晶悬浮呼吸自转 + 双环反向旋转
anim("idle", target="crystal_core", prop="rot_y", amp=360, period=3.5)
anim("idle", target="crystal_core", prop="pos_y", amp=0.035, period=2.4)
anim("idle", target="magic_ring_a", prop="rot_y", amp=360, period=4.0)
anim("idle", target="magic_ring_b", prop="rot_z", amp=-360, period=5.2)

# 8. 游戏施法挂点与握持挂点
socket("hand_grip",   [0, 0.88, 0])
socket("cast_origin", [0, 2.04, 0])
socket("staff_tip",   [0, 2.48, 0])
