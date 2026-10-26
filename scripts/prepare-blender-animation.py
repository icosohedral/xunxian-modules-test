"""Import an exported GLB as a self-contained Blender project with the right timeline."""

import json
import math
import sys

import bpy


def main():
    glb_file, blend_file, fps_text, metadata_file = sys.argv[sys.argv.index("--") + 1 :]
    fps = int(fps_text)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    bpy.ops.import_scene.gltf(filepath=glb_file)

    actions = list(bpy.data.actions)
    if not actions:
        raise RuntimeError("导入的 GLB 没有动画")
    first_frame = math.floor(min(action.frame_range[0] for action in actions))
    last_frame = math.ceil(max(action.frame_range[1] for action in actions))
    scene.frame_start = first_frame
    scene.frame_end = max(first_frame + 1, last_frame)
    scene.frame_set(first_frame)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_file)
    with open(metadata_file, "w", encoding="utf-8") as output:
        json.dump({
            "fps": fps,
            "start": scene.frame_start,
            "end": scene.frame_end,
            "frames": scene.frame_end - scene.frame_start + 1,
        }, output)


if __name__ == "__main__":
    main()
