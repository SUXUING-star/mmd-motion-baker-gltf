# MMD to Humanoid Motion Converter

Convert MMD motion files (`.vmd`) into standard humanoid animations directly in your browser.

## Supported Formats

`VMD` / `GLB` / `VRMA` / `FBX` / `NPY` / `BVH` / `ANIM` / `JSON`

## How it works

As we all know, directly retargeting MMD motion files onto standard humanoid rigs is difficult due to custom IK solvers, non-standard rest poses, and unique bone hierarchies.

This tool handles it in two steps:

1. **FK Baking**: Runs the PMX model and VMD animation in Three.js frame-by-frame to extract 3D world coordinates of key skeletal joints.
2. **Humanoid Retargeting**: Reconstructs bone rotations and root movement from the 3D coordinates, then exports the motion to your chosen format (`VMD` / `GLB` / `VRMA` / `FBX` / `NPY` / `BVH` / `ANIM` / `JSON`).

## Usage & Preview

Test Page: https://suxuing-star.github.io/mmd-motion-baker-gltf/

```text
Step 1: Drop the MMD model (optional) and VMD motion into the left panel.
↓
Step 2: Press the `Start Bake` button in the right panel.
↓
Step 3: Edit the motion on the timeline like a video editor.
↓
Step 4: Export to your target format (VMD / GLB / VRMA / FBX / NPY / BVH / ANIM / JSON) from the right panel.
```

![Preview](public/preview.png)

## Pipeline

```text
.pmx + .vmd
↓
1. Three.js FK Baking (Evaluate IK and record 3D joint coordinates)
↓
2. Humanoid Solver (Compute joint rotations and root offset)
↓
Output: .vmd / .glb / .vrma / .fbx / .npy / .bvh / .anim / .json
```

## Quick Start

```bash
git clone https://github.com/SUXUING-star/mmd-motion-baker-gltf.git
cd mmd-baker-gltf
npm install
npm run dev
```

## Credits

Demo assets sourced from Aplaybox:

- Model: [Ganyu](https://www.aplaybox.com/details/model/xfyv7yIWHaxH)
