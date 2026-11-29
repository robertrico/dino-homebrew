; ffdelay.asm -- does 0xFF read wrong only when it is read the instant it lands?
;
;   run:   python3 .git/sdd/tools/uart_witness.py ffdelay
;
; SERIAL_RX_A0, 2026-11-27. Where 0xFF has come back wrong, the program read
; RBR in the same breath as the LSR poll that showed data ready (looptab in
; loopback: 13 of 18; rxstream over the wire: 2 of 4). Where the bytes had
; been sitting in the FIFO for a second first (rxtab, rxmany) 0xFF was right
; about 130 times and wrong once. And plain registers at the same address
; 000 hold 0xFF (regmap, 192 of 192). So the suspect is no longer the bus or
; the address but the moment: a read that lands while the receiver is still
; handing the character over.
;
; MCR loopback, FIFO off, the line idling between bytes. Four phases of 200
; sends of 0xFF, each waited for and read once, differing only in how long
; the program waits between seeing data ready and reading:
;     a  no delay        b  about 0.1 ms      c  about 2 ms      d  no delay
; Result cells: 0x82E0+p = wrong reads in phase p (0..3), 0x82E4+p = the
; last wrong byte of that phase.

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
N:        .equ  0x82EF

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
          STA   SER_FCR         ; FIFO off
idle0:    LDA   SER_LSR         ; transmitter empty before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    LDAI  0x10
          STA   SER_MCR         ; loopback
          LDA   SER_RBR
          LDA   SER_RBR
; ---- phase a: no delay: read the instant LSR shows data ready
          MVI   0x82E0, 0x00
          MVI   0x82E4, 0x00
          MVI   N, 200
sa:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   ga
          JMP   sa
ga:       LDAI  0xFF
          STA   SER_THR
wa:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   ra
          JMP   wa
ra:
          LDA   SER_RBR
          CPI   0xFF
          JNZ   ba
          JMP   na
ba:       STA   0x82E4
          LDA   0x82E0
          INR
          STA   0x82E0
na:       LDA   N
          DCR
          STA   N
          JNZ   sa
; ---- phase b: about 0.1 ms after data ready
          MVI   0x82E1, 0x00
          MVI   0x82E5, 0x00
          MVI   N, 200
sb:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   gb
          JMP   sb
gb:       LDAI  0xFF
          STA   SER_THR
wb:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   rb
          JMP   wb
rb:
          LDAI  16             ; the delay: 16 x (DCR, JNZ)
dlb:      DCR
          JNZ   dlb
          LDA   SER_RBR
          CPI   0xFF
          JNZ   bb
          JMP   nb
bb:       STA   0x82E5
          LDA   0x82E1
          INR
          STA   0x82E1
nb:       LDA   N
          DCR
          STA   N
          JNZ   sb
; ---- phase c: about 2 ms after data ready
          MVI   0x82E2, 0x00
          MVI   0x82E6, 0x00
          MVI   N, 200
sc:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   gc
          JMP   sc
gc:       LDAI  0xFF
          STA   SER_THR
wc:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   rc
          JMP   wc
rc:
          LDAI  255             ; the delay: 255 x (DCR, JNZ)
dlc:      DCR
          JNZ   dlc
          LDA   SER_RBR
          CPI   0xFF
          JNZ   bc
          JMP   nc
bc:       STA   0x82E6
          LDA   0x82E2
          INR
          STA   0x82E2
nc:       LDA   N
          DCR
          STA   N
          JNZ   sc
; ---- phase d: no delay again: the first phase repeated
          MVI   0x82E3, 0x00
          MVI   0x82E7, 0x00
          MVI   N, 200
sd:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   gd
          JMP   sd
gd:       LDAI  0xFF
          STA   SER_THR
wd:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   rd
          JMP   wd
rd:
          LDA   SER_RBR
          CPI   0xFF
          JNZ   bd
          JMP   nd
bd:       STA   0x82E7
          LDA   0x82E3
          INR
          STA   0x82E3
nd:       LDA   N
          DCR
          STA   N
          JNZ   sd
idle2:    LDA   SER_LSR         ; transmitter empty before loopback goes off
          LDBI  0x40
          AND
          JNZ   idle3
          JMP   idle2
idle3:    LDAI  0x00
          STA   SER_MCR
          RET
