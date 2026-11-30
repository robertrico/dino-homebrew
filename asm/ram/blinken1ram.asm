; Blinken #1, RAM-counter twin of blinken1.asm -- for an A/B of blink rate.
; Identical to blinken1.asm except LOOP keeps its outer count at DC in RAM
; instead of in register C. Same counts: 128 outer, 0xFF inner.

DC:	.equ	0x8180

	.org	0x9100

	LDAI	0x00
	OUT
	JMP	MAIN

FIVE:
	LDAI	0x55
	OUT
	RET
A:
	LDAI	0xAA
	OUT
	RET

LOOP:
	LDAI	128
	STA	DC
D1:	LDAI	0xFF
D2:	DCR
	JNZ	D2
	LDA	DC
	DCR
	STA	DC
	JNZ	D1
	RET

MAIN:
	CALL FIVE
	CALL LOOP
	CALL A
	CALL LOOP
	JMP MAIN
