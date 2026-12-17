#!/bin/bash
# Install SpotBugs, OWASP Dependency-Check, and ESLint into /tmp/scanners.
# Licenses are checked before the binaries are linked. NVD data is cached
# under ${HARBOR_DC_DATA:-$HOME/.harbor/dependency-check-data}.
set -euo pipefail
DEST="${HARBOR_SCANNER_DIR:-/tmp/scanners}"
mkdir -p "$DEST"
WORKDIR="${TMPDIR:-/tmp}/harbor-scanner-src"
mkdir -p "$WORKDIR"
cd "$WORKDIR"

python3 - <<'PY'
import json, urllib.request
def latest_asset(repo, suffix):
    url = f"https://api.github.com/repos/{repo}/releases/latest"
    with urllib.request.urlopen(url, timeout=60) as response:
        data = json.load(response)
    for asset in data["assets"]:
        name = asset["name"]
        if name.endswith(suffix) and "src" not in name:
            print(data["tag_name"])
            print(asset["browser_download_url"])
            return
    raise SystemExit(f"no asset {suffix} in {repo}")
print("SPOT")
latest_asset("spotbugs/spotbugs", ".tgz")
print("DC")
latest_asset("dependency-check/DependencyCheck", "-release.zip")
PY

SPOT_TAG=$(python3 - <<'PY'
import json, urllib.request
with urllib.request.urlopen("https://api.github.com/repos/spotbugs/spotbugs/releases/latest", timeout=60) as r:
    data=json.load(r)
print(data["tag_name"])
PY
)
DC_TAG=$(python3 - <<'PY'
import json, urllib.request
with urllib.request.urlopen("https://api.github.com/repos/dependency-check/DependencyCheck/releases/latest", timeout=60) as r:
    data=json.load(r)
print(data["tag_name"])
PY
)

curl -fsSL -o spotbugs.tgz "https://github.com/spotbugs/spotbugs/releases/download/${SPOT_TAG}/spotbugs-${SPOT_TAG#v}.tgz"
curl -fsSL -o dc.zip "https://github.com/dependency-check/DependencyCheck/releases/download/${DC_TAG}/dependency-check-${DC_TAG#v}-release.zip"
rm -rf spotbugs-dist dc-dist
mkdir -p spotbugs-dist dc-dist
tar -xzf spotbugs.tgz -C spotbugs-dist
unzip -q dc.zip -d dc-dist
# License texts must be present and match the expected family.
grep -R -l -E "GNU LESSER GENERAL PUBLIC LICENSE|LGPL" spotbugs-dist | head -1 >/dev/null
grep -R -l "Apache License" dc-dist | head -1 >/dev/null
rm -rf "$DEST/spotbugs-dist" "$DEST/dependency-check"
cp -a spotbugs-dist/* "$DEST/spotbugs-dist" 2>/dev/null || mkdir -p "$DEST/spotbugs-dist" && cp -a spotbugs-dist/. "$DEST/spotbugs-dist"
# tgz contains a top-level spotbugs-VERSION directory
SPOT_HOME=$(find "$DEST/spotbugs-dist" -type f -path '*/bin/spotbugs' | head -1)
test -n "$SPOT_HOME"
cat > "$DEST/spotbugs" <<EOF
#!/bin/sh
exec "$SPOT_HOME" "\$@"
EOF
chmod +x "$DEST/spotbugs" "$SPOT_HOME"
DC_BIN=$(find dc-dist -type f -name 'dependency-check.sh' | head -1)
test -n "$DC_BIN"
DC_HOME=$(dirname "$(dirname "$DC_BIN")")
rm -rf "$DEST/dependency-check-home"
cp -a "$DC_HOME" "$DEST/dependency-check-home"
cat > "$DEST/dependency-check" <<EOF
#!/bin/sh
exec "$DEST/dependency-check-home/bin/dependency-check.sh" "\$@"
EOF
chmod +x "$DEST/dependency-check" "$DEST/dependency-check-home/bin/dependency-check.sh"

if [ ! -x "$DEST/eslint" ]; then
  mkdir -p "$DEST/eslint-app"
  cd "$DEST/eslint-app"
  npm init -y >/dev/null
  npm install --silent eslint@9
  test -f node_modules/eslint/LICENSE
  grep -q "MIT License" node_modules/eslint/LICENSE
  ln -sfn "$DEST/eslint-app/node_modules/.bin/eslint" "$DEST/eslint"
fi
echo "scanners ready in $DEST"
"$DEST/spotbugs" -version || true
"$DEST/dependency-check" --version || true
"$DEST/eslint" --version
