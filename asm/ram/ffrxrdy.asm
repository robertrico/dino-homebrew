; ffrxrdy.asm -- does the wrong first read need pin 29 (~RXRDY) to switch?
;
;   run:   python3 .git/sdd/tools/uart_witness.py ffrxrdy
;
; SERIAL_RX_A0, 2026-11-27. ffmark: when the first read of a looped 0xFF is
; wrong, it is 0x0A, the marker in IER at 001 (19 of 24; the rest are
; mixtures of 0xFF and 0x0A). The 16550 saw A0 as 1 during that read, and
; only that read: reads two to four were right 192 of 192. A second, new
; 16550 does the same (Rico). The one output that switches on that read and
; no other is ~RXRDY, pin 29, beside A0 on pin 28. Nothing is connected to
; pin 29; the suspicion is the edge itself, coupling across.
;
; The part can be told to keep that pin still. In FIFO mode 1 (FCR bit 3)
; ~RXRDY goes low only at the trigger level or on a time-out. With the
; trigger at 14 and every character read the moment it lands, it never
; goes low, so it never rises either. Four phases of 200 x 0xFF through
; loopback, each read once, at once:
;     a  FCR 0x00  FIFO off             pin 29 switches at every read
;     b  FCR 0x07  FIFO on, mode 0      pin 29 switches at every read
;     c  FCR 0xCF  FIFO on, mode 1, 14  pin 29 holds still
;     d  FCR 0x00  FIFO off again
; c clean where a, b and d are not = the edge on pin 29 is what moves A0.
; Result cells: 0x82E0+p = wrong reads in phase p, 0x82E4+p = the last one.

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
N:        .equ  0x82EF
MTRY:     .equ  0x82E8          ; writes of MCR that did not read back 0x10
MLAST:    .equ  0x82E9          ; what MCR read on the last miss

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
          STA   SER_FCR
idle0:    LDA   SER_LSR         ; transmitter empty before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    MVI   MTRY, 0x00
mset:     LDAI  0x10            ; loopback, and CHECK it took. 10:01 and 10:02
          STA   SER_MCR         ; on 11-27 this program sent its first 0xFF out
          LDA   SER_MCR         ; of the real wire and hung waiting for it: the
          CPI   0x10            ; write to MCR had not landed. Count the misses.
          JNZ   mmiss
          JMP   mok
mmiss:    STA   MLAST           ; what MCR read instead
          LDA   MTRY
          INR
          STA   MTRY
          JMP   mset
mok:      LDA   SER_RBR
          LDA   SER_RBR
; ---- phase a: FIFO off: ~RXRDY rises on every read of a character
          LDAI  0x00
          STA   SER_FCR
          LDA   SER_RBR         ; start with the receiver empty
          LDA   SER_RBR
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
ra:       LDA   SER_RBR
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
; ---- phase b: FIFO on, mode 0: the same edge on every read
          LDAI  0x07
          STA   SER_FCR
          LDA   SER_RBR         ; start with the receiver empty
          LDA   SER_RBR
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
rb:       LDA   SER_RBR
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
; ---- phase c: FIFO on, mode 1, trigger 14: ~RXRDY should never move
          LDAI  0xCF
          STA   SER_FCR
          LDA   SER_RBR         ; start with the receiver empty
          LDA   SER_RBR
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
rc:       LDA   SER_RBR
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
; ---- phase d: FIFO off again: the first phase repeated
          LDAI  0x00
          STA   SER_FCR
          LDA   SER_RBR         ; start with the receiver empty
          LDA   SER_RBR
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
rd:       LDA   SER_RBR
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
          STA   SER_FCR
          STA   SER_MCR
          RET
