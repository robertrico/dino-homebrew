; intsoak.asm -- the receive read taken on the RDA interrupt, soaked. FIFO ON
;
;   run:   python3 .git/sdd/tools/uart_witness.py int
;
; SERIAL_RX_A0. rbrsoak read 4096 looped-back bytes with a plain LDA at a
; RAM address shaped like isr's and got 4096 right, FIFO on (2026-11-27).
; The monitor does not read the receiver with a plain LDA: it takes the RDA
; interrupt, and the read comes straight after the interrupt entry and four
; pushes. This is that path, soaked: loopback, RDA interrupt on, this
; program's own handler at the vector, built as isr is built (PUSHF PUSHA
; PUSHB PUSHC, then LDA SER_RBR at an address ending 111). The main line
; sends 0x41, spins on a RAM flag as getc spins on the ring, and compares.
;
; The line idles between bytes (TEMT before each send; see rbrsoak.asm for
; why). FCR = 0x07 for the run, 0x00 at the end.
;
; Result cells: 0x82FA:0x82F3 = bad reads, 0x82F4 = the last bad byte,
; 0x82F0/0x82F1 = loop counts left (0/0 = ran all 4096).

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
VEC:      .equ  0x9090          ; INT lands here
OC:       .equ  0x82F0
IC:       .equ  0x82F1
BAD:      .equ  0x82F3
LASTBAD:  .equ  0x82F4
BADH:     .equ  0x82FA
FLAG:     .equ  0x82FB          ; the handler sets it: a byte is in RX
RX:       .equ  0x82FC          ; the byte the handler read

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
idle0:    LDA   SER_LSR         ; transmitter empty before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    LDAI  0x10
          STA   SER_MCR         ; loopback
          LDAI  0x07
          STA   SER_FCR
          LDA   SER_RBR         ; drop anything the receiver still holds
          LDA   SER_RBR
          MVI   VEC, 0x31       ; JMP hnd, as ints_on plants JMP isr
          MVI   VEC+1, <hnd
          MVI   VEC+2, >hnd
          MVI   BAD, 0x00
          MVI   BADH, 0x00
          MVI   LASTBAD, 0x00
          MVI   OC, 16          ; 16 x 256 = 4096 characters
          LDAI  0x01
          STA   SER_IER         ; RDA interrupt only, as imon
          EI
outer:    MVI   IC, 0x00
send:     LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   tgo
          JMP   send
tgo:      MVI   FLAG, 0x00
          LDAI  0x41
          STA   SER_THR
wf:       LDA   FLAG            ; spin on RAM, as getc spins on the ring
          LDBI  0x01
          AND
          JNZ   chk
          JMP   wf
chk:      LDA   RX
          CPI   0x41
          JNZ   bad
          JMP   next
bad:      STA   LASTBAD
          LDA   BAD
          INR
          STA   BAD
          JNZ   next
          LDA   BADH
          INR
          STA   BADH
next:     LDA   IC
          DCR
          STA   IC
          JNZ   send
          LDA   OC
          DCR
          STA   OC
          JNZ   outer
          DI
          LDAI  0x00
          STA   SER_IER
idle2:    LDA   SER_LSR         ; transmitter empty before loopback goes off
          LDBI  0x40
          AND
          JNZ   idle3
          JMP   idle2
idle3:    LDAI  0x00
          STA   SER_MCR
          STA   SER_FCR         ; FIFO off for the read-back
          RET                   ; imon's next prompt replants its own vector

          .org  0x8203          ; isr is at 0x03E3: its LDA SER_RBR at xxx111
hnd:      PUSHF
          PUSHA
          PUSHB
          PUSHC
          LDA   SER_RBR         ; THE READ UNDER TEST; it clears the request
          STA   RX
          MVI   FLAG, 0x01
          POPC
          POPB
          POPA
          POPF
          IRET
