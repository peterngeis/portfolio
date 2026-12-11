#!/bin/sh
# Builds wasm/painter.wasm from painter.c. 
clang --target=wasm32 -std=c11 -O3 -Wall -Wextra -nostdlib -mbulk-memory \
  -Wl,--no-entry -Wl,--strip-all -o painter.wasm painter.c
