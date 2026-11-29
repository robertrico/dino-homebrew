# dino_serial on perfboard: two routed mocks, 2026-11-27

Copies; `dino_serial.kicad_pcb` is untouched. Placed by search, routed by Freerouting 2.5.0,
0.4 mm tracks standing in for 26 AWG wire. Plans for hand wiring, not built.

- `dino_serial_perf_front.kicad_pcb`: every part on the front. Short strobes and address.
- `dino_serial_perf_back.kicad_pcb`: every part on the back, '245 in line with the bus. Short bus.

## Board (Rico, 2026-11-27, photo IMG_2538)

42 x 30 holes. Columns left to right `A`-`Z` then `a`-`p` (the board prints A-P twice; the second
set is lower case here). Rows top to bottom `A`-`Z` then `1`-`4`. The female header covers rows 1-4
of columns `Q`-`p`; nothing may use those holes. Edge pin 1 is in column `p`, pin 25 in column `R`;
pin n+25 is behind pin n. Each pin has one contact point at the top of the header block, reached
from row `Z`. Hole names below are column then row, e.g. `hW` = column h, row W.

## Rules, checked on both boards

| Rule | front | back |
|---|---|---|
| Unconnected (KiCad DRC) | 0 | 0 |
| Clearance errors, shorts (KiCad DRC, all severities) | 0 | 0 |
| Wire under an IC or the can, either side | 0 mm | 0 mm |
| Wire or hole in the header block | 0 | 0 |
| Wire between two adjacent pins | not possible (0.3 mm clearance) | same |
| Hops through the board, all on free holes | 29 | 16 |
| Wire front / back, mm | 1015 / 1359 | 1192 / 1228 |

## Lengths, mm

| Wire | front | back |
|---|---|---|
| Read strobe | 15 | 112 |
| A0 | 28 | 88 |
| A1 | 26 | 87 |
| A2 | 24 | 86 |
| Write strobe | 21 | 80 |
| UART select | 71 | 102 |
| Card select | 93 | 123 |
| Reset | 97 | 60 |
| Can to UART clock | 10 | 26 |
| Bus W0-W7 | 51-85 | 10-10 |
| UART data SD0-SD7 | 19-19 | 11-11 |
| M11-M13 | 51-59 | 80-96 |
| Interrupt out / IRQ | 145 / 64 | 119 / 62 |

## front: placement

| Part | What | Pin 1 in hole | KiCad angle | Side |
|---|---|---|---|---|
| U103 | 16550 UART | `hE` | 0 | front |
| U102 | 74LS245 | `XB` | 0 | front |
| U101 | 74LS138 | `RO` | 0 | front |
| U104 | 7406 | `HP` | 0 | front |
| Y1 | 3.6864 MHz can | `bU` | 0 | front |
| J1 | FTDI header | `LC` | 90 | front |
| C1 | 0.1 uF UART | `nC` | 180 | front |
| C2 | 0.1 uF '245 | `cB` | 270 | front |
| C3 | 0.1 uF '138 | `UM` | 180 | front |
| C4 | 0.1 uF 7406 | `KN` | 180 | front |

## front: every net

| Net | Joins | Front mm | Back mm | Hops through the board at hole |
|---|---|---|---|---|
| GND | C1.2 C2.2 C3.2 C4.2 J1.1 J2.16 J2.17 J2.26 J2.44 J2.50 J2.7 U101.5 U101.8 U102.10 U103.19 U103.20 U103.22 U103.25 U104.11 U104.13 U104.3 U104.5 U104.7 U104.9 Y1.4 | 153 | 244 | `YY` `pW` `cM` |
| +5V | C1.1 C2.1 C3.1 C4.1 J2.2 J2.25 J2.27 J2.49 U101.16 U101.6 U102.20 U103.12 U103.13 U103.36 U103.37 U103.38 U103.39 U103.40 U104.14 Y1.1 Y1.8 | 134 | 147 | `oZ` `dP` `SZ` |
| INTR | U103.30 U104.1 | 60 | 85 | `cC` |
| SERDIR | U102.1 U103.23 | 98 | 0 | - |
| RESET_B | J2.6 U103.35 | 27 | 70 | `jZ` `lD` |
| ~{IO_SEL} | J2.3 U101.4 | 11 | 82 | `lZ` `QQ` |
| W0 | J2.8 U102.2 | 36 | 49 | `XT` |
| W1 | J2.9 U102.3 | 23 | 56 | `ZX` |
| W2 | J2.10 U102.4 | 18 | 56 | `aX` |
| ~{SER_SEL} | U101.14 U102.19 U103.14 | 34 | 37 | `aQ` |
| W3 | J2.11 U102.5 | 12 | 56 | `bY` |
| RXD | J1.4 U103.11 | 28 | 39 | `WO` |
| SIN | J1.3 U103.10 | 32 | 35 | `VM` |
| W5 | J2.13 U102.7 | 17 | 49 | `aY` `VH` |
| ~{IRQ} | J2.18 U104.2 | 64 | 0 | - |
| W4 | J2.12 U102.6 | 7 | 55 | `cZ` |
| M12 | J2.40 U101.2 | 23 | 37 | `WX` `PP` `PX` |
| W6 | J2.14 U102.8 | 18 | 38 | `aV` |
| M13 | J2.41 U101.3 | 16 | 36 | `QZ` `WZ` |
| W7 | J2.15 U102.9 | 19 | 32 | `aU` |
| M11 | J2.39 U101.1 | 0 | 51 | - |
| M0 | J2.28 U103.28 | 0 | 28 | - |
| M1 | J2.29 U103.27 | 0 | 26 | - |
| M2 | J2.30 U103.26 | 0 | 25 | - |
| ~{IO_WR} | J2.5 U103.18 | 10 | 10 | `iY` |
| SD7 | U102.11 U103.8 | 19 | 0 | - |
| SD6 | U102.12 U103.7 | 19 | 0 | - |
| SD5 | U102.13 U103.6 | 19 | 0 | - |
| SD4 | U102.14 U103.5 | 19 | 0 | - |
| SD3 | U102.15 U103.4 | 19 | 0 | - |
| SD2 | U102.16 U103.3 | 19 | 0 | - |
| SD1 | U102.17 U103.2 | 19 | 0 | - |
| SD0 | U102.18 U103.1 | 19 | 0 | - |
| ~{BAUDOUT} | U103.15 U103.9 | 0 | 16 | - |
| ~{IO_RD_Q} | J2.4 U103.21 | 15 | 0 | - |
| XIN | U103.16 Y1.5 | 10 | 0 | - |

## back: placement

| Part | What | Pin 1 in hole | KiCad angle | Side |
|---|---|---|---|---|
| U103 | 16550 UART | `iP` | 90 | back |
| U102 | 74LS245 | `jW` | 90 | back |
| U101 | 74LS138 | `JB` | 180 | back |
| U104 | 7406 | `DX` | 0 | back |
| Y1 | 3.6864 MHz can | `RU` | 0 | back |
| J1 | FTDI header | `AO` | 0 | back |
| C1 | 0.1 uF UART | `kJ` | 270 | front |
| C2 | 0.1 uF '245 | `lT` | 270 | front |
| C3 | 0.1 uF '138 | `EB` | 270 | front |
| C4 | 0.1 uF 7406 | `GZ` | 180 | front |

## back: every net

| Net | Joins | Front mm | Back mm | Hops through the board at hole |
|---|---|---|---|---|
| GND | C1.2 C2.2 C3.2 C4.2 J1.1 J2.16 J2.17 J2.26 J2.44 J2.50 J2.7 U101.5 U101.8 U102.10 U103.19 U103.20 U103.22 U103.25 U104.11 U104.13 U104.3 U104.5 U104.7 U104.9 Y1.4 | 220 | 237 | `KG` `pM` |
| +5V | C1.1 C2.1 C3.1 C4.1 J2.2 J2.25 J2.27 J2.49 U101.16 U101.6 U102.20 U103.12 U103.13 U103.36 U103.37 U103.38 U103.39 U103.40 U104.14 Y1.1 Y1.8 | 202 | 133 | `NG` `lQ` `XR` `oZ` |
| ~{IO_SEL} | J2.3 U101.4 | 123 | 0 | - |
| INTR | U103.30 U104.1 | 56 | 63 | `KH` |
| ~{IO_RD_Q} | J2.4 U103.21 | 94 | 19 | `MJ` `MR` |
| ~{SER_SEL} | U101.14 U102.19 U103.14 | 96 | 6 | `VR` |
| M11 | J2.39 U101.1 | 12 | 84 | `OB` |
| M0 | J2.28 U103.28 | 14 | 74 | `bH` |
| M1 | J2.29 U103.27 | 5 | 82 | `XI` |
| SERDIR | U102.1 U103.23 | 0 | 86 | - |
| M2 | J2.30 U103.26 | 0 | 86 | - |
| M12 | J2.40 U101.2 | 0 | 85 | - |
| M13 | J2.41 U101.3 | 0 | 80 | - |
| ~{IO_WR} | J2.5 U103.18 | 75 | 5 | `RR` |
| SIN | J1.3 U103.10 | 69 | 0 | - |
| RXD | J1.4 U103.11 | 67 | 0 | - |
| ~{IRQ} | J2.18 U104.2 | 63 | 0 | - |
| RESET_B | J2.6 U103.35 | 2 | 58 | `kZ` |
| XIN | U103.16 Y1.5 | 11 | 15 | `WT` |
| ~{BAUDOUT} | U103.15 U103.9 | 0 | 25 | - |
| SD7 | U102.11 U103.8 | 0 | 11 | - |
| SD6 | U102.12 U103.7 | 0 | 11 | - |
| SD5 | U102.13 U103.6 | 0 | 11 | - |
| SD4 | U102.14 U103.5 | 0 | 11 | - |
| SD3 | U102.15 U103.4 | 0 | 11 | - |
| SD2 | U102.16 U103.3 | 0 | 11 | - |
| SD1 | U102.17 U103.2 | 0 | 11 | - |
| SD0 | U102.18 U103.1 | 0 | 11 | - |
| W0 | J2.8 U102.2 | 10 | 0 | - |
| W1 | J2.9 U102.3 | 10 | 0 | - |
| W2 | J2.10 U102.4 | 10 | 0 | - |
| W3 | J2.11 U102.5 | 10 | 0 | - |
| W4 | J2.12 U102.6 | 10 | 0 | - |
| W5 | J2.13 U102.7 | 10 | 0 | - |
| W6 | J2.14 U102.8 | 10 | 0 | - |
| W7 | J2.15 U102.9 | 10 | 0 | - |
