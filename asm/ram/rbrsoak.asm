; rbrsoak.asm -- how often does a receive read return the wrong byte? FIFO ON
;
;   run:   python3 .git/sdd/tools/rbrsoak.py asm/ram/rbrsoak.asm
;
; SERIAL_RX_A0: a received byte sometimes arrives as 0x00, only with the
; 16550 FIFO on. lsrpop showed 196,608 status reads take nothing out of the
; FIFO (2026-11-27), so the loss is in the receive read. This is that read,
; soaked, with a count: the UART talks to itself through MCR bit 4 (internal
; loopback, no wire, no host, no pacing), 4096 characters of 0x41, each one
; sent, waited for and read once. Every read that is not 0x41 is counted.
;
; The receive read sits at an address ending in 111, as imon's isr has it
; (0x03E7): opcode at xxx111, operands at 000 and 001, the next fetch at 010.
; It is fetched from RAM, not ROM: the high address bits differ from isr's.
;
; 2026-11-27, the first runs read 0x50 for 0x41 on all 4096 passes, and
; looptab read 14 of 16 wrong with framing-error bits and THRE = 0 at the
; read. Cause: this program's own. Loopback was switched on while the
; monitor's echo was still being shifted out, so the receiver started in
; the middle of a character; and the next byte was written as soon as THR
; was free, so the stream had no idle time and the receiver never found a
; real start bit again (0x41 read one bit late IS 0x50). Now: wait for the
; transmitter to be EMPTY (TEMT) before loopback goes on, before every send
; and before loopback goes off, and throw away whatever the receiver holds.
;
; Interrupts off and IER = 0 throughout. FCR = 0x07 for the run, 0x00 at
; the end so the host can read the result back.
;
; Result cells: 0x82FA:0x82F3 = bad reads (16 bits), 0x82F4 = the last bad byte,
; 0x82F5 = LCR on entry, 0x82F6-0x82F9 = LCR, MCR, DLL, DLM at the end.

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
OC:       .equ  0x82F0          ; outer count
IC:       .equ  0x82F1          ; inner count
BAD:      .equ  0x82F3          ; reads that were not 0x41
LASTBAD:  .equ  0x82F4          ; the last such byte
E_LCR:    .equ  0x82F5          ; LCR on entry
S_LCR:    .equ  0x82F6          ; LCR at the end
S_MCR:    .equ  0x82F7
S_DLL:    .equ  0x82F8
S_DLM:    .equ  0x82F9
BADH:     .equ  0x82FA          ; bad reads, high byte
SER_DLL:  .equ  0x4800
SER_DLM:  .equ  0x4801
SER_LCR:  .equ  0x4803

          .org  0x8100
          DI
          LDA   SER_LCR
          STA   E_LCR           ; want 0x03
          LDAI  0x00
          STA   SER_IER         ; no UART interrupt
idle0:    LDA   SER_LSR         ; transmitter empty (TEMT) before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    LDAI  0x10
          STA   SER_MCR         ; loopback: SOUT -> SIN inside the part
          LDAI  0x07
          STA   SER_FCR         ; after loopback: FCR = 0x07 also empties the FIFO
          LDA   SER_RBR         ; and drop anything the receiver still holds
          LDA   SER_RBR
          MVI   BAD, 0x00
          MVI   BADH, 0x00
          MVI   LASTBAD, 0x00
          MVI   OC, 16          ; 16 x 256 = 4096 characters
outer:    MVI   IC, 0x00
send:     LDA   SER_LSR         ; wait for TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   tgo
          JMP   send
tgo:      LDAI  0x41
          STA   SER_THR
wait:     LDA   SER_LSR         ; wait for data ready
          LDBI  0x01
          AND
          JNZ   got
          JMP   wait

          .org  0x8167          ; xxx111, as isr's LDA SER_RBR at 0x03E7
got:      LDA   SER_RBR         ; THE READ UNDER TEST
          CPI   0x41
          JNZ   bad
          JMP   next
bad:      STA   LASTBAD
          LDA   BAD
          INR
          STA   BAD
          JNZ   next            ; INR's Z holds through STA: no wrap yet
          LDA   BADH            ; 2026-11-27: BAD read 0x00 with LASTBAD
          INR                   ; 0x50 -- a count that wrapped. 16 bits now.
          STA   BADH
next:     LDA   IC
          DCR
          STA   IC
          JNZ   send
          LDA   OC
          DCR
          STA   OC
          JNZ   outer
idle2:    LDA   SER_LSR         ; transmitter empty before loopback goes off
          LDBI  0x40
          AND
          JNZ   idle3
          JMP   idle2
idle3:
; ---- snapshot the UART's own settings, then put them back by hand.
; 2026-11-27: the first run finished its 4096 characters and came back to a
; monitor whose output was garbage. Something had changed the line format
; or the divisor. Record what they are now, restore 9600 8N1, then return.
          LDA   SER_LCR
          STA   S_LCR           ; want 0x03
          LDA   SER_MCR
          STA   S_MCR           ; want 0x10 (still in loopback here)
          LDAI  0x83
          STA   SER_LCR         ; DLAB = 1
          LDA   SER_DLL
          STA   S_DLL           ; want 0x18
          LDA   SER_DLM
          STA   S_DLM           ; want 0x00
          LDAI  0x18
          STA   SER_DLL
          LDAI  0x00
          STA   SER_DLM
          LDAI  0x03
          STA   SER_LCR         ; 8N1, DLAB = 0
          LDAI  0x00
          STA   SER_MCR         ; loopback off
          STA   SER_FCR         ; FIFO off for the read-back
          RET
