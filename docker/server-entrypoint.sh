#!/bin/sh
# Shares the agent token between the Envisix server and the Agent-Native sidecar through a volume.
# The token is generated once (first start) unless ENVISIX_AGENT_TOKEN is provided.
set -e
TOKEN_FILE="${ENVISIX_AGENT_TOKEN_FILE:-/run/envisix/agent-token}"
if [ -z "$ENVISIX_AGENT_TOKEN" ] && [ -d "$(dirname "$TOKEN_FILE")" ]; then
  if [ ! -s "$TOKEN_FILE" ]; then
    node -e "require('fs').writeFileSync(process.argv[1], require('crypto').randomBytes(24).toString('hex'), { mode: 0o600 })" "$TOKEN_FILE"
  fi
  ENVISIX_AGENT_TOKEN="$(cat "$TOKEN_FILE")"
  export ENVISIX_AGENT_TOKEN
fi
exec "$@"
