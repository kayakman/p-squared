# P-Squared

A native macOS editor for the **Mooer Prime P2** multi-effects pedal, over USB or
Bluetooth, without the Prime app. It has two parts:

- **P-Squared**, a SwiftUI app for Apple Silicon Macs.
- **`p2`**, a command-line tool with stable JSON output for scripts and assistants.
  The app runs on top of it, so every safety check lives in one place.

![P-Squared editing a preset](docs/screenshots/editor-dark.png)

## Features

- **Every preset, one list.** All 80 presets (banks 0–19, A–D) in a single list.
  You can search by name, bank or what is inside: amp, filter, cab, IR (`plx`, `amp mark`, `svt810`…).

  ![Search inside presets](docs/screenshots/search.png)

- **Signal chain editing.** Turn blocks on and off, drag to reorder, and add or
  remove modules. You can change the model, including user IRs and captures. Sliders use the
  pedal's own units (dB, ms, Hz…), and changes are heard right away. Save with ⌘S.

  ![Adding a module](docs/screenshots/add-module.png)

- **IRs and captures (GIR/GNR).** List, download, upload (from `.wav`, `.gir` or
  `.gnr`), rename and delete user files, like Mooer Studio does.

  ![IR and capture manager](docs/screenshots/ir-manager.png)

- **Mixer, drum machine, looper and tuner.** Mixer faders, mute, pan, master and
  mono/stereo. The drum machine has 56 grooves and 4 metronomes, with tempo, tap
  tempo and volume. The looper has record/dub, play, stop, undo, clear, song
  slots and drum sync. The tuner shows the note the pedal detects, with its
  reference pitch (430–445 Hz) and silent tuning.

  ![Mixer](docs/screenshots/mixer.png)

  | Drum machine | Looper |
  |---|---|
  | ![Drum machine](docs/screenshots/drum-machine.png) | ![Looper](docs/screenshots/looper.png) |

  ![Tuner](docs/screenshots/tuner.png)
- **AI presets.** Describe a sound ("Billie Jean bass, dry studio punch") and
  get several variants built from the pedal's own models, IRs and captures. It
  runs Claude through the Claude Code CLI already signed in on the Mac (no API
  key). Every variant is checked like `p2 apply` would (models, ranges, every
  parameter given, no near-silent levels) and saved as JSON; nothing is written
  to the pedal until you apply one.
- **Global settings.** Cabsim, Global EQ, input gain and the EFX section
  (compressor, EQ, reverb).
- **Safe by design.** Optional per-preset locks, unsaved-change prompts (also
  when the preset is changed on the pedal itself), an automatic snapshot before
  every write, and full backups. The tool never sends firmware, factory-reset or
  restore commands.
- **English and Spanish**, **light and dark** appearance (or follow the system).

  ![Light appearance](docs/screenshots/editor-light.png)

## Install

Requires macOS 15+, Node.js 20+ and Xcode command-line tools.

```sh
npm install && npm run build
ln -s "$PWD/bin/p2" ~/.local/bin/p2     # the CLI
gui/build-app.sh                        # builds and installs ~/Applications/P-Squared.app
ble/install.sh                          # optional: Bluetooth helper (~/.local/lib/p2/p2-ble)
npm test                                # tests against a simulated pedal
```

The pedal is used over USB when plugged in, otherwise over Bluetooth if the
helper is installed. Force one with `--usb` / `--ble` or
`P2_TRANSPORT=usb|ble|auto`. Bluetooth works the same, only slower (about 1 s per
command). The first time, macOS asks for Bluetooth permission for `p2-ble`.

Prime Studio and the Prime app must be closed while P-Squared or `p2` use the
pedal, because they share the same connection.

## Android

`p2` also runs on an Android phone, in [Termux](https://termux.dev). The small
**P2 Bridge** app (`android/bridge`) owns the USB and Bluetooth connections to the pedal
(Android only allows that through its own APIs). It serves a local socket on
127.0.0.1 that only accepts the pairing code shown in the app.

```sh
android/deploy.sh          # on the Mac: builds the app and the CLI, installs them over adb
```

On the phone, in Termux (install Termux and Termux:API from F-Droid or GitHub):

```sh
termux-setup-storage                               # once
bash ~/storage/downloads/p2/termux-install.sh      # installs Node and p2
p2 android pair            # after tapping Copy in P2 Bridge (or: p2 android pair <code>)
p2 info · p2 list · p2 get 10D
```

USB needs an OTG cable or adapter. Without one, the bridge uses Bluetooth. The app
is built with the SDK tools directly (`android/build.sh`, no Gradle). It needs
an Android SDK with platform 35 and JDK 17+.

## Command line

Presets are named as on the pedal: bank 0–19 plus letter A–D (`10D`), or by
index (`#44`). Add `--json` to any command for machine-readable output.

```sh
p2 list                              # preset names
p2 get 10D --json                    # one preset's chain and parameters
p2 set 10D reverb decay 35 --select  # edit the active preset (heard, not saved)
p2 save 10D                          # store it
p2 apply 10D preset.json --save      # make a preset match a JSON description
p2 copy 5A 10D                       # copy a whole preset, IRs included
p2 global geq 100 -1.5               # global settings
p2 mixer usb -3 · p2 mixer vocal mute · p2 mixer master stereo
p2 drum play · p2 drum pattern rock02 · p2 drum bpm 96
p2 looper rec · p2 looper play · p2 looper save 3 "Intro"
p2 tuner live · p2 tuner ref 442 · p2 tuner mute off
p2 ai "Billie Jean bass, dry 80s studio" --instrument bass   # AI presets, saved to presets-ai/
p2 ai "more bite, less low end" --from 10D                  # edit an existing preset
p2 file put gir 9 cab.wav            # upload an IR
p2 backup --files                    # all presets to JSON, plus every IR/GNR
p2 restore 10D backups/<date>/p2-backup.json
```

Edits apply to the pedal's active preset (`--select` activates it first). Run
`p2 help` for the full list.

### Write protection

Optional, in `~/.config/p2-editor/config.json` (`p2 config` shows it):

```json
{ "protected": ["19A", "19B", "19C", "19D"],
  "files": { "protected": ["gir:1"] } }
```

`protected` presets are never written. An optional `writable` list allows only
those. `p2 lock` / `p2 unlock` change the list, and so does the lock icon in the app.
`files` does the same for IR/GNR slots (`gir:1` … `entire:10`).

## How it works

The pedal speaks a small packet protocol (`AA 55`, length, command, payload,
CRC-16) over USB HID or a Bluetooth LE serial channel. It is documented in
[docs/protocol.md](docs/protocol.md). The CLI only sends commands
from an explicit allow-list. The app talks to `p2 serve` (one JSON request per
line), so both share the same checks.

`P2_TRANSPORT=sim` runs everything against a simulated pedal with made-up presets.
The screenshots were taken that way.

What writing or patching the pedal's firmware would take (image format, update
path, costs, open questions) is studied in [docs/firmware.md](docs/firmware.md).

## Notice

A personal, unofficial interoperability project. It is not affiliated with or
endorsed by Mooer, and it contains no code or assets from Mooer. Use it at your
own risk, and keep a backup (`p2 backup --files`, `p2 device-backup`).

## License

[MIT](LICENSE). Mooer, Prime and the names of the pedal's models are
trademarks of their respective owners and are used only to describe compatibility.
