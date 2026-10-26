"""Build a 30-frame, in-place crawl from the character's existing frame-zero pose.

Run inside the connected Blender scene.  The source .blend is saved separately.
"""
import bpy
import math
from mathutils import Matrix, Quaternion, Vector

scene = bpy.context.scene
rig = bpy.data.objects['zj_shusheng_007']
scene.frame_set(0)
bpy.context.view_layer.update()

base = {b.name: (b.location.copy(), b.rotation_quaternion.copy()) for b in rig.pose.bones}
end_rotation = {name: rig.pose.bones[name].matrix.to_quaternion().copy()
                for name in ('Bip01 L Hand', 'Bip01 R Hand', 'Bip01 L Foot', 'Bip01 R Foot')}
old_action = rig.animation_data.action
action = old_action.copy()
action.name = 'Crawl_30f_InPlace'
rig.animation_data.action = action

def rotate_joint_toward(joint, end_name, target, amount=0.7):
    bpy.context.view_layer.update()
    end = rig.pose.bones[end_name].head.copy()
    pivot = joint.head.copy()
    current = end - pivot
    desired = target - pivot
    if current.length < 1e-6 or desired.length < 1e-6:
        return
    delta = current.rotation_difference(desired)
    angle = min(delta.angle * amount, 0.24)
    if angle < 1e-5:
        return
    q = Quaternion(delta.axis, angle)
    joint.matrix = (Matrix.Translation(pivot) @ q.to_matrix().to_4x4()
                    @ Matrix.Translation(-pivot) @ joint.matrix.copy())

def place_end_at_target(upper_name, lower_name, end_name, target, passes=24):
    upper = rig.pose.bones[upper_name]
    lower = rig.pose.bones[lower_name]
    target = Vector(target)
    for _ in range(passes):
        rotate_joint_toward(lower, end_name, target)
        rotate_joint_toward(upper, end_name, target)
        bpy.context.view_layer.update()
        if (rig.pose.bones[end_name].head - target).length < 0.002:
            break
    # Keep the palm and foot facing the ground instead of inheriting the limb twist.
    end_bone = rig.pose.bones[end_name]
    end_bone.matrix = (Matrix.Translation(end_bone.head.copy())
                       @ end_rotation[end_name].to_matrix().to_4x4())
    bpy.context.view_layer.update()
    return (rig.pose.bones[end_name].head - target).length

def ease(a, b, value):
    t = max(0.0, min(1.0, (value-a)/(b-a)))
    return t*t*(3-2*t)

key_frames = (0, 4, 8, 11, 15, 19, 23, 26, 30)
animated_names = ['Bip01', 'Bip01 Pelvis', 'Bip01 Spine', 'Bip01 Spine1',
                  'Bip01 Spine2', 'Bip01 Neck', 'Bip01 Head']
for side in 'LR':
    animated_names.extend(f'Bip01 {side} {part}' for part in
                          ('Clavicle','UpperArm','Forearm','Hand','Thigh','Calf','Foot','Toe0'))

for frame in key_frames:
    scene.frame_set(frame)
    for b in rig.pose.bones:
        loc, rot = base[b.name]
        b.location = loc.copy()
        b.rotation_quaternion = rot.copy()
    # Frame 30 closes the curve; playback uses frames 0 through 29.
    phase = 2 * math.pi * min(frame, 29) / 29.0
    # Alternating diagonal pairs: one pair bears weight as the other recovers.
    stride = math.cos(phase)
    bob = 0.007 * (1-math.cos(2*phase)) / 2
    rig.pose.bones['Bip01'].location.z += bob
    # The low torso rocks subtly with the push, while the head stays readable.
    sway = math.sin(phase) * 0.035
    rig.pose.bones['Bip01 Spine1'].rotation_quaternion = (
        base['Bip01 Spine1'][1] @ Quaternion((0, 0, 1), sway))
    rig.pose.bones['Bip01 Spine2'].rotation_quaternion = (
        base['Bip01 Spine2'][1] @ Quaternion((0, 0, 1), -sway*0.55))
    bpy.context.view_layer.update()

    # Forward recovery lifts each hand or knee slightly; planted phase stays low.
    left_recovery = max(0.0, -math.sin(phase))
    right_recovery = max(0.0, math.sin(phase))
    targets = {
        'L Hand': (0.188, 0.155+0.131*stride, 0.062+0.034*left_recovery),
        'R Hand': (-0.136, 0.155-0.134*stride, 0.062+0.034*right_recovery),
        'L Foot': (0.088, -0.250+0.069*stride, 0.081+0.024*left_recovery),
        'R Foot': (-0.074, -0.250-0.069*stride, 0.081+0.024*right_recovery),
    }
    errors = {}
    for side in 'LR':
        prefix = f'Bip01 {side} '
        errors[side+' hand'] = place_end_at_target(
            prefix+'UpperArm', prefix+'Forearm', prefix+'Hand', targets[side+' Hand'])
        errors[side+' foot'] = place_end_at_target(
            prefix+'Thigh', prefix+'Calf', prefix+'Foot', targets[side+' Foot'])

    for name in animated_names:
        b = rig.pose.bones[name]
        b.keyframe_insert(data_path='rotation_quaternion', frame=frame, group=name)
        if name == 'Bip01':
            b.keyframe_insert(data_path='location', frame=frame, group=name)
    print('frame', frame, 'target_error_m', {k:round(v,4) for k,v in errors.items()})

scene.frame_start = 0
scene.frame_end = 29
scene.render.fps = 30
scene.frame_set(0)
for fc in action.layers[0].strips[0].channelbag(action.slots[0]).fcurves:
    for kp in fc.keyframe_points:
        kp.interpolation = 'BEZIER'
        kp.handle_left_type = 'AUTO_CLAMPED'
        kp.handle_right_type = 'AUTO_CLAMPED'
print('finished action:', action.name, 'range:', scene.frame_start, scene.frame_end)
