; rxstream2.asm -- rxstream0 (FIFO off) with the receive register read TWICE, the second kept
;   the fix candidate from ffdouble, over the real wire, all 256 byte values.
;
;   run:   python3 .git/sdd/tools/uart_witness.py stream2
;
; SERIAL_RX_A0, 2026-11-27. rxmany (16 bytes into the FIFO over the real
; wire, then drained) lost or changed a byte in 3 of 20 runs with no caps
; and 1 of 20 with 22 pF on A0 and A2. It cannot say WHEN: at arrival, or
; at the drain's own reads. This is the monitor's receive path with
; everything else taken away: poll LSR for data ready, read RBR once, store
; the byte and the LSR that announced it, 256 times. No interrupt, no
; echo, no transmit, no ROM code. The host sends 256 different bytes, one
; every 5 ms, so there is never more than one byte in the UART.
;
;   byte absent, LSR never showed it      lost at or before reception
;   LSR showed data ready, byte wrong     lost at this program's read
;
; FCR = 0x00 for the run, 0x00 at the end. If a byte never arrives the
; loop waits; the host sends filler until the prompt comes back and counts.
;
; Result: 0x8400 + n = byte n as read, 0x8500 + n = LSR at that poll.

SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_LSR:  .equ  0x4805
IDX:      .equ  0x82F0
TL:       .equ  0x82F1
TV:       .equ  0x82F2

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
          LDAI  0x00
          STA   SER_FCR
          LDA   SER_RBR         ; drop anything already there
          LDA   SER_RBR
          MVI   IDX, 0x00
poll:     LDA   SER_LSR
          STA   TL
          LDBI  0x01
          AND
          JNZ   got
          JMP   poll
got:      LDA   SER_RBR         ; the read that clears data-ready: thrown away
          LDA   SER_RBR         ; THE READ THAT IS KEPT
          STA   TV
          LDA   IDX
          MOVCA
          LDBI  0x84
          LDA   TV
          STAX                  ; [0x84:IDX] <- the byte
          LDBI  0x85
          LDA   TL
          STAX                  ; [0x85:IDX] <- the LSR that announced it
          LDA   IDX
          INR
          STA   IDX
          JNZ   poll            ; 256 bytes
          LDAI  0x00
          STA   SER_FCR         ; FIFO off for the read-back
          RET
