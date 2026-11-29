; ffscope.asm -- a steady source of the wrong first read, with a trigger pulse.
;
;   run:   python3 .git/sdd/tools/uart_witness.py ffscope
;
; SERIAL_RX_A0, 2026-11-27. For the scope. MCR loopback, FIFO off. Forever:
; write 0xFF to THR, spin about 2 ms with no bus access to the card (the
; character is back and the transmitter empty after 1.04 ms), read RBR
; ONCE. That read is the only read strobe the card sees in the whole loop,
; and it is always a "first read", the one that goes wrong (about 1 in 8
; with the extra grounds of 10:40, 1 in 2 before).
;
; When the read is not 0xFF the program reads the scratch register at once:
; a SECOND read strobe about 20 us after the bad one, where a good read is
; followed by 2 ms of nothing. Trigger on the interval (two falling edges
; of ~RD, U103 pin 21, less than 200 us apart) and look left of it. No
; probe has to reach the mainboard for the trigger (the OB0 pulse of the
; first version was out of reach of the card). The count of bad reads is
; at 0x86E0 (low) / 0x86E1 (high); the last bad byte at 0x86E2.
; NEVER RETURNS: SW2 ends it (and Master Reset takes the 16550 out of
; loopback).

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
SER_SCR:  .equ  0x4807
BADL:     .equ  0x86E0
BADH:     .equ  0x86E1
LAST:     .equ  0x86E2

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
          STA   SER_FCR         ; FIFO off
          MVI   BADL, 0x00
          MVI   BADH, 0x00
          MVI   LAST, 0x00
idle0:    LDA   SER_LSR         ; transmitter empty before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    LDAI  0x10
          STA   SER_MCR         ; loopback
          LDA   SER_RBR
          LDA   SER_RBR
loop:     LDAI  0xFF
          STA   SER_THR
          LDAI  255             ; about 2 ms, no access to the card
dly:      DCR
          JNZ   dly
          LDA   SER_RBR         ; THE READ: the only ~RD in the loop
          CPI   0xFF
          JNZ   bad
          JMP   loop
bad:      STA   LAST
          LDA   SER_SCR         ; THE MARKER: a second read strobe, about 20 us
                                ; after the bad one. Nothing else in this loop
                                ; reads the card twice inside 2 ms.
          LDA   BADL
          INR
          STA   BADL
          JNZ   loop
          LDA   BADH
          INR
          STA   BADH
          JMP   loop
