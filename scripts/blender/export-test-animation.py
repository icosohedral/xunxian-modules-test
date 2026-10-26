"""Export the imported FBX's original armature animation for the web viewer.

Run from the repository root with Blender in background mode. The source FBX is
left untouched; only the armature and its active action are exported.
"""

from pathlib import Path
import bpy

root = Path.cwd()
source = root / "test/character_control_rig_corrected-animation.fbx"
target = root / "public/custom-animations/zj_jiaoxiao_032/test_animation.glb"

bpy.ops.import_scene.fbx(filepath=str(source))
rig = bpy.data.objects["zj_jiaoxiao_032"]
action = rig.animation_data.action
start, end = (int(value) for value in action.frame_range)

bpy.ops.object.select_all(action="DESELECT")
rig.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.context.scene.frame_start = start
bpy.context.scene.frame_end = end
bpy.context.scene.render.fps = 24
target.parent.mkdir(parents=True, exist_ok=True)

bpy.ops.export_scene.gltf(
    filepath=str(target),
    export_format="GLB",
    use_selection=True,
    export_animations=True,
    export_animation_mode="ACTIVE_ACTIONS",
    export_frame_range=True,
    export_force_sampling=True,
)
print(f"Exported {target} ({start}–{end} at 24 FPS)")
