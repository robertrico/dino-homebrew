; lsrpop0.asm -- the control for lsrpop: the same spin with no UART read in it
;
;   run:   python3 .git/sdd/tools/lsrpop.py asm/ram/lsrpop0.asm
;
; SERIAL_RX_A0: a received byte sometimes arrives as 0x00, and only with
; the 16550 FIFO on. The inference is an extra read of the receive register
; that the CPU never asked for. This program asks WHICH reads do it, with
; no probe on the card: nothing in it reads RBR while the host sends eight
; known characters, then it reads LSR and RBR sixteen times into RAM.
;
; Interrupts are off and IER = 0 for the whole run, so imon's isr never
; touches RBR. The FIFO is turned ON and emptied at the start (FCR = 0x07)
; and turned OFF at the end (FCR = 0x00) so the host can read the result
; back over a serial link that cannot lose a byte.
;
; Result cells: 0x8300 + 2n = LSR before read n, 0x8301 + 2n = RBR read n,
; n = 0..15. All eight characters present, in order, then LSR bit 0 clear:
; the spin's reads did not pop the FIFO. Characters missing: they did.

SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_LSR:  .equ  0x4805
OC:       .equ  0x82F0          ; outer count
IC:       .equ  0x82F1          ; inner count
DUMMY:    .equ  0x82F2          ; the control's read target
RES:      .equ  0x8300

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER         ; no UART interrupt: nothing reads RBR
          LDAI  0x07
          STA   SER_FCR         ; FIFO on, both FIFOs emptied
          MVI   OC, 0x00        ; 256 x 256 passes, about two seconds
outer:    MVI   IC, 0x00
inner:    LDA   DUMMY           ; THE CONTROL: a RAM cell, no UART read at all
          LDA   IC
          DCR
          STA   IC
          JNZ   inner
          LDA   OC
          DCR
          STA   OC
          JNZ   outer
; ---- drain: sixteen LSR/RBR pairs, unrolled (no index register needed)
          LDA   SER_LSR
          STA   0x8300
          LDA   SER_RBR
          STA   0x8301
          LDA   SER_LSR
          STA   0x8302
          LDA   SER_RBR
          STA   0x8303
          LDA   SER_LSR
          STA   0x8304
          LDA   SER_RBR
          STA   0x8305
          LDA   SER_LSR
          STA   0x8306
          LDA   SER_RBR
          STA   0x8307
          LDA   SER_LSR
          STA   0x8308
          LDA   SER_RBR
          STA   0x8309
          LDA   SER_LSR
          STA   0x830A
          LDA   SER_RBR
          STA   0x830B
          LDA   SER_LSR
          STA   0x830C
          LDA   SER_RBR
          STA   0x830D
          LDA   SER_LSR
          STA   0x830E
          LDA   SER_RBR
          STA   0x830F
          LDA   SER_LSR
          STA   0x8310
          LDA   SER_RBR
          STA   0x8311
          LDA   SER_LSR
          STA   0x8312
          LDA   SER_RBR
          STA   0x8313
          LDA   SER_LSR
          STA   0x8314
          LDA   SER_RBR
          STA   0x8315
          LDA   SER_LSR
          STA   0x8316
          LDA   SER_RBR
          STA   0x8317
          LDA   SER_LSR
          STA   0x8318
          LDA   SER_RBR
          STA   0x8319
          LDA   SER_LSR
          STA   0x831A
          LDA   SER_RBR
          STA   0x831B
          LDA   SER_LSR
          STA   0x831C
          LDA   SER_RBR
          STA   0x831D
          LDA   SER_LSR
          STA   0x831E
          LDA   SER_RBR
          STA   0x831F
          LDAI  0x00
          STA   SER_FCR         ; FIFO off for the read-back
          RET
