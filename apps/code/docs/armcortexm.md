# ARM Cortex-M (`armcortexm`)

Unlike `mips`/`legv8` (a custom Java ISA interpreter, `archsim.jar`), `armcortexm` compiles
with the real `arm-none-eabi` GNU toolchain and boots the result under a real emulator,
`qemu-system-arm`, targeting:

- **Board:** `stm32vldiscovery`
- **CPU:** `cortex-m3`

Because it's a real toolchain and a real hardware emulator, **every instruction, addressing
mode, and directive the assembler/CPU support is available** — there's no fixed subset to
enumerate the way there is for a custom interpreter. This doc covers the parts specific to
how this runner wraps and executes your code, not a instruction-by-instruction reference
(see the [ARMv7-M Architecture Reference Manual](https://developer.arm.com/documentation/ddi0403)
for that).

## Syntax: UAL (`.syntax unified`)

Code is assembled with `.syntax unified` — the modern ARM convention (what ARM's own docs,
Keil, and current teaching material use), **not** GNU `as`'s legacy "divided" syntax. This
means flag-setting is explicit:

```asm
movs r1, #1        @ sets flags
mov  r1, #1        @ does NOT set flags (forces the wider mov.w encoding)
adds r3, r1, r2    @ sets flags
add  r3, r1, r2    @ does NOT set flags
```

If you write `mov`/`add`/etc. without the `s` suffix expecting flags to update (as legacy
divided syntax would do implicitly), they won't — this is deliberate, not a bug.

IT blocks (`it`, `ite`, `itt`, `itte`, ...) are fully supported and correctly predicate the
instructions that follow, exactly like real Cortex-M3 hardware.

## What gets auto-generated

Submitted code is treated as the *body* of `reset_handler` and wrapped with a vector table,
startup stub, and clean-exit trap:

```asm
.syntax unified
.section .vectors
vector_table:
    .word 0x20005000        @ initial SP (top of SRAM, cortex-m3/stm32vl)
    .word reset_handler + 1 @ +1 sets the Thumb bit

.section .text
.align 1
.thumb_func
.type reset_handler, %function
reset_handler:
    <your code, indented>
    b done
done:
    mov r0, #0x18      @ SYS_EXIT
    ldr r1, =0x20026   @ ADP_Stopped_ApplicationExit
    bkpt 0xAB           @ ARM semihosting exit trap
    b done              @ safety net
```

**Section caveat:** your code starts out in `.text`. If you switch sections (e.g.
`.section .rodata`) and don't switch back to `.text` before your snippet ends, the
appended exit stub above lands in the wrong section and execution will run off the end of
`.text` instead of hitting the clean exit. Keep any inline data (like print strings) in
`.text`, jumping over it with a `b` — see the printing example below.

**Opt-out:** if your submitted code already contains `.section .vectors`, it's passed
through completely unwrapped — you're on your own for the vector table, startup, and exit.

## Directives

Any directive GNU `as` for ARM supports works: `.section`, `.align`, `.thumb`/`.thumb_func`,
`.type`, `.global`, `.equ`, `.word`/`.hword`/`.byte`, `.ascii`/`.asciz`, `.zero`/`.space`,
`.ltorg`, etc. The ones the generated wrapper itself relies on are `.syntax unified`,
`.section`, `.align`, `.thumb_func`, and `.type`.

## Memory layout

The linker script (`map.ld`) defines a single flat region:

```
MEM : ORIGIN = 0x0, LENGTH = 0x4000   (16 KB)
```

`.vectors` and `.text` (and any orphan sections, e.g. `.rodata`, which the linker appends
right after `.text` automatically) all land in this one region starting at `0x0`. The
initial stack pointer is set to `0x20005000` — the top of the STM32VL's 20 KB SRAM at
`0x20000000`. Only this minimal code/data region and the stack are set up; the rest of the
STM32VL's real memory map (peripherals, flash size, etc.) isn't modeled or tested here.

## Semihosting "syscalls"

There's no libc and no `print_int`/`print_string`-style syscalls like `archsim` has.
Output and program termination both go through **ARM semihosting**: load the operation
number into `r0`, any parameter into `r1`, then trap with `bkpt 0xAB`.

| Op | r0 | r1 | Effect |
|----|-----|----|--------|
| `SYS_WRITEC` | `0x03` | pointer to one byte | writes that one character |
| `SYS_WRITE0` | `0x04` | pointer to a null-terminated string | writes the string |
| `SYS_EXIT` | `0x18` | `0x20026` (`ADP_Stopped_ApplicationExit`) | cleanly stops QEMU (already emitted for you by the wrapper) |

Print example (see the [section caveat](#what-gets-auto-generated) above for why the string
is jumped over rather than placed in `.rodata`):

```asm
ldr r1, =msg
movs r0, #0x04       @ SYS_WRITE0
bkpt 0xAB
b skip
msg:
    .asciz "hello, cortex-m!\n"
skip:
```

QEMU's semihosting implementation writes the poison value `0xdeadbeef` into `r0` after
`SYS_WRITEC`/`SYS_WRITE0` (their return value is unspecified by the semihosting spec) — this
is expected, not an error, and only matters if your code reads `r0` right after a print call.

Other semihosting operations (`SYS_READC`, `SYS_OPEN`, `SYS_CLOCK`, ...) exist in QEMU's
implementation but aren't exercised or supported by this runner — see [Unsupported](#unsupported)
below.

## Seeing program state without printing anything

Every run is launched with `-singlestep -d cpu,in_asm`, which makes QEMU translate one
instruction per step and log the disassembly plus the full register file (`R00`-`R12`,
`SP`, `LR`, `PC`, `XPSR`) after each one executes. For simple register-only programs you
often don't need to print at all — just read the trace in the output.

## Unsupported / out of scope

- **`stdin`/args** — not wired to anything (same as `mips`/`legv8`); there's no way for a
  running program to read input.
- **Interrupts and peripherals** (timers, GPIO, USART, ...) — the `stm32vldiscovery` machine
  model supports these in QEMU, but this runner doesn't set up or test any of it.
- **Multiple boards/CPUs** — `stm32vldiscovery`/`cortex-m3` is fixed; not selectable per
  submission.
- **Interactive debugging** (`-S -gdb tcp::...`) — each run is a single opaque, non-interactive
  `docker run`.

## Limits

- **Timeout:** 15s, after which the container is force-killed and the run returns
  `exitCode: 124` (e.g. a real infinite loop with no `bkpt`).
- **Output cap:** 100 KB combined stdout+stderr; exceeding it kills the run early the same
  way a timeout does. The `-singlestep` trace is verbose, so a long-running loop can hit
  this well before the 15s timeout.
