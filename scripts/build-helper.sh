#!/bin/sh
set -eu

mkdir -p build/native

if [ "$(uname -s)" = "Darwin" ]; then
  swiftc swift/OpenWhispHelper.swift -o build/native/openwhisp-helper
  exit 0
fi

if [ "$(uname -s)" = "Linux" ]; then
  cp linux/openwhisp-helper.py build/native/openwhisp-helper.py
  chmod +x build/native/openwhisp-helper.py
  exit 0
fi

echo "Unsupported platform: $(uname -s)" >&2
exit 1
