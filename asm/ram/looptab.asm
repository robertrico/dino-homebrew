; looptab.asm -- what does the 16550 hand back in loopback, byte by byte?
;
;   run:   python3 .git/sdd/tools/uart_witness.py looptab
;
; 2026-11-27: rbrsoak sent 0x41 4096 times through MCR loopback and read
; 0x50 every time, FIFO on or off, with LCR/MCR/DLL/DLM all as they should
; be. One wrong value says nothing about the rule. This sends sixteen
; different bytes, one at a time, and stores what comes back for each:
; different bytes. 0x53 is the byte PROG_serloop has always read back
; correctly. 09:00 on 11-27, with the idle fix in: 15 of 16 right, and the
; one wrong was 0xFF read as 0x00, the last byte of the table. This order
; puts 0xFF in six places (first, last, between others) and also stores
; the byte the CPU held in A just before it wrote THR.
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
; Interrupts off, IER = 0, FIFO off (FCR = 0x00), MCR = 0x10 for the run.
; Result cells, n = 0..15: 0x8400 + n = the byte read, 0x8420 + n = LSR
; just before the read, 0x8440 + n = A just before the write to THR.

SER_THR:  .equ  0x4800
SER_RBR:  .equ  0x4800
SER_IER:  .equ  0x4801
SER_FCR:  .equ  0x4802
SER_MCR:  .equ  0x4804
SER_LSR:  .equ  0x4805

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
          STA   SER_FCR         ; FIFO off
idle0:    LDA   SER_LSR         ; transmitter empty (TEMT) before loopback
          LDBI  0x40
          AND
          JNZ   idle1
          JMP   idle0
idle1:    LDAI  0x10
          STA   SER_MCR         ; loopback
          LDA   SER_RBR         ; drop anything the receiver still holds
          LDA   SER_RBR
t0:      LDA   SER_LSR         ; ---- byte 0: 0xFF
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s0
          JMP   t0
s0:      LDAI  0xFF
          STA   0x8440
          STA   SER_THR
w0:      LDA   SER_LSR
          STA   0x8420
          LDBI  0x01
          AND
          JNZ   r0
          JMP   w0
r0:      LDA   SER_RBR
          STA   0x8400
t1:      LDA   SER_LSR         ; ---- byte 1: 0x01
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s1
          JMP   t1
s1:      LDAI  0x01
          STA   0x8441
          STA   SER_THR
w1:      LDA   SER_LSR
          STA   0x8421
          LDBI  0x01
          AND
          JNZ   r1
          JMP   w1
r1:      LDA   SER_RBR
          STA   0x8401
t2:      LDA   SER_LSR         ; ---- byte 2: 0xFF
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s2
          JMP   t2
s2:      LDAI  0xFF
          STA   0x8442
          STA   SER_THR
w2:      LDA   SER_LSR
          STA   0x8422
          LDBI  0x01
          AND
          JNZ   r2
          JMP   w2
r2:      LDA   SER_RBR
          STA   0x8402
t3:      LDA   SER_LSR         ; ---- byte 3: 0x80
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s3
          JMP   t3
s3:      LDAI  0x80
          STA   0x8443
          STA   SER_THR
w3:      LDA   SER_LSR
          STA   0x8423
          LDBI  0x01
          AND
          JNZ   r3
          JMP   w3
r3:      LDA   SER_RBR
          STA   0x8403
t4:      LDA   SER_LSR         ; ---- byte 4: 0x41
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s4
          JMP   t4
s4:      LDAI  0x41
          STA   0x8444
          STA   SER_THR
w4:      LDA   SER_LSR
          STA   0x8424
          LDBI  0x01
          AND
          JNZ   r4
          JMP   w4
r4:      LDA   SER_RBR
          STA   0x8404
t5:      LDA   SER_LSR         ; ---- byte 5: 0xFF
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s5
          JMP   t5
s5:      LDAI  0xFF
          STA   0x8445
          STA   SER_THR
w5:      LDA   SER_LSR
          STA   0x8425
          LDBI  0x01
          AND
          JNZ   r5
          JMP   w5
r5:      LDA   SER_RBR
          STA   0x8405
t6:      LDA   SER_LSR         ; ---- byte 6: 0x53
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s6
          JMP   t6
s6:      LDAI  0x53
          STA   0x8446
          STA   SER_THR
w6:      LDA   SER_LSR
          STA   0x8426
          LDBI  0x01
          AND
          JNZ   r6
          JMP   w6
r6:      LDA   SER_RBR
          STA   0x8406
t7:      LDA   SER_LSR         ; ---- byte 7: 0x55
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s7
          JMP   t7
s7:      LDAI  0x55
          STA   0x8447
          STA   SER_THR
w7:      LDA   SER_LSR
          STA   0x8427
          LDBI  0x01
          AND
          JNZ   r7
          JMP   w7
r7:      LDA   SER_RBR
          STA   0x8407
t8:      LDA   SER_LSR         ; ---- byte 8: 0xAA
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s8
          JMP   t8
s8:      LDAI  0xAA
          STA   0x8448
          STA   SER_THR
w8:      LDA   SER_LSR
          STA   0x8428
          LDBI  0x01
          AND
          JNZ   r8
          JMP   w8
r8:      LDA   SER_RBR
          STA   0x8408
t9:      LDA   SER_LSR         ; ---- byte 9: 0xFF
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s9
          JMP   t9
s9:      LDAI  0xFF
          STA   0x8449
          STA   SER_THR
w9:      LDA   SER_LSR
          STA   0x8429
          LDBI  0x01
          AND
          JNZ   r9
          JMP   w9
r9:      LDA   SER_RBR
          STA   0x8409
t10:      LDA   SER_LSR         ; ---- byte 10: 0x0F
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s10
          JMP   t10
s10:      LDAI  0x0F
          STA   0x844A
          STA   SER_THR
w10:      LDA   SER_LSR
          STA   0x842A
          LDBI  0x01
          AND
          JNZ   r10
          JMP   w10
r10:      LDA   SER_RBR
          STA   0x840A
t11:      LDA   SER_LSR         ; ---- byte 11: 0xF0
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s11
          JMP   t11
s11:      LDAI  0xF0
          STA   0x844B
          STA   SER_THR
w11:      LDA   SER_LSR
          STA   0x842B
          LDBI  0x01
          AND
          JNZ   r11
          JMP   w11
r11:      LDA   SER_RBR
          STA   0x840B
t12:      LDA   SER_LSR         ; ---- byte 12: 0x00
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s12
          JMP   t12
s12:      LDAI  0x00
          STA   0x844C
          STA   SER_THR
w12:      LDA   SER_LSR
          STA   0x842C
          LDBI  0x01
          AND
          JNZ   r12
          JMP   w12
r12:      LDA   SER_RBR
          STA   0x840C
t13:      LDA   SER_LSR         ; ---- byte 13: 0xFF
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s13
          JMP   t13
s13:      LDAI  0xFF
          STA   0x844D
          STA   SER_THR
w13:      LDA   SER_LSR
          STA   0x842D
          LDBI  0x01
          AND
          JNZ   r13
          JMP   w13
r13:      LDA   SER_RBR
          STA   0x840D
t14:      LDA   SER_LSR         ; ---- byte 14: 0x7F
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s14
          JMP   t14
s14:      LDAI  0x7F
          STA   0x844E
          STA   SER_THR
w14:      LDA   SER_LSR
          STA   0x842E
          LDBI  0x01
          AND
          JNZ   r14
          JMP   w14
r14:      LDA   SER_RBR
          STA   0x840E
t15:      LDA   SER_LSR         ; ---- byte 15: 0xFF
          LDBI  0x40            ; TEMT: the line idles between bytes
          AND
          JNZ   s15
          JMP   t15
s15:      LDAI  0xFF
          STA   0x844F
          STA   SER_THR
w15:      LDA   SER_LSR
          STA   0x842F
          LDBI  0x01
          AND
          JNZ   r15
          JMP   w15
r15:      LDA   SER_RBR
          STA   0x840F
idle2:    LDA   SER_LSR         ; transmitter empty before loopback goes off
          LDBI  0x40
          AND
          JNZ   idle3
          JMP   idle2
idle3:    LDAI  0x00
          STA   SER_MCR         ; loopback off
          RET
