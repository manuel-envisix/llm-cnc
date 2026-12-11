#!/bin/sh
# Reads the agent token written by the Envisix server container and, when no AI provider is
# configured, points Agent-Native's OpenAI-compatible engine at the Envisix offline model.
set -e
TOKEN_FILE="${ENVISIX_AGENT_TOKEN_FILE:-/run/envisix/agent-token}"
if [ -z "$ENVISIX_AGENT_TOKEN" ]; then
  i=0
  while [ ! -s "$TOKEN_FILE" ] && [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done
  ENVISIX_AGENT_TOKEN="$(cat "$TOKEN_FILE")"
  export ENVISIX_AGENT_TOKEN
fi
if [ -z "$BETTER_AUTH_SECRET" ]; then
  SECRET_FILE=/data/auth-secret
  if [ ! -s "$SECRET_FILE" ]; then
    node -e "require('fs').writeFileSync(process.argv[1], require('crypto').randomBytes(32).toString('hex'), { mode: 0o600 })" "$SECRET_FILE"
  fi
  BETTER_AUTH_SECRET="$(cat "$SECRET_FILE")"
  export BETTER_AUTH_SECRET
fi
if [ -z "$OPENAI_API_KEY" ] && [ -z "$ANTHROPIC_API_KEY" ] && [ -z "$OPENAI_BASE_URL" ] && [ -z "$OPENROUTER_API_KEY" ] && [ -z "$AGENT_ENGINE" ]; then
  export OPENAI_BASE_URL="${ENVISIX_URL:-http://envisix:4100}/api/offline-llm/v1"
  export OPENAI_API_KEY="$ENVISIX_AGENT_TOKEN"
  export AGENT_NATIVE_OPENAI_DEFAULT_MODEL=envisix-offline
fi
exec "$@"
