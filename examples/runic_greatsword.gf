# 符文重剑 — MeshForge GamePipe 资产脚本
# 展示：异形剑刃倒角、大马士革钢+青铜+发光符文组合、旋转能量配重环动画、刀光挂点
asset("runic_greatsword", tex=128, lods=[1.0, 0.50, 0.25], body="rigid")

# 1. 大马士革钢宽刃剑身（前窄后宽 + 菱形锋利倒角）
blade_main = extrude([
  [-0.10, 0.0], [0.10, 0.0],
  [0.12, 0.22], [0.095, 1.08],
  [0.0, 1.38],
  [-0.095, 1.08], [-0.12, 0.22]
], 0.055, 0.024) | mat("obsidian_blade")

# 2. 剑脊中央发光符文槽
blade_rune_core = extrude([
  [-0.024, 0.08], [0.024, 0.08],
  [0.016, 0.96], [0.0, 1.06], [-0.016, 0.96]
], 0.064, 0.006) | mat("cyber_cyan_glow")

# 3. 剑刃根部两侧破甲锯齿翼（镜像）
blade_fang = extrude([
  [0.09, 0.14], [0.165, 0.22], [0.135, 0.34], [0.09, 0.28]
], 0.042, 0.012) | mirror("x") | mat("brushed_steel")

# 4. 展翼式锻造护手（青铜主体 + 黄金描边）
guard_wing = extrude([
  [0.0, -0.06], [0.16, -0.04], [0.34, 0.09],
  [0.30, 0.15], [0.14, 0.06], [0.0, 0.08]
], 0.09, 0.018) | mirror("x") | mat("worn_bronze")

guard_trim = box(0.24, 0.05, 0.11, 0.01) | move(0, 0.01, 0) | mat("gold_trim")
guard_gem = sphere(0.052, 16, 12) | scale(0.85, 1.15, 0.72) | move(0, 0.01, 0) | mat("crimson_core")

# 5. 缠皮剑柄 + 黄金防滑箍环（阵列）
handle_core = cyl(0.036, 0.030, 0.42, 14) | move(0, -0.25, 0) | mat("leather_grip")
handle_rings = torus(0.039, 0.008, 16, 8) | move(0, -0.12, 0) | array(4, 0, -0.08, 0) | mat("gold_trim")

# 6. 旋转成型配重尾锤 + 自转魔法光环
pommel = lathe([
  [0.032, 0.0], [0.058, -0.04], [0.066, -0.09], [0.035, -0.14], [0.0, -0.17]
], 16) | move(0, -0.45, 0) | mat("worn_bronze")

rune_halo = torus(0.115, 0.011, 24, 8) | move(0, -0.53, 0) | pivot(0, -0.53, 0) | mat("cyber_cyan_glow")
halo_gems = sphere(0.018, 10, 8) | move(0.115, 0, 0) | radial(4, "y", 0) | move(0, -0.53, 0) | pivot(0, -0.53, 0) | mat("gold_trim")

# 7. 魔法配重环循环自转动画（导出至 glTF 2.0 动画轨道）
anim("idle", target="rune_halo", prop="rot_y", amp=360, period=4.0)
anim("idle", target="halo_gems", prop="rot_y", amp=-360, period=4.0)

# 8. 引擎挂点（手部握持 + 刀光拖尾起止点）
socket("hand_grip", [0, -0.24, 0], rot=[0, 0, 0])
socket("trail_base", [0, 0.08, 0])
socket("trail_tip", [0, 1.38, 0])
