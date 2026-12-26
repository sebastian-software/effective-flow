#!/bin/sh
set -eu

# Development variant of `install-skill.sh local`: build this checkout and
# symlink the portable `effective-flow` skill into the Claude Code and Codex
# skills directories instead of copying it.
ROOT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
INSTALL_MODE=link
# shellcheck source=local-common.sh
. "$ROOT_DIR/local-common.sh"

effective_flow_deploy
