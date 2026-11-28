# Mooer Prime P2 protocol (firmware V2.5.0)

Notes from studying how Prime Studio for P2 and the Prime app talk to the pedal,
checked against a real unit. For personal use and interoperability.

## Transport

- USB vendor `0x34DB` (Mooer), product `0x0002` ("Prime P2"). Besides USB audio
  the pedal exposes a generic HID interface (usage page 1) with no report IDs and
  1024-byte input and output reports. It is not a MIDI device.
- Each output report starts with one byte holding the useful length, followed by
  the packet bytes. A packet longer than 1023 bytes is split across reports.
- Input reports are padded: look for the packet header in the stream and
  validate the CRC.
- Only one program can use the HID interface at a time, so Prime Studio and the
  Prime app must be closed. The CLI checks this on start.

## Bluetooth LE

The P2 advertises over BLE with its Bluetooth name (the one stored in the global
settings) and service `1000`. The data channel:

| Service | Characteristic | Properties | Use |
|---|---|---|---|
| `FFF0` | `FFF1` | write, notify | write packets (`FFF3` works too) |
| `FFF0` | `FFF2` | read, notify | replies and notifications from the pedal |
| `FFF0` | `FFF3` | write | alternative write |

- Packets are exactly the same as over USB (`AA 55 …`), without the length byte
  of the HID reports.
- The link takes 20 bytes per write (ATT MTU 23). Longer packets are split into
  20-byte writes and the pedal reassembles them. A single "long" write of more
  than 20 bytes is lost: macOS reports 512, but the pedal ignores it.
- Replies arrive split across `FFF2` notifications. The packet reader (find
  `AA 55`, validate the CRC) reassembles them as it does over USB.
- Verified: reads, dumping all 80 presets (identical to USB, ~10 s), downloading
  an IR (identical), switching presets, editing and saving.
- Implementation: `ble/` (`p2-ble`, CoreBluetooth). It relaunches itself,
  disclaiming its parent process's "responsibility", so macOS asks for Bluetooth
  permission on its behalf (with its own `NSBluetoothAlwaysUsageDescription`)
  instead of the app that launched it.

## Packet

```
AA 55 | len (u16 LE) | command (u8) | data… | crc (u16, high byte first)
```

- `len` = 1 + data length (it counts the command byte).
- CRC-16, polynomial 0x1021, MSB first, initial value 0, final XOR 0xFFFF,
  computed over `len`, the command and the data (not the AA 55 header).
- The pedal replies with a packet whose command code is usually different from
  the request's (table below). It also sends unsolicited packets when something
  is changed on the pedal (preset switch, parameters…).

## Verified read commands

| Request | Data | Reply | Contents |
|---|---|---|---|
| `0x91` | — | `0x92` | Heartbeat / connection check |
| `0xC3` | — | `0xC4` | Device information (below) |
| `0x29` | first, last (indices 1–80, max 20) | `0x2A` | Preset names |
| `0x21` | index (1–80) | `0x22` | Whole preset: chain and parameters |
| `0x11` | — | `0x12` | Global settings and active preset |
| `0x2B` | — | `0x2C` | 11 bytes, one per module type (meaning unconfirmed) |
| `0x65` | type, first (u16), last (u16) | `0x66` | User files and other lists (below) |

Reading a preset with `0x21` does not change the active preset (checked).

No reply in V2.5.0: `0x81` (raw preset), `0x82` (settings), `0x89` (IR name).
With index 0, or a range starting at 0, `0x21`/`0x29` return a single `00` byte.

### Preset numbering

The P2 has 20 banks numbered **0 to 19** with 4 presets each (A–D), as the manual
says. On the wire a preset is an index 1–80:

```
index = bank × 4 + letter (A=0 … D=3) + 1        19A = 77, 10D = 44
```

### Device information (`0xC4`)

| Bytes | Field |
|---|---|
| 0–31 | Name ("PrimeP2") |
| 32 | `A` = application (any other value = bootloader) |
| 33 | Firmware type: 1 electric guitar, 2 bass, 3 acoustic |
| 34–40 | Version ("V2.5.0") |
| 41–46 | Counts: ?, presets (80), GIR slots (10), GNR slots (10), drum patterns (60), loops (10) |

### Names (`0x2A`)

`first, last`, then one 20-byte name (ASCII, zero-padded) per preset.

### Preset (`0x22`)

```
index (u8) | name (20 bytes)
20 × [ position (u8) | type (u8) | nbytes (u8) | nbytes/2 u16 LE values ]
5 user-file sections: n (u8), n × [ position (u8) | name (50 bytes) ]
```

- The 20 entries are the chain slots, in signal order. An empty slot has type 0
  and length 0. A type can appear more than once (e.g. two Dyna blocks).
- The first two values of every module are `[enabled (0/1), model]`. The rest are
  the model's parameters, in the order the pedal shows them.
- Model 200 = user file (GIR for Cab, GNR for Drive/Pre-Amp/Entire). Its name is
  in the matching file section, keyed by the module's position in the chain.
- Order of the 5 sections: GIR, GNR preamp, GNR entire, guitar sim, GNR drive.
- EQ always takes 15 parameters, even though "5 Bands EQ" only uses the first ones.

Module types:

| Type | Module | Models |
|---|---|---|
| 1 | Drive | 29 (Pure Boost, Flex Boost, Tube DR, 808…) |
| 2 | Pre-Amp | 62 (65 US DLX … BASSER CRUNCH) |
| 3 | Cab | 65 (Regal Tone 110 … Akuila 121) |
| 4 | Dyna | Red Comp, Yellow Comp, Noise Killer, Intel Reducer |
| 5 | Filter | Touch Wah, Auto Wah, Q-Filter |
| 6 | Mod | 14 (Phaser … Slow Gear) |
| 7 | Delay | Digital, Analog, Real Echo, Tape, Mod, Reverse, Ping Pong, Crystal, Rainbow |
| 8 | Reverb | Room, Hall, Plate, Spring, Mod, Shimmer |
| 9 | EQ | 5 Bands EQ, Custom EQ |
| 10 | Guitar Sim | acoustic firmware only |
| 11 | Entire Amp | its own 26 models (55 US TD … Cali BLD DS) |

The full lists are in `src/models.ts`. Cross-check: a factory preset using Pre-Amp
36 = Mark V DS comes with Cab 4 = Mark 112. Where Prime Studio and the Prime app
disagree, the app wins: Cab 2 is "Sonic 112", and Entire Amp has its own models
rather than the Pre-Amp list.

### Parameters

Each type always takes the same number of u16 slots after `[enabled, model]`:
Drive 3, Pre-Amp 6, Cab 3, Dyna 4, Filter 4, Mod 4, Delay 5, Reverb 4, EQ 15,
Entire 6. The first N are the model's parameters; the rest is padding.

A raw value turns into what the pedal shows in one of two ways:

- **value**: the number is the value itself. This is the usual case (0–100 knobs)
  and also Delay Time (40–2500 ms), Reverb Pre Delay (0–200 ms), Custom EQ
  frequencies and Low/High Cut (20–600 Hz and 2000–20000 Hz; 0 = OFF).
- **index**: a position on a scale, `shown = min + raw × step`. EQ gains
  (−16…+16 dB, step 0.5: 32 = 0 dB), Custom EQ Q (0.2…10, step 0.1: 8 = 1.0) and
  Pitch Shift pitch (−12…+12, step 0.1; checked against the app's screen: raw
  70 = −5.0; a newly added Pitch Shift gets 189 = +6.9 from the firmware).

Names per model (full table in `src/params.ts`):

| Module | Parameters |
|---|---|
| Drive (all) | Gain, Tone, Vol |
| Pre-Amp and Entire Amp | Gain, Bass, Mid, Treble, Presence, Master |
| Cab (all, GIR too) | Gain, Low Cut, High Cut |
| Dyna | Red Comp: Sensitivity, Level · Yellow Comp: Attack, Ratio, Threshold, Level · Noise Killer: Threshold, Level · Intel Reducer: Threshold, Depth, Level |
| Filter | Touch Wah: Attack, Peak, Sensitivity, Level · Auto Wah: Rate, Peak, Range, Level · Q-Filter: Rate, Q, Mix |
| Mod | Phaser/Step Phaser: Rate, Level, Depth · Flanger/Jet Flanger: Rate, Mix, Feedback · Tremolo/Stutter/Vibrato/Rotary/Ring: Rate, Mix, Tone · Pitch Shift: Mix, Tone, Pitch · Ana/Tri Chorus: Rate, Mix, Tone, Depth · Lofi: Sample, Mix, Bit · Slow Gear: Rise, Level |
| Delay | Level, Feedback, Time (+ Depth, Rate on Crystal and Rainbow) |
| Reverb (all) | Pre Delay, Level, Decay, Tone |
| EQ | 5 Bands EQ: 100Hz, 250Hz, 630Hz, 1.6kHz, 4kHz (dB), Level · Custom EQ: 4 × (Gain, Freq, Q), Low Cut, High Cut, Level |

Custom EQ bands: 40–600, 200–2000, 600–7000 and 1500–20000 Hz.

Source: the Prime app for Android (official APK V4.0.0 from mooeraudio.com),
analysed with blutter. There every model declares its parameter list with its
scale, and moving a slider sends the pedal the integer from that parameter's
list of values.

### Global settings (`0x12`, 98 bytes)

Same layout for reading (`0x11` → `0x12`) and writing (`0x13` → `0x14 [01]`).
16-bit values are little-endian.

| Byte(s) | Setting | Scale |
|---|---|---|
| 0 | Active preset | index 1–80 |
| 1 | Cabsim | 0/1 |
| 2–5 | Global EQ 100 / 350 / 1800 / 4000 Hz | raw × 0.5 − 12 dB (24 = 0 dB) |
| 6 | Input Gain | position in the list −∞, −60, −45, −35, −30, −25, −20, −10, −5, 0, 0.5 … 6.0 dB |
| 7 | Sleep | |
| 8–27 | Bluetooth name | ASCII |
| 28 / 29 | Mixer, Bluetooth: mute / fader | 0/1, see "fader" below |
| 30 / 31 | Mixer, USB (USB OTG output): mute / fader | 0/1, fader |
| 32 / 33 | Mixer, Instrument: mute / fader | 0/1, fader |
| 34 / 35 | Master: mute / L-R fader link | 0/1 |
| 36 / 37 | Master: L fader / R fader | fader |
| 38 | Output | 0 mono, 1 stereo (the R fader and pans only apply in stereo) |
| 39 | Drum machine: volume | 0–100 |
| 40–41 | Drum machine: tempo | u16, 40–260 BPM |
| 42 | Drum machine: pattern | 0–59 (shown +1; 57–60 are metronomes) |
| 43 | Tuner: reference A | 0–15 = 430–445 Hz (10 = 440) |
| 44 | Tuner: silent tuning (output muted on the tuner page) | 0/1 |
| 45 | Looper: sync with the drum machine | 0/1 |
| 46 | Looper: volume | 0–100 |
| 47 | Looper: selected song | 1–10 |
| 48 | Global EQ on | 0/1 |
| 50 / 51 | Mixer, Vocal (TRRS jack microphone): mute / fader | 0/1, fader |
| 52 / 54 / 56 | EFX Comp: on / Level / Sensitivity | 0/1, 0–100, 0–100 |
| 58 / 60 / 62 / 64 | EFX EQ: on / Low / Mid / High | 0/1, raw × 0.5 − 12 dB |
| 66 / 68 / 70 / 72 | EFX Reverb: on / Mix / Decay / Tone | 0/1, 0–100 |
| 74 | Display | |
| 75 | Wireless footswitch | |
| 76–87 | Other | unidentified |
| 88–91 | Pan of Vocal, Bluetooth, USB and Instrument | 0–100 (50 = centre, 0 = left) |
| 92–97 | Other | unidentified |

"Fader": raw 0–72 → raw × 0.5 − 30 dB (60 = 0 dB, 72 = +6 dB), like the sliders
on the app's Mixer page. The mixer has no commands of its own: the app changes
these bytes and resends the whole block with `0x13`. It does the same for the
drum tempo, pattern and volume and for the looper settings.

The EFX effects are the ones on the app's "EFX" screen (global effects).

### User files: IRs (GIR) and captures (GNR)

Types: 1 GIR, 2 GNR Drive, 3 GNR Pre-Amp, 4 GNR Entire; 10 slots each.

| Command | Data | Reply | Effect |
|---|---|---|---|
| `0x65` | type, first slot (u16), last (u16) | `0x66` | List: 59-byte records (type, slot u16, used, ?, name[50], 4 bytes) |
| `0x63` | type, slot (u16), frame (u32) | `0x64` | Download: [type, slot u16, status, total u32, frame u32, len u16, data]; frame 0 = name, then data (400 bytes per frame) |
| `0x61` | type, slot (u16), total (u32), frame (u32), len (u16), data | `0x62 [status]` | Upload: frame 0 = name (ASCII, ≤ 50), then 400-byte chunks; replaces whatever was there |
| `0x67` | type, slot (u16), 1, name | `0x68` (byte 3 = 1) | Delete |

- A stored IR is 1024 float32 LE values (4096 bytes). From a WAV it is made as
  the official tools do: left channel at 44.1 kHz, first 1024 samples. Some files
  (most GNRs, some GIRs) are 10240 bytes, and some GNR Entire files 512 bytes.
- There is no rename command: `p2 file rename` downloads the file, deletes it,
  uploads it with the new name and checks that the data matches.
- Verified on two test slots: uploading a WAV, uploading a downloaded file (byte
  for byte identical), renaming and deleting, without touching other slots or
  the presets.
- Saved presets keep their own copy of the file (model 200), so deleting a slot
  should not affect them (not tested with a preset that uses it).

The same `0x65` command returns two more lists (read-only):

- Type 7: the drum machine's 60 patterns, in 59-byte records like the ones above
  (POP01 … WORLD16, METRONOME01–04).
- Type 6: the looper's 10 songs, in 29-byte records: type, slot, 7 unidentified
  bytes and name[20] ("no record" when empty).

### Full device backup (`0xA3`)

`0xA3 [0, 0]` → `0xA4 [total u16]`; then `0xA3 [n u16]` → `0xA4 [n u16, len u16,
data]` for n = 1…total. A typical backup is several hundred frames (around
400 KB, ~15 s). It holds presets, global settings and the IRs/GNRs with their
names, split into 500-byte blocks with a header. `p2 device-backup` stores it
with the same 128-byte header as Prime Studio (name, version, frame count).
Restoring it (`0xA5`) stays blocked.

## Write commands

Verified on a test preset. They all act on the **active preset** (the one
selected on the pedal):

| Command | Data | Reply | Effect |
|---|---|---|---|
| `0x23` | position | `0x24` + record | Reads one module of the active preset (read-only) |
| `0x25` | module record `[position, type, nbytes, u16 values…]` | `0x26 [01]` | Rewrites the module at that position in the edit buffer |
| `0x2F` | index, name (20 bytes) | `0x30 [01]` | Stores the active preset at that index (can be another one: "save as") |

- Saving to another index copies the whole active preset (embedded IRs
  included) and the active preset does not change. `p2 copy` relies on this.
- `0x25` uses exactly the same record format as the `0x22` read: changing a
  parameter means rewriting the module's whole record.
- Without `0x2F`, changes stay in the edit buffer only. `0x21` on the active
  preset returns the edit buffer, not what is stored.
- To change the active preset, see `0x13` below.

### Chain actions (`0x2D`)

`0x2D [seq, action, …]`, reply `0x2E [seq, 01]`:

| Action | Data after seq | seq range (as the app uses) | Effect |
|---|---|---|---|
| 1 add | position, type, model | 0–49 | New module, **on**, with the model's default values |
| 2 change model | position, type, model | 100–149 | Another model at that position; turns it on and keeps the values |
| 3 remove | position | 50–99 | Removes the module; the following ones move up |
| 4 move | from, to | 150–200 | Moves the module |

- The app always adds at the first free position (compact chain 1…n).
- **If seq equals the previous action's seq, the pedal answers OK but does
  nothing** (it takes it for a retransmission). `p2` stores the last seq of each
  action in `.p2-state.json`, checks by reading back that the action happened,
  and if not, retries once with another seq.

### User files in presets (GIR / GNR)

- To pick the file in slot N (1–10), use model `100 + N − 1` when adding or
  changing a model (Cab → GIR, Drive → GNR drive, Pre-Amp → GNR preamp, Entire
  Amp → GNR entire). The edit buffer shows it that way (101 = slot 2).
- On save, the pedal **embeds** the file in the preset: the module becomes model
  200 and the name shows up in the file sections at the end of `0x22`.
- Embedded file names only come back in reads while the active preset is in
  **the same bank** (checked: with the active preset in one bank, the names show
  up there and are missing elsewhere, with nothing else changing). The name is
  needed to rebuild the module from a backup, so a complete backup has to visit
  the banks with files (`p2 backup` reports which ones are missing).

### Switching presets (`0x13`)

There is no dedicated command: the app rewrites the global settings. `0x13`
carries exactly the same 98-byte layout that `0x12` returns (the app reads and
writes the fields in the same order); reply `0x14 [01]`. `p2 select` resends the
values just read with only byte 0 changed, then checks that the other 97 bytes
did not move (if they did, it writes the originals back). Verified: switching
away and back left the global settings byte for byte identical.

### App screen (`0x41`)

`0x41 [page]` → `0x42 [01]`. The Prime app sends it when it opens a screen: 1
drum machine, 2 tuner, 3 looper, 6 tempo sync, and 0 when it closes one (the
pedal goes back to its preset screen). Page 3 shows the looper screen on the
pedal. Page 2 shows the tuner (see below); with silent tuning on (global byte
44), the output is muted until page 0 is set.

### Tuner (`0x45`)

On page 2 the pedal sends `0x45 [note, offset]` about seven times a second,
until another page is set, with or without signal. **It sends them over
Bluetooth only**: over USB it shows the tuner but sends nothing, whichever link
set the page. With a USB link, `p2` opens a second, listen-only Bluetooth link
for them.

- note: 0 no signal, then 1 B, 2 C, 3 C#, 4 D, 5 D#, 6 E, 7 F, 8 F#, 9 G,
  10 G#, 11 A, 12 A# (the Prime app's table);
- offset: 0–20, 10 in tune, about 5 cents a step (±50 cents). A note tuned
  up past +50 cents shows as the next note with a low offset.

Verified with a bass: open A gave note 11, open E note 6, and tuning a string
up moved the offset from below 10 to above it. Also verified: page 2 set over
USB, reports received over Bluetooth. `p2 tuner on|read|off` and
`p2 tuner live` use it; `p2 tuner ref` and `p2 tuner mute` set bytes 43 and 44.

### Drum machine and looper (live commands)

| Command | Data | Reply | Effect |
|---|---|---|---|
| `0x47` | state (u16): 1 playing, 0 stopped | `0x48 [00]` | Starts or stops the drum machine. The pedal sends `0x49` when it is changed from the footswitches |
| `0x4D` | action | `0x4E [status]` (expected) | Looper buttons: 1 record/dub, 2 stop, 3 undo, 4 clear, 5 play. The app also expects unsolicited `0x4E` and `0x51` (progress) |
| `0x4B` | 1, song, sync, name[20] | `0x4C` | Stores the recorded loop in a song slot. The app's other sub-actions: 2 rename, 3 delete, 4 move (not used) |
| `0x33` / `0x35` | — / tempo | `0x34` | Read / set the tempo (used by the app's tempo sync; `p2` changes the tempo through the global settings) |

- Drum start/stop verified by recording the pedal's USB audio: silence
  (−91 dB) while stopped, about −33 dB while playing.
- The looper action numbers come from the app's buttons (in order: record,
  pause, play, undo, clear). **Not verified yet:** the pedal sent no reply to
  `0x4D`, with or without page 3. Recording only starts once there is signal at
  the input, so the test needs a guitar playing.
- `p2 looper save` only writes to an empty song. Deleting songs (`0x4B` with 3)
  is not implemented.

## Commands the tool never sends

Firmware update and boot mode, file deletion outside user IR/GNR slots, factory
reset, system restore, lock and disconnect: `0x03 0x07 (no data) 0x2A 0x37 0x3C
0x3D 0x43 0x9D 0xA1 0xA5 0xAD 0xC1` (`0xA1` is the app's factory reset).
Uploading and deleting user files (`0x61`, `0x67`) is only allowed slot by slot
and as the configuration permits. Which presets can be written is decided by the
user's configuration (`p2 config`), not by the code. The code only lets out
commands from an allow-list (`src/device.ts`).
