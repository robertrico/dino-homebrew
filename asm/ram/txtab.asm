; txtab.asm -- sixteen bytes out of the real serial wire, 0xFF among them.
;
;   run:   python3 .git/sdd/tools/uart_witness.py wire
;
; 2026-11-27. In MCR loopback 0xFF came back as 0x00 13 times of 18 and no
; other byte went wrong, while the scratch register carries 0xFF both ways
; from ROM and from RAM (scr, scrram). What is left is the transmit
; register, the serial loop and the receive register. This takes loopback
; out: the same sixteen bytes looptab used are written to THR in normal
; mode and the HOST says what arrived. The other direction needs no new
; program: the host sends the sixteen bytes while lsrpop0 spins, and
; lsrpop0 reads them out of the FIFO (uart_witness.py rxtab).
;
; UART interrupt off for the run (the monitor turns it back on at its next
; prompt). The line idles between bytes (TEMT), as in looptab.

SER_THR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_LSR:  .equ  0x4805

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
t0:      LDA   SER_LSR         ; ---- byte 0: 0xFF
          LDBI  0x40
          AND
          JNZ   s0
          JMP   t0
s0:      LDAI  0xFF
          STA   SER_THR
t1:      LDA   SER_LSR         ; ---- byte 1: 0x01
          LDBI  0x40
          AND
          JNZ   s1
          JMP   t1
s1:      LDAI  0x01
          STA   SER_THR
t2:      LDA   SER_LSR         ; ---- byte 2: 0xFF
          LDBI  0x40
          AND
          JNZ   s2
          JMP   t2
s2:      LDAI  0xFF
          STA   SER_THR
t3:      LDA   SER_LSR         ; ---- byte 3: 0x80
          LDBI  0x40
          AND
          JNZ   s3
          JMP   t3
s3:      LDAI  0x80
          STA   SER_THR
t4:      LDA   SER_LSR         ; ---- byte 4: 0x41
          LDBI  0x40
          AND
          JNZ   s4
          JMP   t4
s4:      LDAI  0x41
          STA   SER_THR
t5:      LDA   SER_LSR         ; ---- byte 5: 0xFF
          LDBI  0x40
          AND
          JNZ   s5
          JMP   t5
s5:      LDAI  0xFF
          STA   SER_THR
t6:      LDA   SER_LSR         ; ---- byte 6: 0x53
          LDBI  0x40
          AND
          JNZ   s6
          JMP   t6
s6:      LDAI  0x53
          STA   SER_THR
t7:      LDA   SER_LSR         ; ---- byte 7: 0x55
          LDBI  0x40
          AND
          JNZ   s7
          JMP   t7
s7:      LDAI  0x55
          STA   SER_THR
t8:      LDA   SER_LSR         ; ---- byte 8: 0xAA
          LDBI  0x40
          AND
          JNZ   s8
          JMP   t8
s8:      LDAI  0xAA
          STA   SER_THR
t9:      LDA   SER_LSR         ; ---- byte 9: 0xFF
          LDBI  0x40
          AND
          JNZ   s9
          JMP   t9
s9:      LDAI  0xFF
          STA   SER_THR
t10:      LDA   SER_LSR         ; ---- byte 10: 0x0F
          LDBI  0x40
          AND
          JNZ   s10
          JMP   t10
s10:      LDAI  0x0F
          STA   SER_THR
t11:      LDA   SER_LSR         ; ---- byte 11: 0xF0
          LDBI  0x40
          AND
          JNZ   s11
          JMP   t11
s11:      LDAI  0xF0
          STA   SER_THR
t12:      LDA   SER_LSR         ; ---- byte 12: 0x00
          LDBI  0x40
          AND
          JNZ   s12
          JMP   t12
s12:      LDAI  0x00
          STA   SER_THR
t13:      LDA   SER_LSR         ; ---- byte 13: 0xFF
          LDBI  0x40
          AND
          JNZ   s13
          JMP   t13
s13:      LDAI  0xFF
          STA   SER_THR
t14:      LDA   SER_LSR         ; ---- byte 14: 0x7F
          LDBI  0x40
          AND
          JNZ   s14
          JMP   t14
s14:      LDAI  0x7F
          STA   SER_THR
t15:      LDA   SER_LSR         ; ---- byte 15: 0xFF
          LDBI  0x40
          AND
          JNZ   s15
          JMP   t15
s15:      LDAI  0xFF
          STA   SER_THR
tend:     LDA   SER_LSR         ; the last byte fully out before the prompt
          LDBI  0x40
          AND
          JNZ   done
          JMP   tend
done:     RET
