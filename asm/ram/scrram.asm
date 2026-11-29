; scrram.asm -- which leg loses 0xFF: this program's write, or its read?
;
;   run:   python3 .git/sdd/tools/uart_witness.py scrram
;
; 2026-11-27. looptab (a RAM program, LDAI/STA/LDA with absolute addresses)
; sent 0xFF through the 16550 in loopback and read 0x00 13 times of 18,
; every other byte right. `scr` (the monitor's own W and D, from ROM) wrote
; 0xFF to the scratch register and read it back 300 times with 0 wrong. So
; the card's parallel path carries 0xFF for the monitor. Either the serial
; loop loses it, or a RAM program's STA / LDA does. This uses the scratch
; register, 0x4807, so no serial is involved, and splits the two legs:
;
;   part 1  the HOST writes 0xFF to SCR with the monitor's W before G.
;           16 x LDA SCR -> 0x8400+n.          wrong here = this LDA's read.
;   part 2  16 x (STA SCR <- 0x00, STA SCR <- 0xFF, LDA SCR -> 0x8420+n).
;           wrong here with part 1 clean = this STA's write of 0xFF.
;   part 3  the same with 0x7F -> 0x8440+n.    the control: want 16 x 0x7F.
;
; The last thing written to SCR is 0x7F; the host reads it with D as well.

SCR:      .equ  0x4807

          .org  0x8100
          LDA   SCR             ; part 1, read 0
          STA   0x8400
          LDA   SCR             ; part 1, read 1
          STA   0x8401
          LDA   SCR             ; part 1, read 2
          STA   0x8402
          LDA   SCR             ; part 1, read 3
          STA   0x8403
          LDA   SCR             ; part 1, read 4
          STA   0x8404
          LDA   SCR             ; part 1, read 5
          STA   0x8405
          LDA   SCR             ; part 1, read 6
          STA   0x8406
          LDA   SCR             ; part 1, read 7
          STA   0x8407
          LDA   SCR             ; part 1, read 8
          STA   0x8408
          LDA   SCR             ; part 1, read 9
          STA   0x8409
          LDA   SCR             ; part 1, read 10
          STA   0x840A
          LDA   SCR             ; part 1, read 11
          STA   0x840B
          LDA   SCR             ; part 1, read 12
          STA   0x840C
          LDA   SCR             ; part 1, read 13
          STA   0x840D
          LDA   SCR             ; part 1, read 14
          STA   0x840E
          LDA   SCR             ; part 1, read 15
          STA   0x840F
          LDAI  0x00            ; part 2, pass 0
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8420
          LDAI  0x00            ; part 2, pass 1
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8421
          LDAI  0x00            ; part 2, pass 2
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8422
          LDAI  0x00            ; part 2, pass 3
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8423
          LDAI  0x00            ; part 2, pass 4
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8424
          LDAI  0x00            ; part 2, pass 5
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8425
          LDAI  0x00            ; part 2, pass 6
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8426
          LDAI  0x00            ; part 2, pass 7
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8427
          LDAI  0x00            ; part 2, pass 8
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8428
          LDAI  0x00            ; part 2, pass 9
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8429
          LDAI  0x00            ; part 2, pass 10
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x842A
          LDAI  0x00            ; part 2, pass 11
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x842B
          LDAI  0x00            ; part 2, pass 12
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x842C
          LDAI  0x00            ; part 2, pass 13
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x842D
          LDAI  0x00            ; part 2, pass 14
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x842E
          LDAI  0x00            ; part 2, pass 15
          STA   SCR
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x842F
          LDAI  0x00            ; part 3, pass 0
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8440
          LDAI  0x00            ; part 3, pass 1
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8441
          LDAI  0x00            ; part 3, pass 2
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8442
          LDAI  0x00            ; part 3, pass 3
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8443
          LDAI  0x00            ; part 3, pass 4
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8444
          LDAI  0x00            ; part 3, pass 5
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8445
          LDAI  0x00            ; part 3, pass 6
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8446
          LDAI  0x00            ; part 3, pass 7
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8447
          LDAI  0x00            ; part 3, pass 8
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8448
          LDAI  0x00            ; part 3, pass 9
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x8449
          LDAI  0x00            ; part 3, pass 10
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x844A
          LDAI  0x00            ; part 3, pass 11
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x844B
          LDAI  0x00            ; part 3, pass 12
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x844C
          LDAI  0x00            ; part 3, pass 13
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x844D
          LDAI  0x00            ; part 3, pass 14
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x844E
          LDAI  0x00            ; part 3, pass 15
          STA   SCR
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x844F
          RET
