#!/bin/bash
set -eu
cd "$(dirname "$0")"
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) name=aarch64-apple-darwin; sha=9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1;;
  Darwin-x86_64) name=x86_64-apple-darwin; sha=07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45;;
  Linux-x86_64) name=x86_64-unknown-linux-gnu; sha=5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9;;
  Linux-aarch64) name=aarch64-unknown-linux-gnu; sha=8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef;;
  *) echo "Для этой платформы используй ручную установку из README."; exit 1;;
esac
export PYTHONUTF8=1 UV_HTTP_TIMEOUT=150
if [ ! -f .venv/nabis-ready ] || [ ! -x .venv/bin/python ] || [ requirements.txt -nt .venv/nabis-ready ]; then
  echo 'На бис · Первая установка. Понадобится интернет.'
  mkdir -p .runtime
  if [ ! -x .runtime/uv ]; then
    curl -fLSs --retry 2 "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-$name.tar.gz" -o .runtime/download.tar.gz
    if command -v shasum >/dev/null; then
      echo "$sha  .runtime/download.tar.gz" | shasum -a 256 -c -
    else
      echo "$sha  .runtime/download.tar.gz" | sha256sum -c -
    fi
    tar xzf .runtime/download.tar.gz -C .runtime --strip-components=1 uv-$name/uv
    rm .runtime/download.tar.gz
  fi
  if [ ! -x .venv/bin/python ]; then .runtime/uv venv --python 3.12 .venv; fi
  .runtime/uv pip install --only-binary :all: --python .venv/bin/python -r requirements.txt
  touch .venv/nabis-ready
fi
exec .venv/bin/python server.py "$@"
