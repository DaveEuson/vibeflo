# Credits

Vibeflo's packs are rendered from these instrument recordings. Each set's licence file sits next to its samples in `samples/<set>/LICENSE` (or `samples/vcsl/LICENSE`).

## Attribution required (CC BY)

- **jRhodes3d** (Rhodes electric piano) by Jeff Learman. Samples licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for distribution in an application. Samples are from jRhodes3d - https://github.com/sfzinstruments/jlearman.jRhodes3d (licence as of commit 4508215, 2026-11-22). Used in: lofi, liquid, ambient, and the live melody in synthwave.
- **Salamander Grand Piano V3** by Alexander Holm, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). https://archive.org/details/SalamanderGrandPianoV3 (via https://github.com/sfzinstruments/SalamanderGrandPiano). Used in: house, jazz, neoclassical, boom bap.

## Public domain (CC0), credited with thanks

- **Versilian Community Sample Library (VCSL)**, Versilian Studios: piano, vibraphone, kalimba, hi-hats, snares, claps, shakers, and the bass drum and organ. https://github.com/sgossner/VCSL
- **VSCO-2 Community Edition**, Versilian Studios: violin and cello sections. https://github.com/sgossner/VSCO-2-CE
- **Virtuosity Drums**, Versilian Studios and Karoryfer Samples: kick, snare, hi-hats. https://github.com/sfzinstruments/virtuosity_drums
- **Lofi Drum Kit** by Sami_Kullström and **Lo Fi Drum Kit** by johnnypanic, on Freesound: the lofi kick, snares and hi-hat (samples/lofikit, see its SOURCES.md). https://freesound.org/people/Sami_Kullstr%C3%B6m/packs/29471/ and https://freesound.org/people/johnnypanic/packs/35984/
- **Swirly Drums**, Karoryfer Samples: brushes, ride, hi-hat. https://github.com/sfzinstruments/karoryfer.swirly-drums
- **Sneakybass**, Karoryfer Samples: upright bass. https://github.com/sfzinstruments/karoryfer.sneakybass
- **Growlybass**, Karoryfer Samples: electric bass. https://github.com/sfzinstruments/karoryfer.growlybass

Everything else in the packs (pads, synth kicks and basses, noise, effects) is synthesized by `scripts/make-placeholder-pack.js`.

## Software

Vibeflo is built on [Electron](https://www.electronjs.org/), [Tone.js](https://tonejs.github.io/), [uiohook-napi](https://github.com/SnosMe/uiohook-napi) and [electron-updater](https://www.electron.build/auto-update) (all MIT), and [lamejs](https://github.com/zhuker/lamejs) for MP3 encoding (LGPL-3.0). lamejs is used unmodified as a separate library file inside the app's `node_modules`, so you can swap in your own build of it; its source is at the link.
