"""Create a non-destructive dark-skinned, short-curled variant in live Blender.

Run only on the imported zj_waiguoren_035 reference scene. Its original copy
is saved separately before this script is executed.
"""

import bmesh
import bpy
import math
import os
import random
from collections import defaultdict
from mathutils import Matrix, Vector


MODEL = "zj_waiguoren_035"
HEAD = "M_hd001_hd_001"
HAIR = "m_mz001_mz_001"
ATLAS = "zj_zjhd_035_h"
OUT = "/Users/icosohedral/Documents/xunxian-modules-test/generated/editable-parts/zj_waiguoren_035"

armature = bpy.data.objects[MODEL]
head = bpy.data.objects[HEAD]
hair = bpy.data.objects[HAIR]
source = bpy.data.images[ATLAS]
if head.get("custom_variant") == "dark_skin_curls_v1":
    raise RuntimeError("This variant has already been applied to the current head mesh")
if len(armature.data.bones) != 90 or len(head.data.vertices) != 224 or len(hair.data.vertices) != 27:
    raise RuntimeError("The current scene is not the expected untouched reference")

os.makedirs(OUT, exist_ok=True)
width, height = source.size
original = list(source.pixels[:])
changed = original.copy()
counts = {"hair": 0, "skin": 0, "preserved": 0}
for y in range(height):
    top_y = height - 1 - y
    for x in range(width):
        i = 4 * (y * width + x)
        r, g, b, a = original[i:i + 4]
        if a < 0.02:
            continue
        # Preserve only actual irises, sclera and teeth—not the surrounding
        # pale skin or the white beard, which share nearby atlas coordinates.
        white_detail = (
            min(r, g, b) > 0.63
            and max(r, g, b) - min(r, g, b) < 0.10
            and top_y < 72
        )
        blue_detail = b > r * 1.10 and b > g * 1.05 and b > 0.10
        if white_detail or blue_detail:
            counts["preserved"] += 1
            continue
        if r > 0.03 and b / r < 0.28 and g / r < 0.77:
            variation = 0.73 + 0.55 * min(r, 1.0)
            changed[i:i + 3] = (0.12 * variation, 0.075 * variation, 0.055 * variation)
            counts["hair"] += 1
        else:
            luminance = 0.25 * r + 0.65 * g + 0.10 * b
            variation = max(0.77, min(1.12, 0.76 + 0.35 * luminance))
            changed[i:i + 3] = (0.55 * variation, 0.30 * variation, 0.20 * variation)
            counts["skin"] += 1

texture = source.copy()
texture.name = f"{MODEL}_dark_skin_curls"
texture.pixels.foreach_set(changed)
texture.update()
texture.filepath_raw = os.path.join(OUT, f"{texture.name}.png")
texture.file_format = "PNG"
texture.save()
texture.pack()

for obj in (head, hair):
    for slot in obj.material_slots:
        material = slot.material.copy()
        material.name = f"{obj.name}_dark_skin_curls"
        slot.material = material
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE":
                node.image = texture
        shader = next((n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if shader:
            shader.inputs["Metallic"].default_value = 0.0
            shader.inputs["Roughness"].default_value = 0.9

# Identify the original hair UVs before moving any head vertices. The imported
# head includes a long hair shell, while the separate hair object is its lower
# extension. A spatial guard avoids treating the similarly brown lips as hair.
uvs = head.data.uv_layers.active.data
hair_votes = defaultdict(lambda: [0, 0])
for polygon in head.data.polygons:
    for loop_index in polygon.loop_indices:
        uv = uvs[loop_index].uv
        x = max(0, min(width - 1, int(uv.x * width)))
        y = max(0, min(height - 1, int(uv.y * height)))
        i = 4 * (y * width + x)
        r, g, b, a = original[i:i + 4]
        vertex_index = head.data.loops[loop_index].vertex_index
        hair_votes[vertex_index][0] += int(a > 0.1 and r > 0.03 and b / r < 0.28)
        hair_votes[vertex_index][1] += 1

head_moves = {"hair": 0, "nose": 0, "lips": 0, "cheek": 0}
for vertex in head.data.vertices:
    co = vertex.co
    vote = hair_votes.get(vertex.index, [0, 1])
    is_rear_hair = vote[0] / vote[1] > 0.65 and co.y < -0.015 and co.z < 0.81
    if is_rear_hair:
        co.z = 0.782 + (co.z - 0.72) * 0.27
        if co.y < -0.04:
            co.y = -0.04 + (co.y + 0.04) * 0.67
        head_moves["hair"] += 1
        continue
    # The centre back tip uses a different, skin-coloured atlas island, so UV
    # classification alone misses it and leaves an obvious downward spike.
    if co.y < -0.05 and co.z < 0.74:
        co.z = 0.783
        co.y = -0.04 + (co.y + 0.04) * 0.67
        head_moves["hair"] += 1
        continue
    if 0.755 < co.z < 0.793 and co.y > 0.035 and abs(co.x) < 0.029:
        falloff = math.exp(-((co.z - 0.775) / 0.019) ** 2)
        co.x += math.copysign(0.0027 * falloff, co.x) if abs(co.x) > 0.005 else 0
        co.y += 0.0013 * falloff
        head_moves["nose"] += 1
    if 0.726 < co.z < 0.755 and co.y > 0.034 and abs(co.x) < 0.042:
        co.y += 0.0030 * math.exp(-((co.z - 0.741) / 0.010) ** 2) * math.exp(-(co.x / 0.032) ** 2)
        head_moves["lips"] += 1
    if 0.765 < co.z < 0.810 and co.y > 0.004 and 0.035 < abs(co.x) < 0.060:
        co.x += math.copysign(0.0014 * math.exp(-((co.z - 0.786) / 0.020) ** 2), co.x)
        head_moves["cheek"] += 1
head.data.update()

# Raise and shorten the default lower hair piece, keeping its UVs and existing
# 100% head-bone weighting intact.
for vertex in hair.data.vertices:
    co = vertex.co
    co.z = 0.782 + (co.z - 0.690) * 0.28
    co.y = -0.03 + (co.y + 0.03) * 0.86
    co.x *= 0.96
hair.data.update()
hair.name = f"{HAIR}_original_hidden"
hair.hide_set(True)
hair.hide_render = True

# Low-poly coils follow a cropped hemisphere, sharing the same armature and
# head bone. The staggered distribution reaches the sides and back without
# introducing a flat, helmet-like cap edge.
rng = random.Random(35)
mesh_data = bpy.data.meshes.new(f"{MODEL}_curl_mesh")
bm = bmesh.new()
tufts = 0
for index in range(310):
    vertical = 0.045 + 0.955 * (index + 0.5) / 310
    azimuth = index * math.pi * (3 - math.sqrt(5))
    radial = math.sqrt(max(0, 1 - vertical * vertical))
    x = 0.076 * radial * math.cos(azimuth)
    y = -0.017 + 0.084 * radial * math.sin(azimuth)
    z = 0.789 + 0.084 * vertical
    if y > 0.010 and z < 0.827:
        continue  # keep a natural hairline above the forehead
    centre = Vector((
        x + rng.uniform(-0.0015, 0.0015),
        y + rng.uniform(-0.0015, 0.0015),
        z + rng.uniform(-0.0015, 0.0015),
    ))
    bmesh.ops.create_icosphere(
        bm, subdivisions=1, radius=rng.uniform(0.0050, 0.0067),
        matrix=Matrix.Translation(centre),
    )
    tufts += 1
bm.to_mesh(mesh_data)
bm.free()
mesh_data.update()
curls = bpy.data.objects.new(HAIR, mesh_data)
bpy.context.scene.collection.objects.link(curls)
curls.parent = armature
curls.matrix_parent_inverse.identity()
group = curls.vertex_groups.new(name="Bip01 Head")
group.add(list(range(len(mesh_data.vertices))), 1.0, "REPLACE")
modifier = curls.modifiers.new("Armature", "ARMATURE")
modifier.object = armature
curl_mat = bpy.data.materials.new(f"{MODEL}_curl_dark_brown")
curl_mat.use_nodes = True
bsdf = next(n for n in curl_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
bsdf.inputs["Base Color"].default_value = (0.024, 0.012, 0.009, 1)
bsdf.inputs["Metallic"].default_value = 0
bsdf.inputs["Roughness"].default_value = 0.94
mesh_data.materials.append(curl_mat)
head["custom_variant"] = "dark_skin_curls_v1"

print("TEXTURE", texture.filepath_raw, counts)
print("HEAD_MOVES", head_moves)
print("CURL_TUFTS", tufts, "VERTICES", len(mesh_data.vertices))
print("BONES_UNCHANGED", len(armature.data.bones))
