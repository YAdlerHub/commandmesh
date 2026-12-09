#!/usr/bin/env python3
"""Press a key chord through the X server's XTEST extension, as a real keyboard would.

Used by the desktop end-to-end tests (Linux/Xvfb) to prove the global shortcut works from the OS
level, not by calling the handler directly.  Usage: xkey.py Control_L Shift_L space
Keys are X keysym names; modifiers are pressed in order and released in reverse.
"""
import sys
import time

from Xlib import X, XK, display
from Xlib.ext import xtest


def main(names: list[str]) -> int:
    if not names:
        print("usage: xkey.py KEYSYM [KEYSYM ...]", file=sys.stderr)
        return 2
    d = display.Display()
    codes = []
    for name in names:
        keysym = XK.string_to_keysym(name)
        code = d.keysym_to_keycode(keysym) if keysym else 0
        if not code:
            print(f"unknown key: {name}", file=sys.stderr)
            return 2
        codes.append(code)
    for code in codes:
        xtest.fake_input(d, X.KeyPress, code)
        d.sync()
        time.sleep(0.05)
    time.sleep(0.1)
    for code in reversed(codes):
        xtest.fake_input(d, X.KeyRelease, code)
        d.sync()
    d.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
