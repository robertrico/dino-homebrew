; regmap.asm -- is it the ADDRESS that slips when the data is all ones?
;
;   run:   python3 .git/sdd/tools/uart_witness.py regmap
;
; SERIAL_RX_A0, 2026-11-27. rxstream (256 bytes in over the wire, polled):
; every wrong byte had LSR = data ready and had lost 1 bits only, and every
; one was a byte that is nearly all ones (0xFF 0xFF 0xFE 0xBF 0x7F), FIFO on
; or off. The scratch register, 0x4807, carries 0xFF without loss (348
; reads); the receive register is 0x4800. Same card, same data pins. What
; differs is the register address: 111 against 000.
;
; Model to break: eight data wires rising together push the address wires
; that are LOW (000) up for a moment, the 16550 (no address latch, ~ADS
; tied low) looks at another register, and the CPU latches that. At 111
; the address wires are already high and nothing moves.
;
; With DLAB = 1 the 16550 has plain 8-bit registers at 000 (DLL) and 001
; (DLM) as well as 111 (SCR): no receiver, no FIFO, no serial. Each target
; in turn gets 0xFF 0xFE 0x7F 0xAA and is read 16 times, while the OTHER
; registers hold markers nothing else holds:
;     DLL 0xA5   DLM 0x5A   SCR 0xC3   LCR 0x83 (it must be, for DLAB)
; A wrong read that equals a marker names the register the 16550 was really
; showing, and so the address pin that moved.
;
; Divisor and LCR are put back (0x18, 0x00, 0x03) before RET. UART interrupt
; off for the run. Result: 0x8800 + 64*target + 16*value + n.

SER_IER:  .equ  0x4801          ; DLAB = 0
SER_LCR:  .equ  0x4803
SER_LSR:  .equ  0x4805
DLL:      .equ  0x4800          ; DLAB = 1
DLM:      .equ  0x4801          ; DLAB = 1
SCR:      .equ  0x4807

          .org  0x8100
          DI
          LDAI  0x00
          STA   SER_IER
idle0:    LDA   SER_LSR         ; the echo of the G line fully out first: the
          LDBI  0x40            ; divisor is about to change under it
          AND
          JNZ   idle1
          JMP   idle0
idle1:    LDAI  0x83
          STA   SER_LCR         ; DLAB = 1
; ---- target DLL (0x4800)
          LDAI  0x5A
          STA   DLM             ; marker
          LDAI  0xC3
          STA   SCR             ; marker
          LDAI  0xFF
          STA   DLL
          LDA   DLL
          STA   0x8800
          LDA   DLL
          STA   0x8801
          LDA   DLL
          STA   0x8802
          LDA   DLL
          STA   0x8803
          LDA   DLL
          STA   0x8804
          LDA   DLL
          STA   0x8805
          LDA   DLL
          STA   0x8806
          LDA   DLL
          STA   0x8807
          LDA   DLL
          STA   0x8808
          LDA   DLL
          STA   0x8809
          LDA   DLL
          STA   0x880A
          LDA   DLL
          STA   0x880B
          LDA   DLL
          STA   0x880C
          LDA   DLL
          STA   0x880D
          LDA   DLL
          STA   0x880E
          LDA   DLL
          STA   0x880F
          LDAI  0xFE
          STA   DLL
          LDA   DLL
          STA   0x8810
          LDA   DLL
          STA   0x8811
          LDA   DLL
          STA   0x8812
          LDA   DLL
          STA   0x8813
          LDA   DLL
          STA   0x8814
          LDA   DLL
          STA   0x8815
          LDA   DLL
          STA   0x8816
          LDA   DLL
          STA   0x8817
          LDA   DLL
          STA   0x8818
          LDA   DLL
          STA   0x8819
          LDA   DLL
          STA   0x881A
          LDA   DLL
          STA   0x881B
          LDA   DLL
          STA   0x881C
          LDA   DLL
          STA   0x881D
          LDA   DLL
          STA   0x881E
          LDA   DLL
          STA   0x881F
          LDAI  0x7F
          STA   DLL
          LDA   DLL
          STA   0x8820
          LDA   DLL
          STA   0x8821
          LDA   DLL
          STA   0x8822
          LDA   DLL
          STA   0x8823
          LDA   DLL
          STA   0x8824
          LDA   DLL
          STA   0x8825
          LDA   DLL
          STA   0x8826
          LDA   DLL
          STA   0x8827
          LDA   DLL
          STA   0x8828
          LDA   DLL
          STA   0x8829
          LDA   DLL
          STA   0x882A
          LDA   DLL
          STA   0x882B
          LDA   DLL
          STA   0x882C
          LDA   DLL
          STA   0x882D
          LDA   DLL
          STA   0x882E
          LDA   DLL
          STA   0x882F
          LDAI  0xAA
          STA   DLL
          LDA   DLL
          STA   0x8830
          LDA   DLL
          STA   0x8831
          LDA   DLL
          STA   0x8832
          LDA   DLL
          STA   0x8833
          LDA   DLL
          STA   0x8834
          LDA   DLL
          STA   0x8835
          LDA   DLL
          STA   0x8836
          LDA   DLL
          STA   0x8837
          LDA   DLL
          STA   0x8838
          LDA   DLL
          STA   0x8839
          LDA   DLL
          STA   0x883A
          LDA   DLL
          STA   0x883B
          LDA   DLL
          STA   0x883C
          LDA   DLL
          STA   0x883D
          LDA   DLL
          STA   0x883E
          LDA   DLL
          STA   0x883F
; ---- target DLM (0x4801)
          LDAI  0xA5
          STA   DLL             ; marker
          LDAI  0xC3
          STA   SCR             ; marker
          LDAI  0xFF
          STA   DLM
          LDA   DLM
          STA   0x8840
          LDA   DLM
          STA   0x8841
          LDA   DLM
          STA   0x8842
          LDA   DLM
          STA   0x8843
          LDA   DLM
          STA   0x8844
          LDA   DLM
          STA   0x8845
          LDA   DLM
          STA   0x8846
          LDA   DLM
          STA   0x8847
          LDA   DLM
          STA   0x8848
          LDA   DLM
          STA   0x8849
          LDA   DLM
          STA   0x884A
          LDA   DLM
          STA   0x884B
          LDA   DLM
          STA   0x884C
          LDA   DLM
          STA   0x884D
          LDA   DLM
          STA   0x884E
          LDA   DLM
          STA   0x884F
          LDAI  0xFE
          STA   DLM
          LDA   DLM
          STA   0x8850
          LDA   DLM
          STA   0x8851
          LDA   DLM
          STA   0x8852
          LDA   DLM
          STA   0x8853
          LDA   DLM
          STA   0x8854
          LDA   DLM
          STA   0x8855
          LDA   DLM
          STA   0x8856
          LDA   DLM
          STA   0x8857
          LDA   DLM
          STA   0x8858
          LDA   DLM
          STA   0x8859
          LDA   DLM
          STA   0x885A
          LDA   DLM
          STA   0x885B
          LDA   DLM
          STA   0x885C
          LDA   DLM
          STA   0x885D
          LDA   DLM
          STA   0x885E
          LDA   DLM
          STA   0x885F
          LDAI  0x7F
          STA   DLM
          LDA   DLM
          STA   0x8860
          LDA   DLM
          STA   0x8861
          LDA   DLM
          STA   0x8862
          LDA   DLM
          STA   0x8863
          LDA   DLM
          STA   0x8864
          LDA   DLM
          STA   0x8865
          LDA   DLM
          STA   0x8866
          LDA   DLM
          STA   0x8867
          LDA   DLM
          STA   0x8868
          LDA   DLM
          STA   0x8869
          LDA   DLM
          STA   0x886A
          LDA   DLM
          STA   0x886B
          LDA   DLM
          STA   0x886C
          LDA   DLM
          STA   0x886D
          LDA   DLM
          STA   0x886E
          LDA   DLM
          STA   0x886F
          LDAI  0xAA
          STA   DLM
          LDA   DLM
          STA   0x8870
          LDA   DLM
          STA   0x8871
          LDA   DLM
          STA   0x8872
          LDA   DLM
          STA   0x8873
          LDA   DLM
          STA   0x8874
          LDA   DLM
          STA   0x8875
          LDA   DLM
          STA   0x8876
          LDA   DLM
          STA   0x8877
          LDA   DLM
          STA   0x8878
          LDA   DLM
          STA   0x8879
          LDA   DLM
          STA   0x887A
          LDA   DLM
          STA   0x887B
          LDA   DLM
          STA   0x887C
          LDA   DLM
          STA   0x887D
          LDA   DLM
          STA   0x887E
          LDA   DLM
          STA   0x887F
; ---- target SCR (0x4807)
          LDAI  0xA5
          STA   DLL             ; marker
          LDAI  0x5A
          STA   DLM             ; marker
          LDAI  0xFF
          STA   SCR
          LDA   SCR
          STA   0x8880
          LDA   SCR
          STA   0x8881
          LDA   SCR
          STA   0x8882
          LDA   SCR
          STA   0x8883
          LDA   SCR
          STA   0x8884
          LDA   SCR
          STA   0x8885
          LDA   SCR
          STA   0x8886
          LDA   SCR
          STA   0x8887
          LDA   SCR
          STA   0x8888
          LDA   SCR
          STA   0x8889
          LDA   SCR
          STA   0x888A
          LDA   SCR
          STA   0x888B
          LDA   SCR
          STA   0x888C
          LDA   SCR
          STA   0x888D
          LDA   SCR
          STA   0x888E
          LDA   SCR
          STA   0x888F
          LDAI  0xFE
          STA   SCR
          LDA   SCR
          STA   0x8890
          LDA   SCR
          STA   0x8891
          LDA   SCR
          STA   0x8892
          LDA   SCR
          STA   0x8893
          LDA   SCR
          STA   0x8894
          LDA   SCR
          STA   0x8895
          LDA   SCR
          STA   0x8896
          LDA   SCR
          STA   0x8897
          LDA   SCR
          STA   0x8898
          LDA   SCR
          STA   0x8899
          LDA   SCR
          STA   0x889A
          LDA   SCR
          STA   0x889B
          LDA   SCR
          STA   0x889C
          LDA   SCR
          STA   0x889D
          LDA   SCR
          STA   0x889E
          LDA   SCR
          STA   0x889F
          LDAI  0x7F
          STA   SCR
          LDA   SCR
          STA   0x88A0
          LDA   SCR
          STA   0x88A1
          LDA   SCR
          STA   0x88A2
          LDA   SCR
          STA   0x88A3
          LDA   SCR
          STA   0x88A4
          LDA   SCR
          STA   0x88A5
          LDA   SCR
          STA   0x88A6
          LDA   SCR
          STA   0x88A7
          LDA   SCR
          STA   0x88A8
          LDA   SCR
          STA   0x88A9
          LDA   SCR
          STA   0x88AA
          LDA   SCR
          STA   0x88AB
          LDA   SCR
          STA   0x88AC
          LDA   SCR
          STA   0x88AD
          LDA   SCR
          STA   0x88AE
          LDA   SCR
          STA   0x88AF
          LDAI  0xAA
          STA   SCR
          LDA   SCR
          STA   0x88B0
          LDA   SCR
          STA   0x88B1
          LDA   SCR
          STA   0x88B2
          LDA   SCR
          STA   0x88B3
          LDA   SCR
          STA   0x88B4
          LDA   SCR
          STA   0x88B5
          LDA   SCR
          STA   0x88B6
          LDA   SCR
          STA   0x88B7
          LDA   SCR
          STA   0x88B8
          LDA   SCR
          STA   0x88B9
          LDA   SCR
          STA   0x88BA
          LDA   SCR
          STA   0x88BB
          LDA   SCR
          STA   0x88BC
          LDA   SCR
          STA   0x88BD
          LDA   SCR
          STA   0x88BE
          LDA   SCR
          STA   0x88BF
; ---- put the UART back: 9600 8N1
          LDAI  0x18
          STA   DLL
          LDAI  0x00
          STA   DLM
          LDAI  0x03
          STA   SER_LCR
          RET
