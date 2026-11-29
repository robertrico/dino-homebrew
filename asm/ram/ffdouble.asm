; ffdouble.asm -- is "read it twice, keep the second" a cure with the FIFO off?
;
;   run:   python3 .git/sdd/tools/uart_witness.py ffdouble
;
; SERIAL_RX_A0, 2026-11-27. With the FIFO off the receive register is not
; emptied by a read, and across ffrepeat and ffmark the SECOND, third and
; fourth reads of a looped 0xFF were right 575 times of 576 while the first
; was wrong more than half the time (the 16550 shows register 001 on the
; read that clears data-ready). If that holds, the monitor can take the
; second read and never see the bad one.
;
; MCR loopback (checked), FIFO off, 200 x 0xFF per phase:
;     a  one read          b  two, keep the second
;     c  three, keep the third          d  one read again
; (cells moved to 0x86xx on 11-27: the program grew past 0x82D0)
; Result cells: 0x86E0+p = wrong in phase p, 0x86E4+p = the last wrong byte,
; 0x86E8 = writes of MCR that did not read back.

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
N:        .equ  0x86EF
MTRY:     .equ  0x86E8
MLAST:    .equ  0x86E9
TOL:      .equ  0x86EB
TOH:      .equ  0x86EC
DEAD:     .equ  0x86ED          ; 1 = a looped byte never arrived
S_LCR:    .equ  0x86D0          ; the UART's registers at that moment
S_MCR:    .equ  0x86D1
S_IER:    .equ  0x86D2
S_LSR:    .equ  0x86D3
SER_LCR:  .equ  0x4803
STAGE:    .equ  0x86EA          ; how far it got: 1 start, 2 TX idle, 3 loopback on,
                                ; 0x10-0x13 in phase a-d, 0x20 phases done, 0x30 returning

          .org  0x8100
          DI
          MVI   DEAD, 0x00
          MVI   STAGE, 0x01
          LDAI  0x00
          STA   SER_IER
          STA   SER_FCR         ; FIFO off
idle0:    LDA   SER_LSR         ; transmitter empty before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    MVI   MTRY, 0x00
          MVI   STAGE, 0x02
mset:     LDAI  0x10
          STA   SER_MCR         ; loopback, and check it took
          LDA   SER_MCR
          CPI   0x10
          JNZ   mmiss
          JMP   mok
mmiss:    STA   MLAST
          LDA   MTRY
          INR
          STA   MTRY
          JMP   mset
mok:      MVI   STAGE, 0x03
          LDA   SER_RBR
          LDA   SER_RBR
; ---- phase a: one read (as the monitor does)
          MVI   STAGE, 0x10
          MVI   0x86E0, 0x00
          MVI   0x86E4, 0x00
          MVI   N, 200
sa:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   ga
          JMP   sa
ga:       LDAI  0xFF
          STA   SER_THR
          MVI   TOL, 0x00
          MVI   TOH, 0x00
wa:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   ra
          LDA   TOL             ; no byte yet: count the polls
          INR
          STA   TOL
          JNZ   wa
          LDA   TOH
          INR
          STA   TOH
          JNZ   wa
          JMP   dead            ; 65,536 polls and no byte: it is not coming
ra:
          LDA   SER_RBR
          CPI   0xFF
          JNZ   ba
          JMP   na
ba:       STA   0x86E4
          LDA   0x86E0
          INR
          STA   0x86E0
na:       LDA   N
          DCR
          STA   N
          JNZ   sa
; ---- phase b: two reads, the second kept
          MVI   STAGE, 0x11
          MVI   0x86E1, 0x00
          MVI   0x86E5, 0x00
          MVI   N, 200
sb:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   gb
          JMP   sb
gb:       LDAI  0xFF
          STA   SER_THR
          MVI   TOL, 0x00
          MVI   TOH, 0x00
wb:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   rb
          LDA   TOL             ; no byte yet: count the polls
          INR
          STA   TOL
          JNZ   wb
          LDA   TOH
          INR
          STA   TOH
          JNZ   wb
          JMP   dead            ; 65,536 polls and no byte: it is not coming
rb:
          LDA   SER_RBR
          LDA   SER_RBR
          CPI   0xFF
          JNZ   bb
          JMP   nb
bb:       STA   0x86E5
          LDA   0x86E1
          INR
          STA   0x86E1
nb:       LDA   N
          DCR
          STA   N
          JNZ   sb
; ---- phase c: three reads, the third kept
          MVI   STAGE, 0x12
          MVI   0x86E2, 0x00
          MVI   0x86E6, 0x00
          MVI   N, 200
sc:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   gc
          JMP   sc
gc:       LDAI  0xFF
          STA   SER_THR
          MVI   TOL, 0x00
          MVI   TOH, 0x00
wc:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   rc
          LDA   TOL             ; no byte yet: count the polls
          INR
          STA   TOL
          JNZ   wc
          LDA   TOH
          INR
          STA   TOH
          JNZ   wc
          JMP   dead            ; 65,536 polls and no byte: it is not coming
rc:
          LDA   SER_RBR
          LDA   SER_RBR
          LDA   SER_RBR
          CPI   0xFF
          JNZ   bc
          JMP   nc
bc:       STA   0x86E6
          LDA   0x86E2
          INR
          STA   0x86E2
nc:       LDA   N
          DCR
          STA   N
          JNZ   sc
; ---- phase d: one read again
          MVI   STAGE, 0x13
          MVI   0x86E3, 0x00
          MVI   0x86E7, 0x00
          MVI   N, 200
sd:       LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   gd
          JMP   sd
gd:       LDAI  0xFF
          STA   SER_THR
          MVI   TOL, 0x00
          MVI   TOH, 0x00
wd:       LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   rd
          LDA   TOL             ; no byte yet: count the polls
          INR
          STA   TOL
          JNZ   wd
          LDA   TOH
          INR
          STA   TOH
          JNZ   wd
          JMP   dead            ; 65,536 polls and no byte: it is not coming
rd:
          LDA   SER_RBR
          CPI   0xFF
          JNZ   bd
          JMP   nd
bd:       STA   0x86E7
          LDA   0x86E3
          INR
          STA   0x86E3
nd:       LDA   N
          DCR
          STA   N
          JNZ   sd
          MVI   STAGE, 0x20
idle2:    LDA   SER_LSR
          LDBI  0x40
          AND
          JNZ   idle3
          JMP   idle2
idle3:    LDAI  0x00
          STA   SER_MCR
          MVI   STAGE, 0x30
          RET

; ---- a looped byte never came back. 10:12 on 11-27 this program stopped in
; phase b with 28 sends to go, one 0xFF out on the REAL wire: loopback had
; gone off by itself in mid-run. Nothing here writes MCR after the start.
; Master Reset clears MCR, LCR and IER and leaves the divisor alone, and a
; 5-bit 0xFF looks like 0xFF to an 8-bit listener. So: say what the UART's
; registers hold now, put 9600 8N1 back, and return to the prompt.
dead:     LDA   SER_LCR
          STA   S_LCR           ; 0x03 if untouched, 0x00 after a Master Reset
          LDA   SER_MCR
          STA   S_MCR           ; 0x10 if untouched, 0x00 after a Master Reset
          LDA   SER_IER
          STA   S_IER
          LDA   SER_LSR
          STA   S_LSR
          MVI   DEAD, 0x01
          LDAI  0x83
          STA   SER_LCR
          LDAI  0x18
          STA   SER_THR         ; DLL while DLAB = 1
          LDAI  0x00
          STA   SER_IER         ; DLM while DLAB = 1
          LDAI  0x03
          STA   SER_LCR
          LDAI  0x00
          STA   SER_MCR
          STA   SER_FCR
          RET
