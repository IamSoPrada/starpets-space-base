# Third-Party Assets & Licensing Credits (`STARPETS: SPACE BASE`)

All original source code in this repository is owned by the repository author.
All third-party 3D models, HDRI environments, PBR textures, and decoding libraries bundled in `public/assets/` are used under their respective open / public domain licenses:

## 1. NASA 3D Resources (Public Domain — NASA Media Usage Guidelines)

Source: [nasa/NASA-3D-Resources](https://github.com/nasa/NASA-3D-Resources)

- `public/assets/models_hd/nasa_perseverance.glb` — Mars 2020 Perseverance Rover (NASA/JPL-Caltech)
- `public/assets/models_hd/nasa_saturn_v.glb` — Saturn V Launch Vehicle
- `public/assets/models_hd/nasa_launcher_tower.glb` — Mobile Launcher Gantry Tower
- `public/assets/models_hd/nasa_dish_70m.glb` — Deep Space Network 70-Meter Antenna
- `public/assets/models_hd/nasa_apollo_lm.glb` — Apollo Lunar Module
- `public/assets/models_hd/nasa_viking_lander.glb` — Viking Planetary Lander
- `public/assets/models_hd/nasa_hab_1.glb` & `nasa_hab_2.glb` — Lunar Habitat Demonstration Unit (Parts 1 & 2)
- `public/assets/models_hd/nasa_astronaut.glb` — NASA EMU Spacesuit Astronaut
- `public/assets/models_hd/nasa_asteroid_bennu.glb` — Asteroid (101955) Bennu 3D Shape Model

## 2. Poly Haven (CC0 1.0 Universal — Public Domain Dedication)

Source: [polyhaven.com](https://polyhaven.com/)

- **HDRI Sky:** `public/assets/hdri/qwantani_night_puresky_1k.hdr` (`qwantani_night_puresky`)
- **Regolith PBR Textures:** `public/assets/textures/regolith/{albedo,normal,roughness}.jpg` (`aerial_sand`)
- **Cliff / Basalt PBR Textures:** `public/assets/textures/cliff/{albedo,normal,roughness}.jpg` (`dark_rock`)
- **Landing Pad PBR Textures:** `public/assets/textures/pad/{albedo,normal,roughness}.jpg` (`metal_plate`)
- **Photoscanned Lunar Boulders (1K GLTF + PBR):**
  - `public/assets/models_hd/moon_rock_01/` (`moon_rock_01`)
  - `public/assets/models_hd/moon_rock_02/` (`moon_rock_02`)
  - `public/assets/models_hd/moon_rock_03/` (`moon_rock_03`)

## 3. Polygonal Mind CC0 Models (CC0 1.0 Universal)

Source: [ToxSam/cc0-models-Polygonal-Mind](https://github.com/ToxSam/cc0-models-Polygonal-Mind)

- `public/assets/models_hd/cc0_crystal_cluster.glb`
- `public/assets/models_hd/cc0_crystal_surrounded.glb`
- `public/assets/models_hd/cc0_crystal_small_1.glb`
- `public/assets/models_hd/cc0_crystal_small_2.glb`

## 4. Open-Source Libraries & Procedural Audio

- **Three.js** (MIT License) & **Google Draco WASM Decoder** (`public/assets/draco/`, Apache-2.0 License).
- **Audio (`src/audio.ts`):** 100% procedurally synthesized in real time via Web Audio API (no third-party audio files).
