# Custom firmware: feasibility study

A first look at what writing or modifying the Prime P2 firmware would take.
Nothing here was tried on a pedal: this tool never sends firmware, boot or
reset commands (see [protocol.md](protocol.md)), and any experiment of this
kind belongs on a second, spare unit.

## What the firmware image looks like

Prime Studio ships the whole firmware for the P2 inside the app
(`resources/A0_V100.mr`, version V2.5.0). Looked at on the computer only:

- **Size:** 221,794,432 bytes.
- **Not encrypted.** The header is plain text (`Mooer_TAGPrime2`), and ARM Thumb
  code and readable strings appear throughout: a copyright line, the factory
  preset names, a log path (`3:/FIRMWARE/mooer.log`), the version.
- **Six sections**, each starting with a `Mooer_TAG` header (type, sizes, a
  version field):

  | Offset | Length | Byte entropy | Likely content |
  |---|---|---|---|
  | 0 | 128 | 1.3 | File header |
  | 128 | 44,544 | 5.4 | Small loader or table |
  | 44,672 | 1,535,488 | 6.8 | Main code |
  | 1,580,160 | 248,320 | 6.9 | Code (second processor or module) |
  | 1,828,480 | 895,488 | 4.2 | Data (tables, graphics) |
  | 2,723,968 | 219,070,464 | 5.5 | Resources: IRs, drum samples, models |

  So about 2.7 MB of code and about 219 MB of data.
- **No known operating system.** No Linux, U-Boot or RTOS names show up; it
  looks like Mooer's own bare-metal program, with no public documentation.
- **Chip unknown.** The image does not name it. It can be worked out from the
  code (vector table, peripheral addresses) or by opening a pedal.

## How the official tools install it

Prime Studio waits for the pedal to show up as a USB drive (it looks for a
`MOOER_P2.INI` file on it), copies the `.mr` file into its `FIRMWARE` folder and
lets the pedal flash itself. Having a separate update mode helps recovering a
unit after a bad image, but that is not guaranteed.

## Cost by ambition

Rough estimates for one experienced embedded developer; outsourced at about
€60–100 an hour.

| Option | Scope | Time | Outsourced |
|---|---|---|---|
| **Small patch** | Change texts, limits or one specific behaviour of the official firmware | 2–6 weeks | €8,000–25,000 |
| **New features on top of the official firmware** | New USB/MIDI commands, more looper or tuner control… | 2–4 months | €25,000–60,000 |
| **Firmware from scratch** | Drivers, screen, Bluetooth, USB audio and every amp and effect model | 1–3 years for a small team | €200,000 to over €1M |

Starting from scratch does not pay off: the expensive part is the sound
processing, and Mooer's models cannot be reused, so they would have to be
rebuilt, almost surely sounding worse.

Doing it as a personal project mostly costs time, plus some fixed costs:

- **A second P2** (about €250–300) to experiment on.
- **Tools** (about €50–400): an SWD/JTAG debugger, a logic analyser, maybe some
  soldering.
- **The risk of bricking** the test unit.

## Open questions

These three can more than double or halve the cost:

1. **The chip:** whether it has public documentation and tools.
2. **Signature:** whether the loader checks a signature or only a checksum.
   With a signature, patching could be impossible.
3. **The sound processor:** whether it runs on the same chip or on a separate
   one (the second code section hints at the latter).

The first two can be answered with a few hours of static analysis of the image
on the computer, without touching a pedal.

## Status

Kept as a plan for the future. Nothing beyond this analysis has been done.
