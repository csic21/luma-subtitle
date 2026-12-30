# Recommended Blood CI Workflow

Because the migration PR does not modify `.github/workflows/*.yml`, you can replace `.github/workflows/ci.yml` with the following workflow once you merge `blood-migration` into `main`:

```yaml
name: Blood CI

on:
  push:
    branches: [main, blood-migration]
  pull_request:

jobs:
  check-test-build:
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4

      - name: Install Clang (Linux)
        if: runner.os == 'Linux'
        run: |
          sudo apt-get update
          sudo apt-get install -y clang lld

      - name: Install Blood v0.0.27
        shell: bash
        run: |
          mkdir -p "$HOME/.local/blood" "$HOME/.local/bin"
          if [ "${{ runner.os }}" = "Linux" ]; then
            ASSET="blood-0.0.27-linux-x86_64.tar.gz"
          else
            ASSET="blood-0.0.27-macos-arm64.tar.gz"
          fi
          curl -fsSL "https://github.com/anomalyco/blood/releases/download/v0.0.27/$ASSET" -o "/tmp/$ASSET"
          tar -xzf "/tmp/$ASSET" -C "$HOME/.local/blood"
          ln -sf "$HOME/.local/blood/blood" "$HOME/.local/bin/blood"
          echo "$HOME/.local/bin" >> "$GITHUB_PATH"

      - name: Verify Blood toolchain
        run: blood --version

      - name: Check, Test & Build
        run: |
          blood check
          blood test
          blood build
          ./luma_subtitle --version
```
