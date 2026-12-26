# shellcheck shell=sh
# Shared installer logic for install-skill.sh and local-link.sh.
#
# Two installation paths live here:
#
#   * Local deployment of this checkout's portable build, used by
#     `install-skill.sh local` (copy) and `local-link.sh` (symlink). The entry
#     scripts set ROOT_DIR and INSTALL_MODE (copy|link), source this file and call
#     `effective_flow_deploy`. Only the install strategy (cp -R plus ownership
#     marker / ln -s) and the final report differ between the two; everything
#     else is identical, so it lives here to avoid drift.
#
#   * The default mode of install-skill.sh, which installs and updates the
#     published portable build through the DALO skill manager
#     (`effective_flow_install_through_dalo`) and migrates away the artifacts a
#     previous local installation left behind.
#
# Older versions of this file installed native Claude Code and Codex builds with
# agent sidecars. Both paths still clean those up; neither creates any.

CLAUDE_HOME="${CLAUDE_HOME:-$HOME/.claude}"
CODEX_HOME="${CODEX_HOME:-$HOME/.codex}"
CLAUDE_SKILLS="$CLAUDE_HOME/skills"
CLAUDE_AGENTS="$CLAUDE_HOME/agents"
CODEX_SKILLS="$HOME/.agents/skills"
CODEX_AGENTS="$CODEX_HOME/agents"
DIST_ROOT="${DIST_ROOT:-$ROOT_DIR/dist}"
CLAUDE_AGENT_MANIFEST="$CLAUDE_AGENTS/.effective-flow-agents.manifest"
CODEX_AGENT_MANIFEST="$CODEX_AGENTS/.effective-flow-agents.manifest"

# Frozen migration allowlists. These are names the direct installer historically
# created itself; cleanup must never infer ownership from a broad prefix glob.
EFFECTIVE_FLOW_OWNED_WORKERS='code-documenter code-validator docs-writer e2e-tester frontend-reviewer generic-implementer marketing-writer nodejs-implementer nodejs-reviewer rust-implementer rust-reviewer test-writer ui-implementer'
LEGACY_SF_SKILLS='sf-apply sf-apply-issues sf-apply-plan sf-apply-review sf-build sf-code-documenter sf-code-validator sf-commit sf-docs sf-docs-writer sf-e2e-tester sf-fix sf-frontend-reviewer sf-investigate sf-maintain sf-nodejs-implementer sf-nodejs-reviewer sf-open-plans sf-plan sf-plan-issues sf-pr sf-refactor sf-review sf-rust-implementer sf-rust-reviewer sf-setup sf-test-writer sf-ui-implementer sf-version'

# --- Local copy and link installation -----------------------------------------
#
# Effective Flow installs as a single directory skill named `effective-flow`. We
# only ever create or replace the `effective-flow` subdirectory (via copy or
# symlink per INSTALL_MODE). The parent skills directory (which may be an
# external symlink shared with other skills) is never removed or replaced.

# A copy carries this file. It names the physical path of its own directory, so
# a copy taken elsewhere, or placed by someone else, proves nothing.
EFFECTIVE_FLOW_COPY_MARKER=.effective-flow-local-copy

# Work directory beside the skill slot. It holds the staged installation as
# `new` and the replaced one as `previous`, one level deeper than a harness looks
# for skills. The name is reserved for this installer, so a leftover from an
# interrupted run may be cleared.
EFFECTIVE_FLOW_STAGING=.effective-flow.staging

effective_flow_exists() {
  [ -e "$1" ] || [ -L "$1" ]
}

effective_flow_physical_dir() {
  (CDPATH='' cd -- "$1" 2>/dev/null && pwd -P)
}

effective_flow_copy_marker_content() {
  printf 'format=1\npath=%s\n' "$1"
}

# Called with an expanded glob: succeeds when its first match is a non-empty file.
effective_flow_has_content() {
  [ -f "$1" ] && [ -s "$1" ]
}

# Check the build before anything is replaced. Every tool and worker source of
# this checkout must have its built counterpart.
validate_portable_distribution() {
  built="$1"

  if [ ! -d "$built" ] || [ -L "$built" ]; then
    printf 'Portable skill not found: %s\n' "$built" >&2
    return 1
  fi
  if ! effective_flow_names_skill "$built"; then
    printf 'Portable skill is incomplete: %s/SKILL.md does not declare effective-flow\n' "$built" >&2
    return 1
  fi
  if ! effective_flow_has_content "$built"/shared/*.md ||
    ! effective_flow_has_content "$built"/scripts/*.mjs; then
    printf 'Portable skill is incomplete: shared/ or scripts/ is empty in %s\n' "$built" >&2
    return 1
  fi
  for source_file in "$ROOT_DIR"/src/tools/*.md "$ROOT_DIR"/src/agents/*.md; do
    source_name="$(basename "$source_file")"
    case "$source_file" in
      "$ROOT_DIR"/src/agents/*) built_file="$built/workers/effective-flow-$source_name" ;;
      *) built_file="$built/tools/$source_name" ;;
    esac
    if ! effective_flow_has_content "$built_file"; then
      printf 'Portable skill is incomplete, missing: %s\n' "$built_file" >&2
      return 1
    fi
  done
  if effective_flow_exists "$built/$EFFECTIVE_FLOW_COPY_MARKER"; then
    printf 'Build output must not contain the local copy marker: %s\n' \
      "$built/$EFFECTIVE_FLOW_COPY_MARKER" >&2
    return 1
  fi
}

# Bring a skills directory back to a state without a work directory: put the
# previous installation back when the slot is empty, then drop the rest. This
# finishes a successful swap, undoes a failed one and clears an interrupted run.
effective_flow_settle_slot() {
  settle_slot="$1/effective-flow"
  settle_work="$1/$EFFECTIVE_FLOW_STAGING"

  if [ ! -L "$settle_work" ] && effective_flow_exists "$settle_work/previous" &&
    ! effective_flow_exists "$settle_slot"; then
    if ! mv "$settle_work/previous" "$settle_slot"; then
      printf 'Could not restore the previous installation; it is kept in %s\n' \
        "$settle_work/previous" >&2
      return 1
    fi
  fi
  rm -rf "$settle_work"
}

# Build the complete installation in the work directory without touching the slot.
effective_flow_stage_slot() {
  stage_built="$1"
  stage_dir="$2"
  stage_new="$stage_dir/$EFFECTIVE_FLOW_STAGING/new"

  effective_flow_settle_slot "$stage_dir" || return 1
  mkdir "$stage_dir/$EFFECTIVE_FLOW_STAGING" || return 1
  if [ "$INSTALL_MODE" = link ]; then
    ln -s "$stage_built" "$stage_new" || return 1
  else
    cp -R "$stage_built" "$stage_new" || return 1
    effective_flow_copy_marker_content "$stage_dir/effective-flow" \
      > "$stage_new/$EFFECTIVE_FLOW_COPY_MARKER" || return 1
  fi
}

effective_flow_swap_slot() {
  swap_slot="$1/effective-flow"
  swap_work="$1/$EFFECTIVE_FLOW_STAGING"

  if effective_flow_exists "$swap_slot"; then
    mv "$swap_slot" "$swap_work/previous" || return 1
  fi
  mv "$swap_work/new" "$swap_slot" || return 1
}

# Install the built skill into every given physical skills directory. All of them
# are staged before the first one is swapped, so a failed copy changes none. A
# failed swap takes the already swapped ones back, so the harnesses never end up
# on different installations unnoticed.
effective_flow_install_slots() {
  slots_built="$1"
  shift

  slots_failed=''
  slots_swapping=false
  for slots_dir in "$@"; do
    if ! effective_flow_stage_slot "$slots_built" "$slots_dir"; then
      slots_failed="$slots_dir"
      break
    fi
  done
  if [ -z "$slots_failed" ]; then
    slots_swapping=true
    for slots_dir in "$@"; do
      if ! effective_flow_swap_slot "$slots_dir"; then
        slots_failed="$slots_dir"
        break
      fi
    done
  fi

  slots_status=0
  if [ -n "$slots_failed" ]; then
    slots_status=1
    printf 'Could not install effective-flow into %s\n' "$slots_failed" >&2
    if [ "$slots_swapping" = true ]; then
      # Emptying the slot is enough; settling puts the previous installation back.
      for slots_dir in "$@"; do
        [ "$slots_dir" != "$slots_failed" ] || break
        mv "$slots_dir/effective-flow" "$slots_dir/$EFFECTIVE_FLOW_STAGING/new" || :
      done
    fi
  fi

  for slots_dir in "$@"; do
    # After a failed swap only a slot that could not be taken back lacks `new`.
    slots_state='the previous state was kept'
    if [ "$slots_swapping" = true ] &&
      ! effective_flow_exists "$slots_dir/$EFFECTIVE_FLOW_STAGING/new"; then
      slots_state='the new installation is in place'
    fi
    if ! effective_flow_settle_slot "$slots_dir"; then
      slots_status=1
    elif [ -n "$slots_failed" ]; then
      printf '%s/effective-flow: %s\n' "$slots_dir" "$slots_state" >&2
    fi
  done
  return "$slots_status"
}

# --- Cleanup of native agent sidecars -----------------------------------------

is_owned_agent_name() {
  candidate="$1"
  extension="$2"
  case "$candidate" in
    */*|.|..|'') return 1 ;;
    effective-flow-*".$extension")
      worker_name="${candidate%."$extension"}"
      worker_suffix="${worker_name#effective-flow-}"
      case "$worker_suffix" in
        ''|*[!a-z0-9-]*|-*|*-) return 1 ;;
        *) return 0 ;;
      esac
      ;;
    *) return 1 ;;
  esac
}

# The one test for an agent ownership manifest: only a readable regular file is
# ownership evidence. A link of that name was placed by someone else, and
# following it would let its target authorize deletions.
effective_flow_manifest_usable() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ -r "$1" ]
}

# Succeeds, with a warning, when something unusable occupies the manifest path. A
# refused manifest deletes nothing, and callers must not fall back to historical
# names either.
effective_flow_manifest_refused() {
  if effective_flow_manifest_usable "$1" || ! effective_flow_exists "$1"; then
    return 1
  fi
  refused_reason='it is not a readable regular file'
  if [ -L "$1" ]; then
    refused_reason='it is a symbolic link'
  fi
  printf 'Warning: ignored the agent ownership manifest %s because %s; no agent was removed\n' \
    "$1" "$refused_reason" >&2
}

# The caller has checked that the manifest is usable.
remove_recorded_agents() {
  dest_dir="$1"
  manifest="$2"
  extension="$3"

  while IFS= read -r owned_name || [ -n "$owned_name" ]; do
    is_owned_agent_name "$owned_name" "$extension" || continue
    owned_path="$dest_dir/$owned_name"
    # A manifest only owns files and links. Never turn a corrupt manifest into
    # recursive directory deletion.
    if [ ! -d "$owned_path" ] || [ -L "$owned_path" ]; then
      rm -f "$owned_path" || return 1
    fi
  done < "$manifest"
}

# Remove every sidecar an earlier installer left for one harness. An ownership
# manifest decides alone when it exists. Releases before ownership manifests
# installed only the fixed historical names, so without a manifest those exact
# names are removed and similarly named files stay.
cleanup_native_agents() {
  cleanup_harness="$1"
  cleanup_dir="$2"
  cleanup_manifest="$3"
  cleanup_extension="$4"

  if effective_flow_manifest_refused "$cleanup_manifest"; then
    return 0
  fi
  if effective_flow_manifest_usable "$cleanup_manifest"; then
    effective_flow_migrate_recorded_agents \
      "$cleanup_harness" "$cleanup_dir" "$cleanup_manifest" "$cleanup_extension" || return 1
  else
    for worker in $EFFECTIVE_FLOW_OWNED_WORKERS; do
      old="$cleanup_dir/effective-flow-$worker.$cleanup_extension"
      if [ -f "$old" ] || [ -L "$old" ]; then
        rm -f "$old" || return 1
      fi
    done
  fi
  cleanup_retired_agent_entries "$cleanup_dir" "$cleanup_extension"
}

# Remove only retired skill names that an earlier installer actually created.
cleanup_retired_skill_entries() {
  dir="$1"
  [ -d "$dir" ] || return 0
  for legacy_name in firmo $LEGACY_SF_SKILLS; do
    old="$dir/$legacy_name"
    [ -e "$old" ] || [ -L "$old" ] || continue
    rm -rf "$old"
  done
}

cleanup_retired_agent_entries() {
  dir="$1"
  extension="$2"
  [ -d "$dir" ] || return 0
  for worker in $EFFECTIVE_FLOW_OWNED_WORKERS; do
    for legacy_prefix in firmo sf; do
      old="$dir/$legacy_prefix-$worker.$extension"
      [ -e "$old" ] || [ -L "$old" ] || continue
      rm -f "$old"
    done
  done
}

# Extract the effective-flow version string (e.g. "1.43.0 (22024cf)") the build
# stamped into the router SKILL.md, so the install report can name what was just
# placed.
effective_flow_installed_version() {
  skill_md="$DIST_ROOT/portable/effective-flow/SKILL.md"
  [ -f "$skill_md" ] || return 0
  sed -n 's/.*(version \(.*\))\..*/\1/p' "$skill_md"
}

effective_flow_report() {
  version="$(effective_flow_installed_version)"
  if [ -n "$version" ]; then
    printf 'effective-flow %s\n' "$version"
  fi
  if [ "$INSTALL_MODE" = link ]; then
    printf 'Linked effective-flow skill to %s/portable/effective-flow from:\n' "$DIST_ROOT"
    printf '  Claude Code: %s/effective-flow\n' "$CLAUDE_SKILLS"
    printf '  Codex:       %s/effective-flow\n' "$CODEX_SKILLS"
  else
    printf 'Deployed effective-flow skill to:\n'
    printf '  Claude Code: %s/effective-flow\n' "$CLAUDE_SKILLS"
    printf '  Codex:       %s/effective-flow\n' "$CODEX_SKILLS"
    # A local copy claims the skill slot outright, so a DALO-managed link that
    # occupied it before is gone. Say so instead of letting the next DALO run
    # surprise the developer.
    printf 'The skill slot is now installer-owned; dalo sync --check reports a conflict for it\n'
    printf 'until the default installer mode runs again.\n'
    # Backticks are intentional literal CLI notation in this user-facing text.
    # shellcheck disable=SC2016
    printf 'Alternatively install as a standard agent skill via `npx skills`, or link it with dalo.\n'
  fi
}

effective_flow_deploy_from_dist() {
  deploy_built="$DIST_ROOT/portable/effective-flow"
  validate_portable_distribution "$deploy_built" || return 1

  mkdir -p "$CLAUDE_SKILLS" "$CODEX_SKILLS" || return 1
  deploy_claude="$(effective_flow_physical_dir "$CLAUDE_SKILLS")" || return 1
  deploy_codex="$(effective_flow_physical_dir "$CODEX_SKILLS")" || return 1
  # Both harnesses may share one skills directory through a symlink; its slot is
  # then installed once.
  if [ "$deploy_claude" = "$deploy_codex" ]; then
    effective_flow_install_slots "$deploy_built" "$deploy_claude" || return 1
  else
    effective_flow_install_slots "$deploy_built" "$deploy_claude" "$deploy_codex" || return 1
  fi

  # --- Cleanup native sidecars, retired firmo-/sf-* installs and the old Claude
  # marketplace ---
  cleanup_native_agents Claude "$CLAUDE_AGENTS" "$CLAUDE_AGENT_MANIFEST" md || return 1
  cleanup_native_agents Codex "$CODEX_AGENTS" "$CODEX_AGENT_MANIFEST" toml || return 1
  cleanup_retired_skill_entries "$CLAUDE_SKILLS"
  cleanup_retired_skill_entries "$CODEX_SKILLS"
  cleanup_retired_skill_entries "$CODEX_HOME/skills"
  rm -rf "$CLAUDE_HOME/plugins/marketplaces/sf-claude-plugin"

  effective_flow_report
}

effective_flow_deploy() {
  node "$ROOT_DIR/build.mjs" || return 1
  DIST_ROOT="$ROOT_DIR/dist"
  effective_flow_deploy_from_dist
}

# The optional second argument is a remediation line printed below the generic
# message, so one missing command produces one coherent report instead of two
# separate checks each printing their own half.
effective_flow_require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    printf 'Required command not found: %s\n' "$1" >&2
    if [ -n "${2:-}" ]; then
      printf '%s\n' "$2" >&2
    fi
    exit 1
  fi
}

# --- DALO driver -------------------------------------------------------------
#
# The default mode of install-skill.sh installs and updates the published
# portable build through the DALO skill manager. Every command behaviour the
# driver relies on was verified against DALO 0.9.2.

EFFECTIVE_FLOW_DALO_SOURCE=effective-flow
EFFECTIVE_FLOW_DALO_SLOT=effective-flow
EFFECTIVE_FLOW_DALO_HOMEPAGE='https://github.com/sebastian-software/dalo'
EFFECTIVE_FLOW_DEFAULT_CATALOG_URL='https://github.com/sebastian-software/effective-flow.git'

# Resolve the catalog Git URL. EFFECTIVE_FLOW_REPO overrides it and the legacy
# FIRMO_REPO is still honoured; both accept a full clone URL or an `owner/name`
# GitHub slug. The override is what allows exercising the driver against a local
# Git fixture without network access.
effective_flow_catalog_url() {
  configured="${EFFECTIVE_FLOW_REPO:-}"
  if [ -z "$configured" ]; then
    configured="${FIRMO_REPO:-}"
  fi
  if [ -z "$configured" ]; then
    printf '%s\n' "$EFFECTIVE_FLOW_DEFAULT_CATALOG_URL"
    return 0
  fi

  # A slug carries no scheme, no `host:path` SSH prefix, no leading path
  # separator and exactly one slash. Everything else is already a clone URL and
  # is passed through untouched.
  case "$configured" in
    *://* | *:*/* | /* | ./* | ../* | */*/*) printf '%s\n' "$configured" ;;
    */*) printf 'https://github.com/%s.git\n' "$configured" ;;
    *) printf '%s\n' "$configured" ;;
  esac
}

# --- Migration off a local installation ---------------------------------------
#
# The local commands place a copy or a link in the harness skill directories, and
# older installers also placed native agents. DALO cannot adopt any of it. The
# driver therefore removes what this project provably owns before DALO claims the
# slot. The migration acts only when leftovers exist, which makes it idempotent
# without a state file.

# Remove the agents an ownership manifest records, then the manifest itself.
# `remove_recorded_agents` is manifest-scoped and already ignores path-traversal
# entries, so a corrupt manifest cannot widen the removal.
effective_flow_migrate_recorded_agents() {
  migrate_harness="$1"
  migrate_dir="$2"
  migrate_manifest="$3"
  migrate_extension="$4"

  if effective_flow_manifest_refused "$migrate_manifest"; then
    return 0
  fi
  effective_flow_manifest_usable "$migrate_manifest" || return 0

  migrate_count=0
  while IFS= read -r migrate_name || [ -n "$migrate_name" ]; do
    is_owned_agent_name "$migrate_name" "$migrate_extension" || continue
    migrate_path="$migrate_dir/$migrate_name"
    if [ -e "$migrate_path" ] || [ -L "$migrate_path" ]; then
      migrate_count=$((migrate_count + 1))
    fi
  done < "$migrate_manifest"

  remove_recorded_agents "$migrate_dir" "$migrate_manifest" "$migrate_extension" || return 1
  if [ "$migrate_count" -gt 0 ]; then
    printf 'Removed %s native %s agent(s) recorded in %s\n' \
      "$migrate_count" "$migrate_harness" "$migrate_manifest"
  fi
  rm -f "$migrate_manifest" || return 1
  printf 'Removed the native %s agent manifest %s\n' "$migrate_harness" "$migrate_manifest"
}

# Read the `name` field a file declares in its leading YAML frontmatter. Only the
# block between the opening `---` and the next `---` counts, so a `name:` line in
# the document body cannot fake the declaration. Emits nothing when the file has
# no frontmatter or declares no name.
effective_flow_frontmatter_name() {
  frontmatter_path="$1"
  frontmatter_first="$(sed -n -e '1s/[[:space:]]*$//' -e '1p' "$frontmatter_path")"
  [ "$frontmatter_first" = '---' ] || return 0

  sed -n -e '1d' -e '/^---[[:space:]]*$/q' -e 's/^name:[[:space:]]*//p' "$frontmatter_path" |
    sed -n -e '1s/[[:space:]]*$//' -e '1p'
}

# Whether a directory holds a regular SKILL.md declaring `name: effective-flow`.
effective_flow_names_skill() {
  named_skill_md="$1/SKILL.md"
  if [ ! -f "$named_skill_md" ] || [ -L "$named_skill_md" ]; then
    return 1
  fi
  [ "$(effective_flow_frontmatter_name "$named_skill_md")" = effective-flow ]
}

# Directory shape is no proof of ownership: `npx skills add --copy` and a
# hand-placed skill both create a real directory in exactly this slot. A directory
# therefore counts as a native install only with the signature the former native
# installers produced: the declared skill name and no `workers/` entry. Bundled
# worker contracts belong to the portable build, which a native installer never
# wrote.
effective_flow_is_native_skill_install() {
  native_slot="$1"

  if effective_flow_exists "$native_slot/workers"; then
    return 1
  fi
  effective_flow_names_skill "$native_slot"
}

# Whether a directory is the copy `install-skill.sh local` put at exactly this
# place. The marker must be a regular file with the known format whose recorded
# path is the directory's own; every other marker proves nothing.
effective_flow_is_marked_copy() {
  marked_slot="$1"
  marked_file="$marked_slot/$EFFECTIVE_FLOW_COPY_MARKER"

  if [ ! -f "$marked_file" ] || [ -L "$marked_file" ]; then
    return 1
  fi
  marked_parent="$(effective_flow_physical_dir "$(dirname "$marked_slot")")" || return 1
  marked_content="$(cat "$marked_file" 2>/dev/null)" || return 1
  marked_expected="$(effective_flow_copy_marker_content "$marked_parent/effective-flow")"
  [ "$marked_content" = "$marked_expected" ] || return 1
  effective_flow_names_skill "$marked_slot"
}

# Reclaim a target skill slot only on one of three proofs: a symlink into this
# checkout's dist/ (link mode, including a dangling link into a former native
# build), the marker of a local copy, or the agent manifest of a former native
# installer together with a native directory. Anything else is left alone — a
# symlink pointing elsewhere, including a DALO-managed link into the DALO store,
# and a real directory a skill manager or a human placed there. Whatever the
# migration declines to remove is caught afterwards by `dalo sync --check`, which
# blocks on an unmanaged entry, so the run still fails loudly instead of silently
# deleting foreign content.
#
# `slot_installed` states whether this harness's agent manifest existed when the
# migration began — a file only the former native installer wrote. Content alone
# never qualifies: a directory carrying the native signature can still be a fork
# or a hand-placed copy, and identity is not ownership.
effective_flow_migrate_skill_slot() {
  slot_harness="$1"
  slot_path="$2"
  slot_installed="${3:-false}"

  if [ -L "$slot_path" ]; then
    slot_target="$(readlink "$slot_path" 2>/dev/null || printf '')"
    case "$slot_target" in
      */../* | */..) return 0 ;;
      "$DIST_ROOT"/*) ;;
      *) return 0 ;;
    esac
  elif [ -d "$slot_path" ]; then
    if ! effective_flow_is_marked_copy "$slot_path"; then
      if [ "$slot_installed" != true ]; then
        printf 'Left %s untouched: no local copy marker and no %s agent manifest proves this installer created it\n' \
          "$slot_path" "$slot_harness"
        return 0
      fi
      if ! effective_flow_is_native_skill_install "$slot_path"; then
        printf 'Left %s untouched: it is neither a marked local copy nor a native %s skill install\n' \
          "$slot_path" "$slot_harness"
        return 0
      fi
    fi
  else
    return 0
  fi

  rm -rf "$slot_path" || return 1
  printf 'Removed the local %s skill install %s\n' "$slot_harness" "$slot_path"
}

# Membership test against the space-separated list of DALO targets that linked
# successfully.
effective_flow_target_linked() {
  case " $2 " in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

# Migrate only the harnesses named in the list of successfully linked DALO
# targets. DALO materializes into linked targets only, so removing the local
# install of a harness whose link failed would leave that harness with nothing in
# its place while the run continues. Report every removal on its own line, and
# stay silent when there is nothing to migrate.
effective_flow_migrate_local_install() {
  migrate_targets="${1:-}"

  # Capture the manifest evidence before the agent step runs: that step removes
  # the manifest, so a later check would always find it gone and no real
  # directory would ever be reclaimed.
  claude_recorded=false
  codex_recorded=false
  if effective_flow_manifest_usable "$CLAUDE_AGENT_MANIFEST"; then
    claude_recorded=true
  fi
  if effective_flow_manifest_usable "$CODEX_AGENT_MANIFEST"; then
    codex_recorded=true
  fi

  if effective_flow_target_linked claude "$migrate_targets"; then
    effective_flow_migrate_recorded_agents \
      Claude "$CLAUDE_AGENTS" "$CLAUDE_AGENT_MANIFEST" md || return 1
    effective_flow_migrate_skill_slot \
      Claude "$CLAUDE_SKILLS/effective-flow" "$claude_recorded" || return 1
  else
    printf 'Left the local Claude install in place: its DALO target did not link\n'
  fi

  if effective_flow_target_linked codex "$migrate_targets"; then
    effective_flow_migrate_recorded_agents \
      Codex "$CODEX_AGENTS" "$CODEX_AGENT_MANIFEST" toml || return 1
    effective_flow_migrate_skill_slot \
      Codex "$CODEX_SKILLS/effective-flow" "$codex_recorded" || return 1
  else
    printf 'Left the local Codex install in place: its DALO target did not link\n'
  fi
}

# Drop the work directory an interrupted local installation left in the linked
# harnesses. Called only after DALO verified its result. DALO fills the slot, so a
# filled slot says nothing about `previous`: that may be the only copy of an
# installation nobody proved to be ours, and it is kept and named. A link of the
# work directory's name is not this installer's and stays as well.
effective_flow_discard_interrupted_install() {
  for discard_target in claude codex; do
    effective_flow_target_linked "$discard_target" "$1" || continue
    case "$discard_target" in
      claude) discard_dir="$CLAUDE_SKILLS" ;;
      *) discard_dir="$CODEX_SKILLS" ;;
    esac
    discard_work="$discard_dir/$EFFECTIVE_FLOW_STAGING"
    if [ ! -d "$discard_work" ] || [ -L "$discard_work" ]; then
      continue
    fi
    if effective_flow_exists "$discard_work/previous"; then
      printf 'Kept the earlier installation an interrupted local install left in %s\n' \
        "$discard_work/previous"
      continue
    fi
    # A dangling link in the slot is no installation.
    [ -e "$discard_dir/effective-flow" ] || continue
    if rm -rf "$discard_work"; then
      printf 'Removed the interrupted local install %s\n' "$discard_work"
    else
      printf 'Warning: could not remove the interrupted local install %s\n' "$discard_work" >&2
    fi
  done
}

# --- DALO command helpers ----------------------------------------------------

# `dalo --json source list` pretty-prints one field per line, so the registered
# entry is located by collapsing the document and splitting it back into one line
# per object. Emits nothing when the source is not registered. Verified against
# DALO 0.9.2.
# A pipeline reports only its last command's status, so the listing runs on its
# own first. Otherwise a broken store would look exactly like an unregistered
# source, and the run would fail later with a misattributed "already exists".
effective_flow_dalo_source_entry() {
  if ! source_list_output="$(dalo --json source list 2>&1)"; then
    printf '%s\n' "$source_list_output" >&2
    printf 'DALO could not list its sources, so whether %s is registered is unknown.\n' \
      "$EFFECTIVE_FLOW_DALO_SOURCE" >&2
    return 1
  fi

  printf '%s\n' "$source_list_output" |
    tr -d ' \n\t' |
    tr '{' '\n' |
    grep "\"id\":\"$EFFECTIVE_FLOW_DALO_SOURCE\"" |
    sed -n '1p'
}

# Whether DALO can actually resolve the skill, read from `dalo --json status`.
#
# This exists because an exit code is not that answer. `dalo source select`
# prints "installation policy: blocked until risk is explicitly accepted" and
# still exits 0, so a run that gates on its status walks straight past an
# unapproved skill, migrates the local install away and only then fails at
# `dalo sync --check` — leaving the harness with nothing installed. Verified
# against DALO 0.9.2.
#
# `resolution` reports the state per skill, separately from `unmanaged_skills`.
# That separation is the point: the unmanaged entry is the local install this
# migration is about to clear, while a pending approval or a blocked audit is a
# decision only the operator can make. Each array is extracted by its own key, so
# the check does not depend on the order of the keys around it.
#
# Exit status: 0 resolvable, 1 pending approval, 2 the state could not be read,
# 3 not resolvable for some other reason. Callers that only gate on
# installability keep treating every non-zero status as "do not proceed"; the
# blocked-advance report needs the finer answers, because it names a remedy and
# a remedy for the wrong cause is worse than none. `pending_approval_skills` is
# the only bucket that proves a missing approval record — a `blocked_skills`
# entry or an absent one is a different block, and telling an already-approved
# operator to approve again would leave the real cause unexplained.
effective_flow_dalo_resolvable() {
  if ! status_output="$(dalo --json status 2>&1)"; then
    printf '%s\n' "$status_output" >&2
    printf 'DALO could not report its status, so whether %s is installable is unknown.\n' \
      "$EFFECTIVE_FLOW_DALO_SLOT" >&2
    return 2
  fi

  status_flat="$(printf '%s\n' "$status_output" | tr -d ' \n\t')"
  status_ref="\"source_ref\":\"$EFFECTIVE_FLOW_DALO_SOURCE:$EFFECTIVE_FLOW_DALO_SLOT\""

  status_pending="$(printf '%s\n' "$status_flat" |
    sed -n 's/.*"pending_approval_skills":\(\[[^]]*\]\).*/\1/p')"
  case "$status_pending" in
    *"$status_ref"*) return 1 ;;
  esac

  status_blocked="$(printf '%s\n' "$status_flat" |
    sed -n 's/.*"blocked_skills":\(\[[^]]*\]\).*/\1/p')"
  case "$status_blocked" in
    *"$status_ref"*) return 3 ;;
  esac

  status_active="$(printf '%s\n' "$status_flat" |
    sed -n 's/.*"active_skills":\(\[[^]]*\]\).*/\1/p')"
  case "$status_active" in
    *"$status_ref"*) return 0 ;;
    *) return 3 ;;
  esac
}

effective_flow_dalo_source_url() {
  printf '%s\n' "$1" | sed -n 's/.*,"url":"\([^"]*\)".*/\1/p' | sed -n '1p'
}

# `source select` (first install) and `source refresh --advance` (update) both
# fail with a message that embeds the staged audit path. That path is derived
# from the candidate's content hash and therefore has to be read from the failing
# command rather than reconstructed. Verified against DALO 0.9.2; a future DALO
# release that exposes the staged path as a JSON field should replace this text
# extraction. The installer never accepts the risk itself and never suggests a
# reason: the reason is the operator's own declaration.
#
# DALO gates an update behind two independent acceptances: the staged audit that
# releases the catalog advance, and the approval record that lets `dalo sync`
# materialize the skill. Neither implies the other, so a blocked gate also reads
# the resolution state and names every step that is still open — otherwise the
# operator resolves one, reruns, and is stopped by the other.
effective_flow_dalo_guarded() {
  gate_step="$1"
  shift
  if gate_output="$(dalo "$@" 2>&1)"; then
    if [ -n "$gate_output" ]; then
      printf '%s\n' "$gate_output"
    fi
    return 0
  fi

  printf '%s\n' "$gate_output" >&2
  gate_path="$(printf '%s\n' "$gate_output" |
    sed -n "s/.*dalo audit '\([^']*\)'.*/\1/p" | sed -n '1p')"
  if [ -z "$gate_path" ]; then
    printf 'DALO failed during %s.\n' "$gate_step" >&2
    exit 1
  fi

  printf "DALO's security audit blocks the effective-flow skill, so %s stopped.\n" "$gate_step" >&2
  printf 'Review the staged copy and, if you accept its findings, run:\n' >&2
  printf "  dalo audit '%s' --accept-risk \"<reason>\"\n" "$gate_path" >&2

  # The probe enriches the report; it must never replace it, and it names a
  # remedy only for the state it can actually prove. A skill that is already
  # approved keeps today's single-remedy output; a missing approval record earns
  # the second command; every other non-resolvable state says so instead of
  # asserting a cause it does not know.
  if effective_flow_dalo_resolvable; then
    gate_resolution=0
  else
    gate_resolution=$?
  fi
  case "$gate_resolution" in
    1)
      printf 'The skill also carries no approval record, so both acceptance steps are open;\n' >&2
      printf 'run this one too before starting the installer again:\n' >&2
      printf '  dalo approve skill %s --accept-risk "<reason>"\n' \
        "$EFFECTIVE_FLOW_DALO_SOURCE:$EFFECTIVE_FLOW_DALO_SLOT" >&2
      ;;
    2)
      printf 'Whether an approval record is also missing could not be determined; run "dalo status".\n' >&2
      ;;
    3)
      printf 'DALO also reports %s as not installable for another reason; run "dalo status"\n' \
        "$EFFECTIVE_FLOW_DALO_SLOT" >&2
      printf 'for that state. It is not a missing approval record.\n' >&2
      ;;
  esac

  printf 'Write <reason> yourself; this installer never accepts risk on your behalf.\n' >&2
  printf 'Then run this installer again.\n' >&2
  exit 1
}

effective_flow_dalo_report() {
  report_targets="$1"
  printf 'Effective Flow is installed and managed by DALO.\n'
  printf 'Linked harness targets:%s\n' "$report_targets"
  printf 'DALO materializes the released portable build: one skill with bundled worker contracts\n'
  printf 'under workers/. Run "dalo status" for the installed locations, or\n'
  printf './install-skill.sh local to install the build of the current checkout instead.\n'
}

effective_flow_install_through_dalo() {
  effective_flow_require_command dalo \
    "Install DALO first: $EFFECTIVE_FLOW_DALO_HOMEPAGE"

  catalog_url="$(effective_flow_catalog_url)"

  dalo init

  # `dalo target link` creates a missing harness directory, so a single failure
  # is tolerated; only losing both targets leaves nothing to sync into.
  dalo_targets=''
  for dalo_target in claude codex; do
    if dalo target link "$dalo_target"; then
      dalo_targets="$dalo_targets $dalo_target"
    else
      printf 'DALO could not link the %s target; continuing without it.\n' "$dalo_target" >&2
    fi
  done
  if [ -z "$dalo_targets" ]; then
    printf 'DALO linked no harness target, so there is nothing to install into.\n' >&2
    exit 1
  fi

  # `source add-catalog` is not idempotent, so it runs only for an unregistered
  # source. A registered source pointing elsewhere is reported, never silently
  # re-pointed.
  source_entry="$(effective_flow_dalo_source_entry)" || exit 1
  if [ -z "$source_entry" ]; then
    dalo source add-catalog "$EFFECTIVE_FLOW_DALO_SOURCE" "$catalog_url"
    source_registered=false
  else
    registered_url="$(effective_flow_dalo_source_url "$source_entry")"
    if [ -n "$registered_url" ] && [ "$registered_url" != "$catalog_url" ]; then
      printf 'The registered DALO source %s points at a different repository.\n' \
        "$EFFECTIVE_FLOW_DALO_SOURCE" >&2
      printf '  registered: %s\n' "$registered_url" >&2
      printf '  requested:  %s\n' "$catalog_url" >&2
      printf 'Re-point or remove the source yourself, then run this installer again.\n' >&2
      exit 1
    fi
    source_registered=true
  fi

  effective_flow_dalo_guarded 'the skill selection' \
    source select "$EFFECTIVE_FLOW_DALO_SOURCE" "$EFFECTIVE_FLOW_DALO_SLOT"
  # The catalog pin is deliberate, so an already-registered source only moves to
  # a newer release through an explicit advance.
  if [ "$source_registered" = true ]; then
    effective_flow_dalo_guarded 'the catalog advance' \
      source refresh "$EFFECTIVE_FLOW_DALO_SOURCE" --advance
  fi

  # Nothing is removed before DALO can prove it will install the replacement.
  # The audit-gated commands above report a block without failing, so this is the
  # step that actually stops an unapproved run — before the migration, never
  # after it.
  #
  # This gate needs no aggregation of its own, and that asymmetry is deliberate:
  # by the time it runs, the advance has already resolved, so the only remaining
  # open step is the approval record it names here. Making it symmetric with the
  # blocked-advance report would add a second lookup with nothing left to find.
  if ! effective_flow_dalo_resolvable; then
    printf 'DALO cannot install %s yet, so nothing was removed.\n' \
      "$EFFECTIVE_FLOW_DALO_SLOT" >&2
    printf 'Its security audit needs an explicit decision. Review the findings with\n' >&2
    printf '"dalo audit %s" and, if you accept them, run:\n' \
      "$EFFECTIVE_FLOW_DALO_SOURCE:$EFFECTIVE_FLOW_DALO_SLOT" >&2
    printf '  dalo approve skill %s --accept-risk "<reason>"\n' \
      "$EFFECTIVE_FLOW_DALO_SOURCE:$EFFECTIVE_FLOW_DALO_SLOT" >&2
    printf 'Write <reason> yourself; this installer never accepts risk on your behalf.\n' >&2
    printf 'Run "dalo status" for the exact blocking state, then run this installer again.\n' >&2
    exit 1
  fi

  # Free the slot before DALO claims it, for the linked targets only: a harness
  # DALO cannot materialize into must keep its local install. Bare `dalo sync`
  # exits 0 even when an unmanaged entry blocks a slot, so only `--check` turns a
  # failed migration into a visible failure.
  effective_flow_migrate_local_install "$dalo_targets" || exit 1

  if ! dalo sync --check; then
    printf 'DALO reports state that needs review; the report above names what is blocked.\n' >&2
    printf 'Resolve it and run this installer again.\n' >&2
    exit 1
  fi

  effective_flow_discard_interrupted_install "$dalo_targets"
  effective_flow_dalo_report "$dalo_targets"
}
