; ffmark.asm -- when the first read of 0xFF is wrong, WHICH register did it show?
;
;   run:   python3 .git/sdd/tools/uart_witness.py ffmark
;
; SERIAL_RX_A0, 2026-11-27. ffrepeat: 64 x 0xFF through loopback, FIFO off,
; each read four times. 38 characters had a wrong FIRST read (0x00 x33,
; 0xF0 x4, 0x90 x1); reads two, three and four were 0xFF every time, 192 of
; 192. So the register holds the right byte, and only the read that finds
; data ready set, the one that clears it, comes back wrong. On that read
; and no other, pin 29 (~RXRDY, not connected) switches, and pin 29 is the
; neighbour of pin 28, A0. The wrong byte was mostly 0x00, and IER, the
; register at 001, held 0x00.
;
; This is ffrepeat with a different byte in every other register, so a
; wrong first read says where the 16550 was looking:
;     001 IER 0x0A     011 LCR 0x03     100 MCR 0x10     111 SCR 0xC3
;     101 LSR 0x60/61  110 MSR 0x00     010 IIR 0x01/0x02
; IER = 0x0A enables only THRE and modem-status interrupts; the CPU has
; interrupts off (DI) for the whole run, and IER is put back to 0 before RET.
;
; Result: 0x8400 + 4n + k = read k (0..3) of character n (0..63).

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805
SER_SCR:  .equ  0x4807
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
          LDAI  0x0A
          STA   SER_IER         ; marker at 001
          LDAI  0xC3
          STA   SER_SCR         ; marker at 111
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
          STA   SER_IER
          STA   SER_MCR
          RET
