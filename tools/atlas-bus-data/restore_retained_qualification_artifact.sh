#!/usr/bin/env bash
set -euo pipefail
# These are the only authenticated artifacts approved for this recovery.
case "${1:-}" in
  run75)
    id=12275615359
    sha=5cad24e0a47a4c77a8ec8616d746bf9f538404420fcb9505f297607632e1a471
    size=2549732499
    destination=retained-run75
    prefixes=(candidate-site review-checkpoint)
    ;;
  prepared)
    id=16993115726
    sha=8b6cf20cb8e560dd2d765a923f5a6380f1248c5b4cfdeb1d64f7394822eeb488
    size=4045760039
    destination=retained-prepared
    prefixes=(pages-site/atlas/data pages-site/atlas/config/atlas-release.json qualification-evidence/candidate-validation.json)
    ;;
  diagnostics)
    id=16992996349
    sha=4fa2a465c06757d284f8c7422203facb9c6e68c0665a144e9e9c38e050cc0cf2
    size=38402
    destination=retained-diagnostics
    prefixes=(candidate-validation.json deterministic-atlas-suite.log primary-source-checkpoint.json python-national-suite.log root-health.json sprint18-application-suite.log sprint18-python-national-suite.log)
    ;;
  *) echo 'Unknown retained artifact.' >&2; exit 1 ;;
esac
test -n "${RUNNER_TEMP:?}" "${GH_TOKEN:?}"
archive="$RUNNER_TEMP/atlas-retained-$id.zip"
test ! -e "$archive"
test ! -e "$destination"
gh api "repos/joerfreeman02/transport-planner-toolkit/actions/artifacts/$id/zip" > "$archive"
python tools/atlas-bus-data/restore_authenticated_qualification_artifact.py \
  "$archive" "$destination" "$sha" "$size" "${prefixes[@]}"
# Remove only this invocation's verified transfer copy to preserve runner headroom.
rm -- "$archive"
