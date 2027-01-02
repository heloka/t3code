#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
if [[ ! -x node_modules/.bin/vp || pnpm-lock.yaml -nt node_modules/.modules.yaml ]]; then
  pnpm install --frozen-lockfile
fi

# Keep the preview's migrations, pairing and preferences separate from the installed app.
home="$PWD/.t3/try-linux"
if [[ ! -e "$home/userdata" ]]; then
  mkdir -p -- "$home"
  mkdir -m 700 -- "$home/userdata"
  printf '%s\n' '{"captainsEnabled":true}' > "$home/userdata/settings.json"
fi
export T3CODE_DEV_INSTANCE=t3-custom-try
exec vp run dev --home-dir "$home" --no-seed --browser
