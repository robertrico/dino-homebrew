; ffrepeat.asm -- is the byte wrong IN the receive register, or wrong at the read?
;
;   run:   python3 .git/sdd/tools/uart_witness.py ffrepeat
;
; SERIAL_RX_A0, 2026-11-27. ffdelay: 0xFF through loopback, FIFO off, read
; wrong 111 and 119 times of 200 at once, 86 after 0.1 ms, 87 after 2 ms.
; A wait does not cure it, so it is not the moment of the read. With the
; FIFO off the receive register is a plain holding register: reading it
; does not empty it. So read each character FOUR times.
;
;   the four reads agree, and are wrong    the register HOLDS the wrong
;                                          byte: the receiver built it wrong
;   the four reads differ                  the register is right and the
;                                          read of it is unreliable
;
; 64 characters of 0xFF, MCR loopback, FIFO off, the line idling between
; bytes. Result: 0x8400 + 4n + k = read k (0..3) of character n (0..63).

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
IDX:      .equ  0x82F0
TV:       .equ  0x82F2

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
          MVI   IDX, 0x00
send:     LDA   SER_LSR         ; TEMT: the line idles between bytes
          LDBI  0x40
          AND
          JNZ   go
          JMP   send
go:       LDAI  0xFF
          STA   SER_THR
wait:     LDA   SER_LSR
          LDBI  0x01
          AND
          JNZ   got
          JMP   wait
got:
          LDA   SER_RBR         ; read 0 of the same character
          STA   TV
          LDA   IDX
          MOVCA
          LDBI  0x84
          LDA   TV
          STAX
          LDA   IDX
          INR
          STA   IDX
          LDA   SER_RBR         ; read 1 of the same character
          STA   TV
          LDA   IDX
          MOVCA
          LDBI  0x84
          LDA   TV
          STAX
          LDA   IDX
          INR
          STA   IDX
          LDA   SER_RBR         ; read 2 of the same character
          STA   TV
          LDA   IDX
          MOVCA
          LDBI  0x84
          LDA   TV
          STAX
          LDA   IDX
          INR
          STA   IDX
          LDA   SER_RBR         ; read 3 of the same character
          STA   TV
          LDA   IDX
          MOVCA
          LDBI  0x84
          LDA   TV
          STAX
          LDA   IDX
          INR
          STA   IDX
          JNZ   send            ; IDX wraps to 0 after 64 characters x 4
idle2:    LDA   SER_LSR         ; transmitter empty before loopback goes off
          LDBI  0x40
          AND
          JNZ   idle3
          JMP   idle2
idle3:    LDAI  0x00
          STA   SER_MCR
          RET
